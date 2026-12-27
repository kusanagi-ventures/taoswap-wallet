/**
 * Chrome extension API wrapper: passkey.
 */
import {
    STORAGE_KEYS,
    PASSKEY_AUTH_TIMEOUT_MS,
    PASSKEY_TAB_TIMEOUT_MS,
    AUTH_COPY,
    AUTHENTICATOR_TYPE,
    PASSKEY_ERROR,
    type AuthenticatorType,
} from '../shared/constants';
import { toBase64, fromBase64 } from '../shared/base64';
import { debug, errDetail, catchDebug } from '../shared/logger';

let activeController: AbortController | null = null;

export function abortPendingPasskey(): void {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}

export function isPasskeyDismissed(err: unknown): boolean {
    const name = (err as DOMException).name;
    const msg = (err as Error).message ?? '';
    return (
        name === 'NotAllowedError' ||
        name === 'AbortError' ||
        msg.includes('cancelled') ||
        msg.includes('canceled') ||
        msg.includes('not allowed')
    );
}

export const EXTENSION_RP_NAME = 'Taoswap Wallet';

export class PrfUnsupportedError extends Error {
    constructor() {
        super(
            'The selected passkey provider is not compatible with wallet unlock. ' +
                'Please try again and choose iCloud Keychain or a hardware security key.',
        );
        this.name = 'PrfUnsupportedError';
    }
}

async function getWebext() {
    const { webext } = await import('./browser');
    return webext;
}

/** The major version of Chromium under this browser, or NaN. */
export function chromiumVersion(): number {
    return Number(/\bChrom(?:e|ium)\/(\d+)/.exec(navigator.userAgent)?.[1]);
}

