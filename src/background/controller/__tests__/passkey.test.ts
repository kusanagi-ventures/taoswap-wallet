/**
 * Unit tests for passkey controller (enablePasskey session desync fix).
 */
import { describe, expect, it, vi } from 'vitest';
import { enablePasskey, type PasskeyControllerContext } from '../passkey';
import type { VaultUnlockSession, SerializedUnlockSession } from '../../../domain/crypto';
import type { VaultUnlockedState, EncryptedVault } from '../../../shared/types';
import { toBase64 } from '../../../shared/base64';
import { AUTHENTICATOR_TYPE } from '../../../shared/constants';

const wrapSessionMock = vi.fn();
vi.mock('../../../domain/passkey-session', () => ({
    wrapSession: (...args: unknown[]) => wrapSessionMock(...args),
}));

const serializeUnlockSessionMock = vi.fn();
vi.mock('../../../domain/crypto', () => ({
    serializeUnlockSession: (...args: unknown[]) => serializeUnlockSessionMock(...args),
}));

vi.mock('../../../platform/storage', () => ({
    setSessionStorageValue: vi.fn().mockResolvedValue(undefined),
    setSessionStorageValues: vi.fn().mockResolvedValue(undefined),
}));

function makeCryptoKey(): CryptoKey {
    return {} as CryptoKey;
}

function makeSession(iterations: number): VaultUnlockSession {
    return { key: makeCryptoKey(), salt: new Uint8Array(16), iterations };
}

function makeSerializedSession(iterations: number): SerializedUnlockSession {
    return { key: 'keyBase64', salt: 'saltBase64', iterations };
}

function makeContext(overrides?: {
    oldSession?: VaultUnlockSession;
    returnedSession?: VaultUnlockSession;
}): PasskeyControllerContext {
    const oldSession = overrides?.oldSession ?? makeSession(100_000);
    const returnedSession = overrides?.returnedSession ?? makeSession(600_000);

    const ctx = {
        requireInitialized: vi.fn(),
        vault: {
            requireUnlockedState: vi.fn().mockReturnValue({} as VaultUnlockedState),
            unlockedState: {} as VaultUnlockedState,
            unlockSession: oldSession,
            unlockWithPasswordAndLockout: vi.fn().mockResolvedValue({
                vault: {},
                session: returnedSession,
            }),
            requireUnlockSession: vi.fn().mockImplementation(function (this: {
                unlockSession: VaultUnlockSession | null;
            }) {
                return ctx.vault.unlockSession;
            }),
            savePasskeyBlob: vi.fn().mockResolvedValue(undefined),
            requireVault: vi.fn().mockReturnValue({} as EncryptedVault),
            encryptedVault: {},
        },
        getPopupState: vi.fn().mockReturnValue({ hasVault: true, isLocked: false, accounts: [] }),
        lastNetwork: {},
        syncVerboseLogging: vi.fn(),
    } as unknown as PasskeyControllerContext;

    return ctx;
}

describe('enablePasskey', () => {
    const PRF_OUTPUT = new Uint8Array(32);
    const PAYLOAD = {
        password: 'TestPass123!',
        credentialId: 'cred-id',
        prfOutput: toBase64(PRF_OUTPUT),
        prfSalt: 'salt-b64',
        authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
    };

    it('uses the returned session from unlockWithPasswordAndLockout (iteration upgrade)', async () => {
        const oldSession = makeSession(100_000);
        const upgradedSession = makeSession(600_000);
        const ctx = makeContext({ oldSession, returnedSession: upgradedSession });

        const serialized = makeSerializedSession(600_000);
        serializeUnlockSessionMock.mockResolvedValue(serialized);
        wrapSessionMock.mockResolvedValue({ encrypted: 'enc', iv: 'iv' });

        await enablePasskey(ctx, PAYLOAD);

        expect(ctx.vault.unlockSession).toBe(upgradedSession);
        expect(serializeUnlockSessionMock).toHaveBeenCalledWith(upgradedSession);
    });

    it('wraps the new session, not the stale one', async () => {
        const oldSession = makeSession(100_000);
        const upgradedSession = makeSession(600_000);
        const ctx = makeContext({ oldSession, returnedSession: upgradedSession });

        const serialized = makeSerializedSession(600_000);
        serializeUnlockSessionMock.mockResolvedValue(serialized);
        wrapSessionMock.mockResolvedValue({ encrypted: 'enc', iv: 'iv' });

        await enablePasskey(ctx, PAYLOAD);

        expect(wrapSessionMock).toHaveBeenCalledWith(serialized, expect.any(Uint8Array));
        expect(serializeUnlockSessionMock).not.toHaveBeenCalledWith(oldSession);
    });

    it('uses existing session when no password provided', async () => {
        const existingSession = makeSession(600_000);
        const ctx = makeContext({ oldSession: existingSession });

        serializeUnlockSessionMock.mockResolvedValue(makeSerializedSession(600_000));
        wrapSessionMock.mockResolvedValue({ encrypted: 'enc', iv: 'iv' });

        const payloadNoPassword = {
            credentialId: 'cred-id',
            prfOutput: toBase64(PRF_OUTPUT),
            prfSalt: 'salt-b64',
            authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
        };

        await enablePasskey(ctx, payloadNoPassword);

        expect(ctx.vault.unlockWithPasswordAndLockout).not.toHaveBeenCalled();
        expect(serializeUnlockSessionMock).toHaveBeenCalledWith(existingSession);
    });

    it('saves passkey blob with correct fields', async () => {
        const ctx = makeContext();

        serializeUnlockSessionMock.mockResolvedValue(makeSerializedSession(600_000));
        wrapSessionMock.mockResolvedValue({ encrypted: 'enc-data', iv: 'iv-data' });

        await enablePasskey(ctx, PAYLOAD);

        expect(ctx.vault.savePasskeyBlob).toHaveBeenCalledWith({
            credentialId: 'cred-id',
            wrappedSession: 'enc-data',
            iv: 'iv-data',
            prfSalt: 'salt-b64',
            authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
        });
    });
});
