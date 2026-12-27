/**
 * WebAuthn PRF setup UI: WebAuthnPage.
 */
import { useState, useEffect } from 'preact/hooks';
import { Header } from '../components/Header';
import { Button, Spinner } from '../components/ui';
import { FingerprintIcon, KeyIcon } from '../components/icons';
import {
    getWebAuthnUserName,
    EXTENSION_RP_NAME,
    bufferToBase64Url,
    base64UrlToBuffer,
    isPrfEnabledForCredential,
    extractPrfOutput,
    readPrfOutput,
    isProviderCompatible,
} from '../../platform/passkey';
import { i18n } from '../../i18n';
import { toBase64, fromBase64 } from '../../shared/base64';
import { sendMessage } from '../lib/api';
import { catchDebug, debug, errDetail, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import {
    PASSKEY_TAB_CREATE_TIMEOUT_MS,
    PASSKEY_TAB_EVAL_TIMEOUT_MS,
    AUTHENTICATOR_TYPE,
    PASSKEY_ERROR,
    type AuthenticatorType,
} from '../../shared/constants';

type Status = 'running' | 'success' | 'error';

interface CreateParams {
    op: 'create';
    userId: string;
    excludeCredentialId?: string;
}

interface GetParams {
    op: 'get';
    credentialId: string;
    salt: string;
    authenticatorType?: AuthenticatorType;
}

interface SetupParams {
    op: 'setup';
    userId: string;
    excludeCredentialId?: string;
    deviceOnly?: boolean;
}

type OpParams = CreateParams | GetParams | SetupParams;

function parseParams(): OpParams | null {
    try {
        const raw = decodeURIComponent(location.hash.slice(1));
        return JSON.parse(raw) as OpParams;
    } catch (err) {
        debug('[WebAuthn]', 'parse hash params failed', errDetail(err));
        return null;
    }
}

function sendResult(data: Record<string, unknown>) {
    chrome.runtime.sendMessage({ type: 'webauthn_result', ...data });
}

async function doCreate(
    params: Pick<SetupParams, 'userId' | 'excludeCredentialId' | 'deviceOnly'>,
    salt?: Uint8Array,
): Promise<{
    credentialId: string;
    prfSupported: boolean;
    prfOutput: Uint8Array | null;
    authenticatorType: AuthenticatorType;
}> {
    const userId = base64UrlToBuffer(params.userId);
    const userName = getWebAuthnUserName();

    const excludeCredentials: PublicKeyCredentialDescriptor[] = [];
    if (params.excludeCredentialId) {
        const raw = base64UrlToBuffer(params.excludeCredentialId);
        excludeCredentials.push({
            id: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
            type: 'public-key',
        });
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), PASSKEY_TAB_CREATE_TIMEOUT_MS);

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
                    ...(params.deviceOnly ? { authenticatorAttachment: AUTHENTICATOR_TYPE.PLATFORM } : {}),
                    userVerification: 'required',
                    residentKey: 'discouraged',
                },
                extensions: {
                    prf: salt ? { eval: { first: new Uint8Array(salt) } } : {},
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
        return {
            credentialId: bufferToBase64Url(rawId),
            prfSupported,
            prfOutput: readPrfOutput(credential),
            authenticatorType,
        };
    } finally {
        clearTimeout(timeoutId);
    }
}

async function doGet(credentialId: string, saltB64: string, authenticatorType?: AuthenticatorType): Promise<string> {
    const credentialIdBytes = base64UrlToBuffer(credentialId);
    const salt = fromBase64(saltB64);
    const credentialIdBuffer = credentialIdBytes.buffer.slice(
        credentialIdBytes.byteOffset,
        credentialIdBytes.byteOffset + credentialIdBytes.byteLength,
    ) as ArrayBuffer;
    const saltBuffer = salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;

    const assertion = (await navigator.credentials.get({
        publicKey: {
            challenge: crypto.getRandomValues(new Uint8Array(32)),
            allowCredentials: [
                {
                    id: credentialIdBuffer,
                    type: 'public-key',
                    ...(authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM
                        ? { transports: ['usb', 'nfc', 'ble'] as AuthenticatorTransport[] }
                        : authenticatorType === AUTHENTICATOR_TYPE.PLATFORM
                          ? { transports: ['internal'] as AuthenticatorTransport[] }
                          : {}),
                },
            ],
            userVerification: 'required',
            extensions: {
                prf: { eval: { first: saltBuffer } },
            } as AuthenticationExtensionsClientInputs,
        },
    })) as PublicKeyCredential | null;

    if (!assertion) {
        throw new Error(PASSKEY_ERROR.verificationCancelled);
    }

    return toBase64(extractPrfOutput(assertion));
}

async function doSetup(params: SetupParams): Promise<
    | { prfUnsupported: true }
    | {
          credentialId: string;
          prfOutput: string;
          prfSalt: string;
          authenticatorType: AuthenticatorType;
      }