function detectBrowserName(): string {
    const ua = navigator.userAgent;
    if (/\bEdg\//i.test(ua)) return 'Edge';
    if (/\bOPR\//i.test(ua) || /\bOpera\//i.test(ua)) return 'Opera';
    if (/\bBrave\//i.test(ua) || (navigator as { brave?: unknown }).brave) return 'Brave';
    if (/\bVivaldi\//i.test(ua)) return 'Vivaldi';
    if (/\bChrom(e|ium)\//i.test(ua)) return 'Chrome';
    return 'Browser';
}

export function getWebAuthnUserName(): string {
    return `${EXTENSION_RP_NAME} - ${detectBrowserName()}`;
}

export interface PasskeyAvailability {
    available: boolean;
    platformAvailable: boolean;
    reason?: 'no_webauthn' | 'no_prf_support';
}

/**
 * Extension popup, side panel, and approval windows are restricted WebAuthn contexts
 * where capability checks like `getClientCapabilities` may not work correctly.
 * For tab routing decisions, use `canRouteToWebAuthnTab()` instead.
 */
function isRestrictedWebAuthnContext(): boolean {
    if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) return false;
    const url = location.href;
    if (url.includes('/ui/webauthn/')) return false;
    return url.includes('/ui/popup/') || url.includes('/ui/sidepanel/') || url.includes('/ui/approval/');
}

/**
 * Whether the current context can safely open a WebAuthn tab and receive
 * the result back via runtime messaging. The extension popup is excluded
 * because opening a tab steals focus and destroys the popup JS context.
 */
export function canRouteToWebAuthnTab(): boolean {
    if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) return false;
    const url = location.href;
    return url.includes('/ui/sidepanel/');
}

export async function isPasskeyAvailable(): Promise<PasskeyAvailability> {
    if (
        typeof window === 'undefined' ||
        !window.PublicKeyCredential ||
        typeof navigator.credentials?.create !== 'function'
    ) {
        return { available: false, platformAvailable: false, reason: 'no_webauthn' };
    }

    let platformAvailable = false;
    try {
        platformAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch (err) {
        debug('[passkey]', 'platform authenticator check failed', errDetail(err));
        // platform authenticator check failed — treat as unavailable
    }

    if (!isRestrictedWebAuthnContext() && typeof PublicKeyCredential.getClientCapabilities === 'function') {
        try {
            const caps = await PublicKeyCredential.getClientCapabilities();
            if (caps['extension:prf'] === false) {
                return { available: false, platformAvailable, reason: 'no_prf_support' };
            }
        } catch (err) {
            debug('[passkey]', 'getClientCapabilities failed', errDetail(err));
            // getClientCapabilities not yet supported — fall through
        }
    }

    return { available: true, platformAvailable };
}

async function getStableUserId(): Promise<Uint8Array> {
    const key = STORAGE_KEYS.webauthnUserId;
    const data = await chrome.storage.local.get(key);
    const stored = data[key] as string | undefined;
    if (stored) {
        return base64UrlToBuffer(stored);
    }
    const fresh = crypto.getRandomValues(new Uint8Array(32));
    await chrome.storage.local.set({ [key]: bufferToBase64Url(fresh) });
    return fresh;
}

/** `deviceOnly` leaves out security keys: one recognises whoever holds it, and the wallet asks for its password first. */
export async function setupPasskeyCredential(
    excludeCredentialId?: string,
    deviceOnly = false,
): Promise<{
    credentialId: string;
    prfOutput: string;
    prfSalt: string;
    authenticatorType: AuthenticatorType;
}> {
    const userId = await getStableUserId();
    if (canRouteToWebAuthnTab()) {
        return setupViaTab(userId, excludeCredentialId, deviceOnly);
    }
    return setupDirect(userId, excludeCredentialId, deviceOnly);
}

export async function getPasskeyPrfKey(
    credentialId: string,
    salt: Uint8Array,
    authenticatorType?: AuthenticatorType,
): Promise<Uint8Array> {
    if (authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM && canRouteToWebAuthnTab()) {
        return getViaTab(credentialId, salt);
    }
    return getDirect(credentialId, salt, authenticatorType);
}

/** Whether the PRF extension was enabled during credential creation (registration). */
export function isPrfEnabledForCredential(credential: PublicKeyCredential): boolean {
    const prfResult = (
        credential.getClientExtensionResults() as {
            prf?: { enabled?: boolean };
        }
    ).prf;
    return prfResult?.enabled === true;
}

/** The PRF output, which some authenticators give as they create the passkey and others only when they use it. */
export function readPrfOutput(credential: PublicKeyCredential): Uint8Array | null {
    const first = (
        credential.getClientExtensionResults() as {
            prf?: { results?: { first?: ArrayBuffer } };
        }
    ).prf?.results?.first;
    return first instanceof ArrayBuffer ? new Uint8Array(first) : null;
}

/** Extracts the PRF evaluation output from a get (authentication) assertion. */
export function extractPrfOutput(assertion: PublicKeyCredential): Uint8Array {
    const output = readPrfOutput(assertion);
    if (!output) {
        throw new Error('PRF extension did not return a result. Passkey unlock is not supported on this device.');
    }
    return output;
}

const AAGUID_GOOGLE_PASSWORD_MANAGER = 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4';
const AAGUID_CHROME_PROFILE = 'adce0002-35bc-c60a-648b-0b25f1f05503';
/** Before this version, a side panel shows no dialog of Chromium's own: a passkey kept by Google times out unseen. */
const GOOGLE_PASSKEY_CHROMIUM = 153;

export function acceptsGooglePasskeys(): boolean {
    return chromiumVersion() >= GOOGLE_PASSKEY_CHROMIUM;
}

const AAGUID_OFFSET = 37;
const AAGUID_LENGTH = 16;
const FLAGS_BYTE_OFFSET = 32;
const FLAGS_AT_BIT = 0x40;

function extractAaguid(credential: PublicKeyCredential): string {
    const response = credential.response as AuthenticatorAttestationResponse;
    if (typeof response.getAuthenticatorData !== 'function') return '';
    const authData = new Uint8Array(response.getAuthenticatorData());
    const minLength = AAGUID_OFFSET + AAGUID_LENGTH;
    if (authData.length < minLength || (authData[FLAGS_BYTE_OFFSET] & FLAGS_AT_BIT) === 0) return '';
    const bytes = authData.slice(AAGUID_OFFSET, AAGUID_OFFSET + AAGUID_LENGTH);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Must be called with a credential from navigator.credentials.create(), not get(). */
export function isProviderCompatible(credential: PublicKeyCredential): boolean {
    const response = credential.response as AuthenticatorAttestationResponse;
    if (typeof response.getTransports === 'function') {
        const transports = response.getTransports();
        if (transports.includes('hybrid') && credential.authenticatorAttachment === AUTHENTICATOR_TYPE.CROSS_PLATFORM)
            return false;
    }
    const aaguid = extractAaguid(credential);
    if (aaguid === AAGUID_GOOGLE_PASSWORD_MANAGER) return acceptsGooglePasskeys();
    return aaguid !== AAGUID_CHROME_PROFILE;
}

async function createDirect(
    userId: Uint8Array,
    salt: Uint8Array,
    excludeCredentialId: string | undefined,
    deviceOnly: boolean,
): Promise<{
    credentialId: string;
    prfSupported: boolean;
    prfOutput: Uint8Array | null;
    authenticatorType: AuthenticatorType;
}> {
    abortPendingPasskey();

    const controller = new AbortController();
    activeController = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, PASSKEY_AUTH_TIMEOUT_MS);

    const userName = getWebAuthnUserName();

    const excludeCredentials: PublicKeyCredentialDescriptor[] = [];
    if (excludeCredentialId) {
        const raw = base64UrlToBuffer(excludeCredentialId);
        excludeCredentials.push({
            id: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
            type: 'public-key',
        });
    }

    try {
        const credential = (await navigator.credentials.create({
            publicKey: {
                rp: { name: EXTENSION_RP_NAME },
                user: {
                    id: userId.buffer.slice(userId.byteOffset, userId.byteOffset + userId.byteLength) as ArrayBuffer,
                    name: userName,
                    displayName: userName,
                },
                challenge: crypto.getRandomValues(new Uint8Array(32)),
                pubKeyCredParams: [
                    { alg: -7, type: 'public-key' },
                    { alg: -257, type: 'public-key' },
                ],
                excludeCredentials,
                authenticatorSelection: {
                    ...(deviceOnly ? { authenticatorAttachment: AUTHENTICATOR_TYPE.PLATFORM } : {}),
                    userVerification: 'required',
                    residentKey: 'discouraged',
                },
                extensions: {
                    prf: { eval: { first: new Uint8Array(salt) } },
                } as AuthenticationExtensionsClientInputs,
            },
            signal: controller.signal,
        })) as PublicKeyCredential | null;

        if (!credential) {
            throw new Error(PASSKEY_ERROR.creationCancelled);
        }

        const prfSupported = isPrfEnabledForCredential(credential) && isProviderCompatible(credential);
        const authenticatorType: AuthenticatorType =
            credential.authenticatorAttachment === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                ? AUTHENTICATOR_TYPE.CROSS_PLATFORM
                : AUTHENTICATOR_TYPE.PLATFORM;

        const rawId = new Uint8Array(credential.rawId);
        const credentialId = bufferToBase64Url(rawId);

        return { credentialId, prfSupported, prfOutput: readPrfOutput(credential), authenticatorType };
    } catch (err) {
        debug('[passkey]', 'createDirect failed', errDetail(err));
        if (timedOut) {
            throw new DOMException(AUTH_COPY.passkeyTimedOut, 'TimeoutError');
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
        if (activeController === controller) {
            activeController = null;
        }
    }
}

async function getDirect(
    credentialId: string,
    salt: Uint8Array,
    authenticatorType?: AuthenticatorType,
): Promise<Uint8Array> {
    abortPendingPasskey();

    const controller = new AbortController();
    activeController = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, PASSKEY_AUTH_TIMEOUT_MS);

    const credentialIdBytes = base64UrlToBuffer(credentialId);
    const credentialIdBuffer = credentialIdBytes.buffer.slice(
        credentialIdBytes.byteOffset,
        credentialIdBytes.byteOffset + credentialIdBytes.byteLength,
    ) as ArrayBuffer;
    const saltBuffer = salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;

    try {
        const assertion = (await navigator.credentials.get({
            publicKey: {
                challenge: crypto.getRandomValues(new Uint8Array(32)),
                allowCredentials: [
                    {
                        id: credentialIdBuffer,
                        type: 'public-key',
                        ...(authenticatorType === AUTHENTICATOR_TYPE.PLATFORM
                            ? { transports: ['internal' as AuthenticatorTransport] }
                            : authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                              ? {
                                    transports: [
                                        'usb' as AuthenticatorTransport,
                                        'nfc' as AuthenticatorTransport,
                                        'ble' as AuthenticatorTransport,
                                    ],
                                }
                              : {}),
                    },
                ],
                userVerification: 'required',
                extensions: {
                    prf: { eval: { first: saltBuffer } },
                } as AuthenticationExtensionsClientInputs,
            },
            signal: controller.signal,
        })) as PublicKeyCredential | null;

        if (!assertion) {
            throw new Error(PASSKEY_ERROR.verificationCancelled);
        }

        return extractPrfOutput(assertion);
    } catch (err) {
        debug('[passkey]', 'getDirect failed', errDetail(err));
        if (timedOut) {
            throw new DOMException(AUTH_COPY.passkeyTimedOut, 'TimeoutError');
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
        if (activeController === controller) {
            activeController = null;
        }
    }
}

async function setupDirect(
    userId: Uint8Array,
    excludeCredentialId: string | undefined,
    deviceOnly: boolean,
): Promise<{
    credentialId: string;
    prfOutput: string;
    prfSalt: string;
    authenticatorType: AuthenticatorType;
}> {
    const prfSaltBytes = crypto.getRandomValues(new Uint8Array(32));
    const credential = await createDirect(userId, prfSaltBytes, excludeCredentialId, deviceOnly);
    if (!credential.prfSupported) {
        throw new PrfUnsupportedError();
    }
    const prfOutput =
        credential.prfOutput ?? (await getDirect(credential.credentialId, prfSaltBytes, credential.authenticatorType));
    return {
        credentialId: credential.credentialId,
        prfOutput: toBase64(prfOutput),
        prfSalt: toBase64(prfSaltBytes),
        authenticatorType: credential.authenticatorType,
    };
}

async function openWebAuthnTab(hashParams: Record<string, unknown>): Promise<number> {
    const browser = await getWebext();
    const url = browser.runtime.getURL('ui/webauthn/index.html#' + encodeURIComponent(JSON.stringify(hashParams)));
    const tab = await browser.tabs.create({ url, active: true });
    if (tab.id == null) throw new Error(PASSKEY_ERROR.tabOpenFailed);
    return tab.id;
}

async function waitForWebAuthnResult(tabId: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const browser = await getWebext();

    return new Promise((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;

        const onMessage = (message: unknown, sender: { tab?: { id?: number } }) => {
            if (!message || typeof message !== 'object') return;
            const msg = message as Record<string, unknown>;
            if (msg.type !== 'webauthn_result') return;
            if (sender.tab?.id !== tabId) return;
            cleanup();
            resolve(msg);
        };

        const onTabRemoved = (removedTabId: number) => {
            if (removedTabId !== tabId) return;
            cleanup();
            reject(new Error(PASSKEY_ERROR.verificationCancelled));
        };

        const onAbort = () => {
            cleanup();
            reject(new DOMException(PASSKEY_ERROR.verificationCancelled, 'AbortError'));
        };

        function cleanup() {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            browser.runtime.onMessage.removeListener(onMessage);
            browser.tabs.onRemoved.removeListener(onTabRemoved);
            browser.tabs.remove(tabId).catch(catchDebug('[passkey]', 'remove webauthn tab failed'));
        }

        browser.runtime.onMessage.addListener(onMessage);
        browser.tabs.onRemoved.addListener(onTabRemoved);

        timer = setTimeout(() => {
            cleanup();
            reject(new Error(AUTH_COPY.passkeyTimedOut));
        }, PASSKEY_TAB_TIMEOUT_MS);

        // Given up while its tab was opening.
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort);
    });
}

async function setupViaTab(
    userId: Uint8Array,
    excludeCredentialId: string | undefined,
    deviceOnly: boolean,
): Promise<{
    credentialId: string;
    prfOutput: string;
    prfSalt: string;
    authenticatorType: AuthenticatorType;
}> {
    const params: Record<string, unknown> = {
        op: 'setup',
        userId: bufferToBase64Url(userId),
        deviceOnly,
    };
    if (excludeCredentialId) {
        params.excludeCredentialId = excludeCredentialId;
    }
    const tabId = await openWebAuthnTab(params);
    const result = await waitForWebAuthnResult(tabId);

    if (!result.ok) {
        if (result.prfUnsupported) {
            throw new PrfUnsupportedError();
        }
        if (result.dismissed) {
            throw new DOMException((result.error as string) || PASSKEY_ERROR.setupCancelled, 'NotAllowedError');
        }
        throw new Error((result.error as string) || PASSKEY_ERROR.setupFailed);
    }

    return {
        credentialId: result.credentialId as string,
        prfOutput: result.prfOutput as string,
        prfSalt: result.prfSalt as string,
        authenticatorType:
            result.authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                ? AUTHENTICATOR_TYPE.CROSS_PLATFORM
                : AUTHENTICATOR_TYPE.PLATFORM,
    };
}

async function getViaTab(credentialId: string, salt: Uint8Array): Promise<Uint8Array> {
    abortPendingPasskey();
    const controller = new AbortController();
    activeController = controller;
    const tabId = await openWebAuthnTab({
        op: 'get',
        credentialId,
        salt: toBase64(salt),
        authenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
    });
    const result = await waitForWebAuthnResult(tabId, controller.signal);
    if (!result.ok) {
        if (result.dismissed) {
            throw new DOMException((result.error as string) || PASSKEY_ERROR.verificationCancelled, 'NotAllowedError');
        }
        throw new Error((result.error as string) || PASSKEY_ERROR.verificationFailed);
    }
    return fromBase64(result.prfOutput as string);
}

export function bufferToBase64Url(buffer: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < buffer.length; i++) {
        binary += String.fromCharCode(buffer[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBuffer(base64url: string): Uint8Array {
    const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}
