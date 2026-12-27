/**
 * Unit tests for passkey-setup (src/ui/lib/__tests__/passkey-setup.test.ts).
 *
 * Verifies that performPasskeySetup correctly resolves the active
 * credential ID and passes it to setupPasskeyCredential.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { performPasskeySetup, PrfUnsupportedError } from '../passkey-setup';
import { AUTHENTICATOR_TYPE } from '../../../shared/constants';

const setupPasskeyCredentialMock = vi.fn();
const sendMessageMock = vi.fn();

vi.mock('../../../platform/passkey', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/passkey')>('../../../platform/passkey');
    return {
        ...actual,
        setupPasskeyCredential: (...args: unknown[]) => setupPasskeyCredentialMock(...args),
    };
});

vi.mock('../api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

const fakePopupState = { hasVault: true, isUnlocked: true };

describe('performPasskeySetup', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        setupPasskeyCredentialMock.mockResolvedValue({
            credentialId: 'new-cred-id',
            prfOutput: 'base64-prf-output',
            prfSalt: 'base64-prf-salt',
            authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
        });
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });
    });

    it('passes active credential ID from get_passkey_info to excludeCredentials', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: true, credentialId: 'active-cred-42' };
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        const result = await performPasskeySetup('password123');

        expect(setupPasskeyCredentialMock).toHaveBeenCalledWith('active-cred-42', false);
        expect(result).toEqual(fakePopupState);
    });

    it('passes undefined when no old credential exists', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: false };
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        const result = await performPasskeySetup('password123');

        expect(setupPasskeyCredentialMock).toHaveBeenCalledWith(undefined, false);
        expect(result).toEqual(fakePopupState);
    });

    it('skips excludeCredentials lookup when skipExclude is true', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: true, credentialId: 'active-cred-42' };
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        await performPasskeySetup('password123', { skipExclude: true });

        expect(setupPasskeyCredentialMock).toHaveBeenCalledWith(undefined, false);
        expect(sendMessageMock).not.toHaveBeenCalledWith('get_passkey_info');
    });

    it('fetches excludeCredentials by default when skipExclude is false', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: true, credentialId: 'active-cred-42' };
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        await performPasskeySetup('password123', { skipExclude: false });

        expect(setupPasskeyCredentialMock).toHaveBeenCalledWith('active-cred-42', false);
    });

    it('passes undefined when get_passkey_info RPC fails', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') throw new Error('vault is locked');
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        const result = await performPasskeySetup('password123');

        expect(setupPasskeyCredentialMock).toHaveBeenCalledWith(undefined, false);
        expect(result).toEqual(fakePopupState);
    });

    it('throws PrfUnsupportedError when setup rejects with it', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: false };
            throw new Error(`unexpected action: ${action}`);
        });
        setupPasskeyCredentialMock.mockRejectedValue(new PrfUnsupportedError());

        await expect(performPasskeySetup('password123')).rejects.toThrow(PrfUnsupportedError);
        expect(sendMessageMock).not.toHaveBeenCalledWith('enable_passkey', expect.anything());
    });

    it('omits password from enable_passkey payload when not provided', async () => {
        await performPasskeySetup(undefined, { skipExclude: true, deviceOnly: true });

        expect(sendMessageMock).toHaveBeenCalledWith('enable_passkey', {
            credentialId: 'new-cred-id',
            prfOutput: 'base64-prf-output',
            prfSalt: 'base64-prf-salt',
            authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
        });
    });

    it('sends correct payload to enable_passkey for platform authenticator', async () => {
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: false };
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        await performPasskeySetup('mypassword');

        expect(sendMessageMock).toHaveBeenCalledWith('enable_passkey', {
            password: 'mypassword',
            credentialId: 'new-cred-id',
            prfOutput: 'base64-prf-output',
            prfSalt: 'base64-prf-salt',
            authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
        });
    });

    it('sends correct payload to enable_passkey for cross-platform authenticator', async () => {
        setupPasskeyCredentialMock.mockResolvedValue({
            credentialId: 'hw-cred-id',
            prfOutput: 'hw-prf-output',
            prfSalt: 'hw-prf-salt',
            authenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_passkey_info') return { enabled: false };
            if (action === 'enable_passkey') return fakePopupState;
            throw new Error(`unexpected action: ${action}`);
        });

        await performPasskeySetup('mypassword');

        expect(sendMessageMock).toHaveBeenCalledWith('enable_passkey', {
            password: 'mypassword',
            credentialId: 'hw-cred-id',
            prfOutput: 'hw-prf-output',
            prfSalt: 'hw-prf-salt',
            authenticatorType: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
    });
});

function makeCredentialMock(opts: {
    transports?: string[];
    aaguidHex?: string;
    authenticatorAttachment?: string;
}): PublicKeyCredential {
    const authData = new Uint8Array(55);
    authData[32] = 0x40; // AT flag set
    if (opts.aaguidHex) {
        const hex = opts.aaguidHex.replace(/-/g, '');
        for (let i = 0; i < 16; i++) {
            authData[37 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        }
    }
    return {
        ...(opts.authenticatorAttachment !== undefined && {
            authenticatorAttachment: opts.authenticatorAttachment,
        }),
        response: {
            ...(opts.transports !== undefined && { getTransports: () => opts.transports }),
            getAuthenticatorData: () =>
                authData.buffer.slice(authData.byteOffset, authData.byteOffset + authData.byteLength),
        },
    } as unknown as PublicKeyCredential;
}

describe('isProviderCompatible', () => {
    let isProviderCompatible: typeof import('../../../platform/passkey').isProviderCompatible;

    beforeEach(async () => {
        const mod = await vi.importActual<typeof import('../../../platform/passkey')>('../../../platform/passkey');
        isProviderCompatible = mod.isProviderCompatible;
    });

    it('rejects credential with hybrid-only transport (phone/QR)', () => {
        const cred = makeCredentialMock({
            transports: ['hybrid'],
            authenticatorAttachment: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        expect(isProviderCompatible(cred)).toBe(false);
    });

    it('rejects phone/QR credential with internal+hybrid transport', () => {
        const cred = makeCredentialMock({
            transports: ['internal', 'hybrid'],
            authenticatorAttachment: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        expect(isProviderCompatible(cred)).toBe(false);
    });

    it('rejects credential with blocked AAGUID (Google Password Manager)', () => {
        const cred = makeCredentialMock({
            transports: ['internal', 'hybrid'],
            aaguidHex: 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4',
            authenticatorAttachment: AUTHENTICATOR_TYPE.PLATFORM,
        });
        expect(isProviderCompatible(cred)).toBe(false);
    });

    it('rejects credential with blocked AAGUID (Chrome Profile)', () => {
        const cred = makeCredentialMock({
            transports: ['internal'],
            aaguidHex: 'adce0002-35bc-c60a-648b-0b25f1f05503',
            authenticatorAttachment: AUTHENTICATOR_TYPE.PLATFORM,
        });
        expect(isProviderCompatible(cred)).toBe(false);
    });

    it('accepts credential with internal+hybrid transport (iCloud Keychain on macOS)', () => {
        const cred = makeCredentialMock({
            transports: ['internal', 'hybrid'],
            aaguidHex: 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd',
            authenticatorAttachment: AUTHENTICATOR_TYPE.PLATFORM,
        });
        expect(isProviderCompatible(cred)).toBe(true);
    });

    it('accepts credential with usb transport (security key)', () => {
        const cred = makeCredentialMock({
            transports: ['usb'],
            aaguidHex: 'cb69481e-8ff7-4039-93ec-0a2729a154a8',
            authenticatorAttachment: AUTHENTICATOR_TYPE.CROSS_PLATFORM,
        });
        expect(isProviderCompatible(cred)).toBe(true);
    });

    it('accepts when getTransports and getAuthenticatorData are not available', () => {
        const cred = { response: {} } as unknown as PublicKeyCredential;
        expect(isProviderCompatible(cred)).toBe(true);
    });
});

describe('isPasskeyDismissed', () => {
    let isPasskeyDismissed: typeof import('../../../platform/passkey').isPasskeyDismissed;

    beforeEach(async () => {
        const mod = await vi.importActual<typeof import('../../../platform/passkey')>('../../../platform/passkey');
        isPasskeyDismissed = mod.isPasskeyDismissed;
    });

    it('recognizes Chrome "not allowed" message from tab errors', () => {
        const err = new Error(
            'The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/',
        );
        expect(isPasskeyDismissed(err)).toBe(true);
    });

    it('recognizes NotAllowedError by name', () => {
        const err = new DOMException('User cancelled', 'NotAllowedError');
        expect(isPasskeyDismissed(err)).toBe(true);
    });

    it('recognizes AbortError by name', () => {
        const err = new DOMException('Aborted', 'AbortError');
        expect(isPasskeyDismissed(err)).toBe(true);
    });

    it('does not match unrelated errors', () => {
        expect(isPasskeyDismissed(new Error('Network failed'))).toBe(false);
    });

    it('does not match TimeoutError from passkey auth timeout', () => {
        const err = new DOMException('Verification timed out', 'TimeoutError');
        expect(isPasskeyDismissed(err)).toBe(false);
    });
});