> {
    const prfSaltBytes = crypto.getRandomValues(new Uint8Array(32));
    const createResult = await doCreate(params, prfSaltBytes);

    if (!createResult.prfSupported) {
        return { prfUnsupported: true };
    }

    const prfSalt = toBase64(prfSaltBytes);
    const prfOutput = createResult.prfOutput
        ? toBase64(createResult.prfOutput)
        : await Promise.race([
              doGet(createResult.credentialId, prfSalt, createResult.authenticatorType),
              new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error(i18n.t('auth:passkey.tab.timedOut'))), PASSKEY_TAB_EVAL_TIMEOUT_MS),
              ),
          ]);

    return {
        credentialId: createResult.credentialId,
        prfOutput,
        prfSalt,
        authenticatorType: createResult.authenticatorType,
    };
}

export function WebAuthnPage() {
    const [status, setStatus] = useState<Status>('running');
    const [errorMsg, setErrorMsg] = useState('');
    const params = parseParams();

    useEffect(() => {
        void sendMessage('get_state')
            .then((s) => {
                setVerbose(isVerboseLoggingEnabled(s));
            })
            .catch(
                catchDebug('[WebAuthn]', 'get_state failed', () => {
                    setVerbose(false);
                }),
            );
    }, []);

    useEffect(() => {
        if (!params) {
            setStatus('error');
            setErrorMsg(i18n.t('auth:passkey.tab.invalidParameters'));
            return;
        }
        void run(params);
    }, []);

    async function run(p: OpParams) {
        try {
            if (p.op === 'create') {
                const result = await doCreate(p);
                sendResult({
                    ok: true,
                    op: 'create',
                    credentialId: result.credentialId,
                    prfSupported: result.prfSupported,
                    authenticatorType: result.authenticatorType,
                });
            } else if (p.op === 'setup') {
                const result = await doSetup(p);
                if ('prfUnsupported' in result) {
                    sendResult({ ok: false, op: 'setup', prfUnsupported: true });
                    setStatus('error');
                    setErrorMsg(i18n.t('auth:passkey.tab.unsupported'));
                    return;
                }
                sendResult({ ok: true, op: 'setup', ...result });
            } else {
                const prfOutput = await doGet(p.credentialId, p.salt, p.authenticatorType);
                sendResult({ ok: true, op: 'get', prfOutput });
            }
            setStatus('success');
        } catch (err) {
            debug('[WebAuthn]', 'WebAuthn run() failed', errDetail(err));
            const msg = (err as Error).message || i18n.t('auth:passkey.tab.operationFailed');
            const dismissed =
                (err as DOMException).name === 'NotAllowedError' || (err as DOMException).name === 'AbortError';
            sendResult({ ok: false, error: msg, dismissed });
            setStatus('error');
            setErrorMsg(msg);
        }
    }

    function retry() {
        if (!params) return;
        setStatus('running');
        setErrorMsg('');
        void run(params);
    }

    const opLabel = i18n.t(params?.op === 'get' ? 'auth:passkey.tab.verify' : 'auth:passkey.tab.register');
    const isGetCrossPlatform =
        params?.op === 'get' && (params as GetParams).authenticatorType === AUTHENTICATOR_TYPE.CROSS_PLATFORM;
    const OpIcon = isGetCrossPlatform ? KeyIcon : FingerprintIcon;

    return (
        <div class="app-shell">
            <div class="screen">
                <div class="screen-body">
                    <Header title={opLabel} showBack={false} />

                    <div class="screen-content u-items-center u-justify-center u-text-center">
                        <div
                            class="u-flex-center u-r-md"
                            style={{
                                width: '56px',
                                height: '56px',
                                background: status === 'success' ? 'var(--success-soft)' : 'var(--bg-3)',
                                color: status === 'success' ? 'var(--success)' : 'var(--text-2)',
                                transition: 'background 0.3s ease, color 0.3s ease',
                            }}
                        >
                            <OpIcon size={28} />
                        </div>

                        <div class="u-flex-col u-gap-2">
                            <h2
                                class={
                                    status === 'success'
                                        ? 'u-text-lg u-role-primary u-color-success u-m-0'
                                        : 'u-text-lg u-role-primary u-color-1 u-m-0'
                                }
                                style={{ transition: 'color 0.3s ease' }}
                            >
                                {status === 'running'
                                    ? i18n.t('auth:passkey.tab.running')
                                    : status === 'success'
                                      ? i18n.t('auth:passkey.tab.verified')
                                      : i18n.t('auth:passkey.tab.failed')}
                            </h2>
                            <p class="u-text-sm u-color-2 u-lh-relaxed u-m-0">
                                {status === 'running'
                                    ? i18n.t('auth:passkey.tab.runningDesc')
                                    : status === 'success'
                                      ? i18n.t('auth:passkey.tab.verifiedDesc')
                                      : ''}
                            </p>
                        </div>

                        {status === 'running' && (
                            <div class="u-flex u-items-center u-gap-2 u-color-2 u-text-sm">
                                <Spinner size={16} />
                                {i18n.t('auth:passkey.tab.waiting')}
                            </div>
                        )}

                        {status === 'error' && <div class="inline-danger">{errorMsg}</div>}
                    </div>

                    {status !== 'running' && (
                        <div class="screen-footer">
                            {status === 'success' ? (
                                <Button variant="secondary" fullWidth onClick={() => window.close()}>
                                    {i18n.t('accounts:ledgerAuth.closeTab')}
                                </Button>
                            ) : (
                                <Button variant="primary" fullWidth onClick={retry}>
                                    <OpIcon size={16} />
                                    {i18n.t('common:tryAgain')}
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
