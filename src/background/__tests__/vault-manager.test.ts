/**
 * Unit tests for vault-manager (src/background/__tests__/vault-manager.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { VaultManager } from '../vault-manager';
import {
    AUTO_LOCK_ALARM_NAME,
    DEFAULT_AUTO_LOCK_MINUTES,
    SESSION_KEYS,
    STORAGE_KEYS,
    AUTHENTICATOR_TYPE,
} from '../../shared/constants';
import {
    KIND,
    type AccountSigningKey,
    type EncryptedVault,
    type VaultAccount,
    type VaultPlaintext,
} from '../../shared/types';
import type { VaultUnlockSession } from '../../domain/crypto';
import {
    decryptVaultWithSession,
    deserializeUnlockSession,
    needsIterationUpgrade,
    serializeUnlockSession,
    upgradeSessionIterations,
} from '../../domain/crypto';
import { lockVaultWithSession, unlockVault } from '../../domain/vault';
import { setLocalStorageValue, setSessionStorageValue } from '../../platform/storage';
import { clearAlarm, isAlarmArmed, scheduleAlarm } from '../../platform/alarms';
import { buildSigningKey } from '../../domain/accounts';

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

const encryptedVaultFixture: EncryptedVault = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: 'AA==' },
    cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
    ciphertext: 'AA==',
};

const sessionFixture: VaultUnlockSession = {
    key: {} as CryptoKey,
    salt: new Uint8Array([1, 2, 3]),
    iterations: 600_000,
};

function makeSrAccount(id: string, address: string): VaultAccount {
    return {
        id,
        label: id,
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: {
            kind: KIND.software,
            mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
        },
    };
}

function makeLedgerAccount(id: string, address: string): VaultAccount {
    return {
        id,
        label: id,
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: {
            kind: KIND.ledger,
            derivationPath: "m/44'/354'/0'/0'/0'",
            publicKeyHex: `0x${'11'.repeat(32)}`,
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        },
    };
}

function makeVault(accounts: VaultAccount[] = [makeSrAccount('acct_1', '5SrAddress')]): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Latent',
                rpcEndpoint: 'wss://lite.sub.latent.to:443',
                genesisHash: '0xabc',
                chainId: 'bittensor-finney',
            },
        },
        accounts,
        permissions: {},
        networkData: {},
    };
}

vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async (key: string) => (localStore[key] as unknown) ?? null),
    setLocalStorageValue: vi.fn(async (key: string, value: unknown) => {
        localStore[key] = value;
    }),
    removeLocalStorageValue: vi.fn(async (key: string) => {
        delete localStore[key];
    }),
    getSessionStorageValue: vi.fn(async (key: string) => (sessionStore[key] as unknown) ?? null),
    setSessionStorageValue: vi.fn(async (key: string, value: unknown) => {
        sessionStore[key] = value;
    }),
}));

vi.mock('../../platform/alarms', () => ({
    isAlarmArmed: vi.fn(async () => false),
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../domain/accounts', () => ({
    buildSigningKey: vi.fn((account: { address: string }): AccountSigningKey => ({
        address: account.address,
        publicKey: new Uint8Array(32),
        secretKey: new Uint8Array(64),
        cryptoType: 'sr25519',
    })),
    toPublicAccountInfo: vi.fn((account: VaultAccount) => ({
        id: account.id,
        label: account.label,
        address: account.address,
        createdAt: account.createdAt,
        signer: account.signer.kind === KIND.software ? { kind: KIND.software } : account.signer,
    })),
    toPublicAccounts: vi.fn((accounts: VaultAccount[], genesisHash: string) =>
        accounts.map((account) => ({
            address: account.address,
            name: account.label,
            type: 'sr25519' as const,
            genesisHash,
            signerKind: 'software',
        })),
    ),
}));

vi.mock('../../domain/crypto', () => ({
    createUnlockSession: vi.fn(async () => sessionFixture),
    decryptVaultWithSession: vi.fn(async () => makeVault()),
    deserializeUnlockSession: vi.fn(async () => sessionFixture),
    needsIterationUpgrade: vi.fn(() => false),
    serializeUnlockSession: vi.fn(async () => ({
        key: 'a2V5',
        salt: 'c2FsdA==',
        iterations: 600_000,
    })),
    upgradeSessionIterations: vi.fn(async () => ({
        encryptedVault: encryptedVaultFixture,
        session: sessionFixture,
    })),
}));

vi.mock('../../domain/vault', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../domain/vault')>();
    return {
        ...actual,
        lockVaultWithSession: vi.fn(async () => encryptedVaultFixture),
        unlockVault: vi.fn(async () => ({
            vault: makeVault(),
            session: sessionFixture,
        })),
    };
});

describe('VaultManager', () => {
    beforeEach(() => {
        for (const key of Object.keys(localStore)) delete localStore[key];
        for (const key of Object.keys(sessionStore)) delete sessionStore[key];
        vi.clearAllMocks();
    });

    it('initFromStorage keeps defaults when storage is empty', async () => {
        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(manager.encryptedVault).toBeNull();
        expect(manager.unlockAttempts).toEqual({ count: 0, lockedUntil: 0 });
        expect(manager.unlockedState).toBeNull();
    });

    it('initFromStorage restores lockout values from session storage', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        sessionStore[SESSION_KEYS.unlockLockout] = { count: 7, lockedUntil: 123456 };

        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(manager.unlockAttempts).toEqual({ count: 7, lockedUntil: 123456 });
    });

    it('initFromStorage clears corrupt persisted unlock session shapes', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        sessionStore[SESSION_KEYS.unlockSession] = { key: 'only-key' };

        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(setSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.unlockSession, null);
        expect(manager.unlockedState).toBeNull();
    });

    it('initFromStorage restores valid unlock session and schedules activity', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        sessionStore[SESSION_KEYS.unlockSession] = {
            key: 'a2V5',
            salt: 'c2FsdA==',
            iterations: 600_000,
            expiresAt: Date.now() + 60_000,
        };

        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(deserializeUnlockSession).toHaveBeenCalled();
        expect(decryptVaultWithSession).toHaveBeenCalledWith(encryptedVaultFixture, sessionFixture);
        expect(manager.unlockedState).not.toBeNull();
        expect(scheduleAlarm).toHaveBeenCalled();
    });

    it('a worker that restarts keeps the lock where the last activity set it', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        const expiresAt = Date.now() + 4 * 60_000;
        sessionStore[SESSION_KEYS.unlockSession] = {
            key: 'a2V5',
            salt: 'c2FsdA==',
            iterations: 600_000,
            expiresAt,
        };

        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(manager.unlockedState).not.toBeNull();
        expect(sessionStore[SESSION_KEYS.unlockSession]).toMatchObject({ expiresAt });
        const [name, minutes] = vi.mocked(scheduleAlarm).mock.lastCall!;
        expect(name).toBe(AUTO_LOCK_ALARM_NAME);
        expect(minutes).toBeGreaterThan(3.9);
        expect(minutes).toBeLessThanOrEqual(4);
    });

    it('a worker that restarts leaves an armed lock alone, which a new alarm would push back to a minute', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        sessionStore[SESSION_KEYS.unlockSession] = {
            key: 'a2V5',
            salt: 'c2FsdA==',
            iterations: 600_000,
            expiresAt: Date.now() + 5_000,
        };
        vi.mocked(isAlarmArmed).mockResolvedValueOnce(true);
        vi.mocked(scheduleAlarm).mockClear();

        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(manager.unlockedState).not.toBeNull();
        expect(scheduleAlarm).not.toHaveBeenCalled();
    });

    it('restoreUnlockSession clears expired persisted session', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        sessionStore[SESSION_KEYS.unlockSession] = {
            key: 'a2V5',
            salt: 'c2FsdA==',
            iterations: 600_000,
            expiresAt: Date.now() - 1,
        };

        const manager = new VaultManager();
        await manager.initFromStorage();

        expect(setSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.unlockSession, null);
        expect(manager.unlockedState).toBeNull();
    });

    it('restoreUnlockSession clears unlock state on decrypt failure', async () => {
        vi.mocked(decryptVaultWithSession).mockRejectedValueOnce(new Error('bad session'));
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVaultFixture;
        sessionStore[SESSION_KEYS.unlockSession] = {
            key: 'a2V5',
            salt: 'c2FsdA==',
            iterations: 600_000,
            expiresAt: Date.now() + 60_000,
        };

        const manager = new VaultManager();
        manager.signingKeys.set('5SrAddress', {
            address: '5SrAddress',
            publicKey: new Uint8Array(32).fill(9),
            secretKey: new Uint8Array(64).fill(7),
            cryptoType: 'sr25519',
        });
        await manager.initFromStorage();

        expect(manager.unlockedState).toBeNull();
        expect(manager.unlockSession).toBeNull();
        expect(clearAlarm).toHaveBeenCalledWith(AUTO_LOCK_ALARM_NAME);
    });

    it('buildUnlockedMemory creates signing keys only for sr25519 without storage side effects', () => {
        const manager = new VaultManager();
        const vault = makeVault([
            makeSrAccount('acct_sr', '5SrAddress'),
            makeLedgerAccount('acct_led', '5LedgerAddress'),
        ]);

        manager.buildUnlockedMemory(vault);

        expect(manager.unlockedState?.accounts).toHaveLength(2);
        expect(manager.signingKeys.size).toBe(1);
        expect(manager.signingKeys.has('5SrAddress')).toBe(true);
        expect(manager.signingKeys.has('5LedgerAddress')).toBe(false);
    });

    it('patchAndPersistVault decrypts, patches, encrypts and persists', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.unlockedState = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: makeVault().settings.network,
            },
            accounts: [],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };

        const result = await manager.patchAndPersistVault((vault) => ({
            patched: { ...vault, updatedAt: '2026-01-01T00:00:01.000Z' },
            result: 'ok',
        }));

        expect(result).toBe('ok');
        expect(decryptVaultWithSession).toHaveBeenCalledWith(encryptedVaultFixture, sessionFixture);
        expect(lockVaultWithSession).toHaveBeenCalled();
        expect(setLocalStorageValue).toHaveBeenCalledWith(STORAGE_KEYS.encryptedVault, encryptedVaultFixture);
        // The background writes the vault too: what renews the lock is a message from the owner's screens.
        expect(scheduleAlarm).not.toHaveBeenCalled();
    });

    it('blocks ordinary vault maintenance while a permission mutation is unresolved', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.setVaultMaintenanceGuard(() => false);

        await expect(
            manager.patchAndPersistVault((vault) => ({
                patched: vault,
                result: undefined,
            })),
        ).rejects.toMatchObject({ i18nKey: 'common:operationFailed' });

        expect(decryptVaultWithSession).not.toHaveBeenCalled();
        expect(setLocalStorageValue).not.toHaveBeenCalledWith(STORAGE_KEYS.encryptedVault, expect.anything());
    });

    it('keeps committed memory visible until candidate persistence succeeds', async () => {
        const source = makeVault([makeSrAccount('acct_1', encodeAddress(new Uint8Array(32), 42))]);
        vi.mocked(decryptVaultWithSession).mockResolvedValue(source);
        let releaseWrite!: () => void;
        let markWriteStarted!: () => void;
        const writeGate = new Promise<void>((resolve) => {
            releaseWrite = resolve;
        });
        const writeStarted = new Promise<void>((resolve) => {
            markWriteStarted = resolve;
        });
        vi.mocked(setLocalStorageValue).mockImplementationOnce(async () => {
            markWriteStarted();
            await writeGate;
        });
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.buildUnlockedMemory(source);

        const patching = manager.patchAndPersistVault((vault) => ({
            patched: { ...vault, accounts: [{ ...vault.accounts[0], label: 'Target' }] },
            result: undefined,
        }));
        await writeStarted;

        expect(manager.encryptedVault).toBe(encryptedVaultFixture);
        expect(manager.unlockedState!.accounts[0].label).toBe('acct_1');

        releaseWrite();
        await patching;
        expect(manager.unlockedState!.accounts[0].label).toBe('Target');
    });

    it('validates a replacement vault without mutating committed memory', async () => {
        const source = makeVault([makeSrAccount('acct_1', encodeAddress(new Uint8Array(32), 42))]);
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.buildUnlockedMemory(source);
        vi.mocked(buildSigningKey).mockImplementationOnce(() => {
            throw new Error('invalid software signer');
        });

        await expect(manager.validateVaultCandidate(source)).rejects.toThrow('invalid software signer');

        expect(manager.encryptedVault).toBe(encryptedVaultFixture);
        expect(manager.unlockSession).toBe(sessionFixture);
        expect(manager.unlockedState?.accounts[0].id).toBe('acct_1');
        expect(manager.signingKeys).toHaveLength(1);
    });

    it('rejects an invalid patched vault before persistence', async () => {
        const source = makeVault([makeSrAccount('acct_1', encodeAddress(new Uint8Array(32), 42))]);
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.buildUnlockedMemory(source);
        vi.mocked(setLocalStorageValue).mockClear();
        vi.mocked(buildSigningKey).mockImplementationOnce(() => {
            throw new Error('invalid patched signer');
        });

        await expect(
            manager.patchAndPersistVault((vault) => ({
                patched: { ...vault, accounts: [{ ...vault.accounts[0], label: 'Target' }] },
                result: undefined,
            })),
        ).rejects.toThrow('invalid patched signer');

        expect(setLocalStorageValue).not.toHaveBeenCalled();
        expect(manager.encryptedVault).toBe(encryptedVaultFixture);
        expect(manager.unlockedState?.accounts[0].label).toBe('acct_1');
    });

    it('rejects permission changes through the ordinary patch path before encryption or persistence', async () => {
        const address = encodeAddress(new Uint8Array(32), 42);
        const source = {
            ...makeVault([makeSrAccount('acct_1', address)]),
            permissions: {
                'https://dapp.example': {
                    origin: 'https://dapp.example',
                    accountIds: ['acct_1'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        };
        vi.mocked(decryptVaultWithSession).mockResolvedValue(source);
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.buildUnlockedMemory(source);

        await expect(
            manager.patchAndPersistVault((vault) => ({
                patched: { ...vault, permissions: {} },
                result: undefined,
            })),
        ).rejects.toThrow('Permission changes must use PermissionCoordinator');

        expect(lockVaultWithSession).not.toHaveBeenCalled();
        expect(setLocalStorageValue).not.toHaveBeenCalledWith(STORAGE_KEYS.encryptedVault, expect.anything());
        expect(manager.unlockedState!.permissions).toEqual(source.permissions);
    });

    it('runs ordinary vault patches through one exclusive queue', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.buildUnlockedMemory(makeVault());
        let releaseFirst!: () => void;
        let markFirstStarted!: () => void;
        const firstGate = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        const firstStarted = new Promise<void>((resolve) => {
            markFirstStarted = resolve;
        });
        const order: string[] = [];

        const first = manager.patchAndPersistVault(async (vault) => {
            order.push('first-start');
            markFirstStarted();
            await firstGate;
            order.push('first-end');
            return { patched: vault, result: undefined };
        });
        const second = manager.patchAndPersistVault((vault) => {
            order.push('second-start');
            return { patched: vault, result: undefined };
        });

        await firstStarted;
        expect(order).toEqual(['first-start']);
        releaseFirst();
        await Promise.all([first, second]);
        expect(order).toEqual(['first-start', 'first-end', 'second-start']);
    });

    it('patchAndPersistVault throws when unlock session is missing', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;

        await expect(manager.patchAndPersistVault((vault) => ({ patched: vault, result: undefined }))).rejects.toThrow(
            'Wallet is locked. Unlock to continue.',
        );
    });

    it('patchAndPersistVault throws when encrypted vault is missing', async () => {
        const manager = new VaultManager();
        manager.unlockSession = sessionFixture;

        await expect(manager.patchAndPersistVault((vault) => ({ patched: vault, result: undefined }))).rejects.toThrow(
            'Wallet is locked. Unlock to continue.',
        );
    });

    it('touchActivity schedules alarm and persists unlock session when unlocked', async () => {
        const manager = new VaultManager();
        manager.unlockSession = sessionFixture;
        manager.unlockedState = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: { autoLockMinutes: 5, network: makeVault().settings.network },
            accounts: [],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };

        await manager.touchActivity();

        expect(scheduleAlarm).toHaveBeenCalledWith(AUTO_LOCK_ALARM_NAME, 5);
        expect(serializeUnlockSession).toHaveBeenCalledWith(sessionFixture);
        expect(setSessionStorageValue).toHaveBeenCalledWith(
            SESSION_KEYS.unlockSession,
            expect.objectContaining({
                key: 'a2V5',
                salt: 'c2FsdA==',
                iterations: 600_000,
                expiresAt: expect.any(Number),
            }),
        );
    });

    it('touchActivity is a no-op when locked', async () => {
        const manager = new VaultManager();
        await manager.touchActivity();
        expect(scheduleAlarm).not.toHaveBeenCalled();
    });

    it('handleAutoLockAlarm clears unlock state and wipes signing keys', async () => {
        const manager = new VaultManager();
        manager.unlockedState = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: { autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES, network: makeVault().settings.network },
            accounts: [],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };
        manager.unlockSession = sessionFixture;
        manager.signingKeys.set('5SrAddress', {
            address: '5SrAddress',
            publicKey: new Uint8Array(32).fill(1),
            secretKey: new Uint8Array(64).fill(2),
            cryptoType: 'sr25519',
        });

        await manager.handleAutoLockAlarm();

        expect(manager.unlockedState).toBeNull();
        expect(manager.unlockSession).toBeNull();
        expect(manager.signingKeys.size).toBe(0);
    });

    it('requireVault and requireUnlockedState throw when missing', () => {
        const manager = new VaultManager();
        expect(() => manager.requireVault()).toThrow('Wallet vault not initialized');
        expect(() => manager.requireUnlockedState()).toThrow('Wallet is locked');
    });

    it('unlockWithPasswordAndLockout resets lockout on success and upgrades iterations', async () => {
        vi.mocked(needsIterationUpgrade).mockReturnValueOnce(true);
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockAttempts = { count: 12, lockedUntil: 999 };

        const result = await manager.unlockWithPasswordAndLockout('CorrectPass123');

        expect(result.session).toEqual(sessionFixture);
        expect(manager.unlockAttempts).toEqual({ count: 0, lockedUntil: 0 });
        expect(upgradeSessionIterations).toHaveBeenCalled();
        expect(setLocalStorageValue).toHaveBeenCalledWith(STORAGE_KEYS.encryptedVault, encryptedVaultFixture);
    });

    it('defers an iteration upgrade while a permission mutation is unresolved', async () => {
        vi.mocked(needsIterationUpgrade).mockReturnValueOnce(true);
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.setVaultMaintenanceGuard(() => false);

        await manager.unlockWithPasswordAndLockout('CorrectPass123');

        expect(upgradeSessionIterations).not.toHaveBeenCalled();
        expect(setLocalStorageValue).not.toHaveBeenCalledWith(STORAGE_KEYS.encryptedVault, expect.anything());
    });

    it('performs a deferred iteration upgrade after permission reconciliation', async () => {
        vi.mocked(needsIterationUpgrade).mockReturnValue(true);
        let maintenanceAllowed = false;
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.setVaultMaintenanceGuard(() => maintenanceAllowed);

        const unlocked = await manager.unlockWithPasswordAndLockout('CorrectPass123');
        manager.unlockSession = unlocked.session;
        maintenanceAllowed = true;

        await manager.upgradeIterationsAfterPermissionReconciliation('CorrectPass123');

        expect(upgradeSessionIterations).toHaveBeenCalledTimes(1);
        expect(setLocalStorageValue).toHaveBeenCalledWith(STORAGE_KEYS.encryptedVault, encryptedVaultFixture);
        expect(manager.unlockSession).toEqual(sessionFixture);
    });

    it('unlockWithPasswordAndLockout enforces lockout tiers on failed attempts', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        vi.mocked(unlockVault).mockRejectedValue(new Error('bad password'));

        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            for (let i = 0; i < 4; i += 1) {
                await expect(manager.unlockWithPasswordAndLockout('wrong')).rejects.toThrow('bad password');
            }
            expect(manager.unlockAttempts.lockedUntil).toBe(0);

            await expect(manager.unlockWithPasswordAndLockout('wrong')).rejects.toThrow('bad password');
            expect(manager.unlockAttempts.lockedUntil).toBe(1_000_000 + 30_000);

            manager.unlockAttempts = { count: 9, lockedUntil: 0 };
            await expect(manager.unlockWithPasswordAndLockout('wrong')).rejects.toThrow('bad password');
            expect(manager.unlockAttempts.lockedUntil).toBe(1_000_000 + 5 * 60_000);

            manager.unlockAttempts = { count: 19, lockedUntil: 0 };
            await expect(manager.unlockWithPasswordAndLockout('wrong')).rejects.toThrow('bad password');
            expect(manager.unlockAttempts.lockedUntil).toBe(1_000_000 + 30 * 60_000);
        } finally {
            nowSpy.mockRestore();
        }
    });

    it('unlockWithPasswordAndLockout throws immediate lockout error while timer is active', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockAttempts = { count: 5, lockedUntil: Date.now() + 60_000 };

        await expect(manager.unlockWithPasswordAndLockout('any')).rejects.toMatchObject({
            message: 'Too many failed unlock attempts. Try again later.',
            lockedUntil: manager.unlockAttempts.lockedUntil,
        });
    });

    it('unlockWithPasswordAndLockout allows retry when lockout expires', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockAttempts = { count: 5, lockedUntil: 1_000 };
        vi.spyOn(Date, 'now').mockReturnValue(2_000);
        vi.mocked(unlockVault).mockResolvedValueOnce({ vault: makeVault(), session: sessionFixture });

        await expect(manager.unlockWithPasswordAndLockout('correct')).resolves.toBeDefined();
    });

    it('buildUnlockedMemory clears stale ledgerMetadataCache entries', () => {
        const manager = new VaultManager();
        manager.ledgerMetadataCache.set('5Stale', {
            kind: KIND.ledger,
            publicKeyHex: '0x00',
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 99,
            ledgerAddressOffset: 0,
        });

        const vault = makeVault([makeLedgerAccount('acct_l', '5Ledger')]);
        manager.buildUnlockedMemory(vault);

        expect(manager.ledgerMetadataCache.has('5Stale')).toBe(false);
        expect(manager.ledgerMetadataCache.has('5Ledger')).toBe(true);
    });

    it('clearUnlockSession clears ledgerMetadataCache', async () => {
        const manager = new VaultManager();
        manager.ledgerMetadataCache.set('5Addr', {
            kind: KIND.ledger,
            publicKeyHex: '0x00',
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        });
        manager.unlockedState = {
            version: 1,
            updatedAt: '',
            settings: makeVault().settings,
            accounts: [],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };
        manager.unlockSession = sessionFixture;

        await manager.clearUnlockSession();

        expect(manager.ledgerMetadataCache.size).toBe(0);
    });

    it('concurrent patchAndPersistVault calls do not lose updates', async () => {
        const manager = new VaultManager();
        const baseVault = makeVault();
        let storedVault: VaultPlaintext = { ...baseVault };
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.unlockedState = {
            version: baseVault.version,
            updatedAt: baseVault.updatedAt,
            settings: baseVault.settings,
            accounts: [],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };

        vi.mocked(decryptVaultWithSession).mockImplementation(async () => ({ ...storedVault }));
        vi.mocked(lockVaultWithSession).mockImplementation(async (patched) => {
            storedVault = patched as VaultPlaintext;
            return encryptedVaultFixture;
        });

        const callA = manager.patchAndPersistVault((vault) => ({
            patched: { ...vault, updatedAt: 'A' },
            result: 'a',
        }));
        const callB = manager.patchAndPersistVault((vault) => ({
            patched: { ...vault, updatedAt: vault.updatedAt + '_B' },
            result: 'b',
        }));

        const [resA, resB] = await Promise.all([callA, callB]);
        expect(resA).toBe('a');
        expect(resB).toBe('b');
        expect(storedVault.updatedAt).toBe('A_B');
    });

    it('patchAndPersistVault mutex releases on error so subsequent calls succeed', async () => {
        const manager = new VaultManager();
        manager.encryptedVault = encryptedVaultFixture;
        manager.unlockSession = sessionFixture;
        manager.unlockedState = {
            version: 1,
            updatedAt: '',
            settings: makeVault().settings,
            accounts: [],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };

        vi.mocked(decryptVaultWithSession).mockRejectedValueOnce(new Error('decrypt boom'));

        await expect(manager.patchAndPersistVault((vault) => ({ patched: vault, result: undefined }))).rejects.toThrow(
            'decrypt boom',
        );

        vi.mocked(decryptVaultWithSession).mockResolvedValueOnce(makeVault());
        const result = await manager.patchAndPersistVault((vault) => ({
            patched: vault,
            result: 'recovered',
        }));
        expect(result).toBe('recovered');
    });

    it('savePasskeyBlob sets passkeyEnabled and clearPasskeyBlob resets it', async () => {
        const manager = new VaultManager();
        expect(manager.passkeyEnabled).toBe(false);

        await manager.savePasskeyBlob({
            credentialId: 'cred-abc',
            wrappedSession: 'ws',
            iv: 'iv',
            prfSalt: 'salt',
            authenticatorType: AUTHENTICATOR_TYPE.PLATFORM,
        });
        expect(manager.passkeyEnabled).toBe(true);

        await manager.clearPasskeyBlob();
        expect(manager.passkeyEnabled).toBe(false);
    });
});
