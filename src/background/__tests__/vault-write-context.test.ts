/**
 * Unit tests for session-explicit vault writes (src/background/__tests__/vault-write-context.test.ts).
 *
 * Covers the temporary-unlock write path: a vault write performed with an explicit
 * unlock session while the wallet stays locked must persist the patch without ever
 * rebuilding in-memory unlocked state (signing keys, unlockedState).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { u8aToHex, hexToU8a } from '@polkadot/util';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { VaultManager } from '../vault-manager';
import { cacheMultisigCallData, persistDeferredMultisigCallData } from '../controller/multisig';
import { persistAnnouncementAfterSend } from '../controller/extrinsic';
import type { ControllerContext, VaultWriteContext } from '../controller/context';
import type { AnnounceMetadata } from '../proxy-chain';
import { DEFAULT_NETWORK, STORAGE_KEYS } from '../../shared/constants';
import type { EncryptedVault, VaultPlaintext, VaultUnlockedState } from '../../shared/types';
import type { VaultUnlockSession } from '../../domain/crypto';

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

const DUMMY_ENCRYPTED_VAULT: EncryptedVault = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: 'AA==' },
    cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
    ciphertext: 'AA==',
};

const GENESIS = '0x' + 'aa'.repeat(32);
const OTHER_GENESIS = '0x' + 'bb'.repeat(32);
const MULTISIG_ADDRESS = '5MultisigAddress';
const INNER_CALL_HEX = '0x0503001122';

let currentPlain: VaultPlaintext;
let lastLockedPlain: VaultPlaintext | null = null;

vi.mock('../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
        alarms: { create: vi.fn(), clear: vi.fn() },
        runtime: { getURL: vi.fn() },
    },
}));

vi.mock('../../platform/alarms', () => ({
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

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
    setSessionStorageValues: vi.fn(async (values: Record<string, unknown>) => {
        Object.assign(sessionStore, values);
    }),
    removeSessionStorageValue: vi.fn(async (key: string) => {
        delete sessionStore[key];
    }),
}));

vi.mock('../../domain/crypto', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../domain/crypto')>();
    return {
        ...mod,
        decryptVaultWithSession: vi.fn(async () => structuredClone(currentPlain)),
        serializeUnlockSession: vi.fn(async () => ({ key: 'a2V5', salt: 'c2FsdA==', iterations: 600_000 })),
    };
});

vi.mock('../../domain/vault', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../domain/vault')>();
    return {
        ...mod,
        lockVaultWithSession: vi.fn(async (patched: VaultPlaintext) => {
            lastLockedPlain = structuredClone(patched);
            return { ...DUMMY_ENCRYPTED_VAULT, ciphertext: 'Qg==' };
        }),
    };
});

vi.mock('../chain', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../chain')>();
    return {
        ...mod,
        getChainHandle: vi.fn(async () => {
            throw new Error('offline in test');
        }),
    };
});

vi.mock('../chain/transport', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../chain/transport')>();
    return {
        ...mod,
        getClient: vi.fn(async () => {
            throw new Error('offline in test');
        }),
    };
});

vi.mock('../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn(),
}));

function makePlain(genesisHash = GENESIS): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK, genesisHash } },
        accounts: [],
        permissions: {},
        networkData: {},
    };
}

function makeUnlockedState(): VaultUnlockedState {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK, genesisHash: GENESIS } },
        accounts: [],
        permissions: {},
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
}

function makeSession(): VaultUnlockSession {
    return { key: {} as CryptoKey, salt: new Uint8Array([1, 2, 3]), iterations: 600_000 };
}

function makeLockedManager(): VaultManager {
    const manager = new VaultManager();
    manager.encryptedVault = { ...DUMMY_ENCRYPTED_VAULT };
    manager.unlockedState = null;
    return manager;
}

function makeCtx(manager: VaultManager): ControllerContext {
    return {
        vault: manager,
        ensurePendingReconcileAlarm: vi.fn(),
        reconcileActivePending: vi.fn(async () => undefined),
    } as unknown as ControllerContext;
}

function makeAnnounceMetadata(): AnnounceMetadata {
    return {
        callHash: '0x' + '11'.repeat(32),
        callDataHex: INNER_CALL_HEX,
        delay: 5,
        realAddress: '5RealAddress',
        delegateAddress: MULTISIG_ADDRESS,
        proxyType: 'Any',
        multisigAddress: MULTISIG_ADDRESS,
    };
}

beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    currentPlain = makePlain();
    lastLockedPlain = null;
});

describe('VaultManager.patchAndPersistVaultWithSession', () => {
    it('persists a patch with an explicit session while the wallet stays locked', async () => {
        const manager = makeLockedManager();

        const result = await manager.patchAndPersistVaultWithSession(makeSession(), (vault) => ({
            patched: { ...vault, updatedAt: '2026-02-02T00:00:00.000Z' },
            result: 'written',
        }));

        expect(result).toBe('written');
        expect(lastLockedPlain?.updatedAt).toBe('2026-02-02T00:00:00.000Z');
        expect(localStore[STORAGE_KEYS.encryptedVault]).toEqual({ ...DUMMY_ENCRYPTED_VAULT, ciphertext: 'Qg==' });
        expect(manager.unlockedState).toBeNull();
        expect(manager.signingKeys.size).toBe(0);
    });

    it('does not unlock in-memory state when the patch fails', async () => {
        const manager = makeLockedManager();

        await expect(
            manager.patchAndPersistVaultWithSession(makeSession(), () => {
                throw new Error('patch failed');
            }),
        ).rejects.toThrow('patch failed');

        expect(manager.unlockedState).toBeNull();
        expect(manager.signingKeys.size).toBe(0);
        expect(localStore[STORAGE_KEYS.encryptedVault]).toBeUndefined();
    });

    it('keeps rebuilding unlocked memory for the ambient patchAndPersistVault path', async () => {
        const manager = makeLockedManager();
        manager.unlockedState = makeUnlockedState();
        manager.unlockSession = makeSession();

        await manager.patchAndPersistVault((vault) => ({
            patched: { ...vault, updatedAt: '2026-03-03T00:00:00.000Z' },
            result: undefined,
        }));

        expect(manager.unlockedState).not.toBeNull();
        expect(manager.unlockedState?.updatedAt).toBe('2026-03-03T00:00:00.000Z');
    });
});

describe('cacheMultisigCallData with an explicit write context', () => {
    it('caches call data into the active network while the wallet stays locked', async () => {
        const manager = makeLockedManager();
        const ctx = makeCtx(manager);
        const writeCtx: VaultWriteContext = { genesisHash: GENESIS, session: makeSession() };

        await cacheMultisigCallData(ctx, MULTISIG_ADDRESS, INNER_CALL_HEX, writeCtx);

        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        const cache = lastLockedPlain?.networkData[GENESIS]?.multisigCallDataCache ?? {};
        expect(cache[`${MULTISIG_ADDRESS}:${callHash}`]).toBe(INNER_CALL_HEX);
        expect(manager.unlockedState).toBeNull();
        expect(manager.signingKeys.size).toBe(0);
    });

    it('fails closed when the write context genesis hash diverges from the vault', async () => {
        const manager = makeLockedManager();
        const ctx = makeCtx(manager);
        const writeCtx: VaultWriteContext = { genesisHash: OTHER_GENESIS, session: makeSession() };

        await expect(cacheMultisigCallData(ctx, MULTISIG_ADDRESS, INNER_CALL_HEX, writeCtx)).rejects.toThrow();

        expect(lastLockedPlain).toBeNull();
        expect(localStore[STORAGE_KEYS.encryptedVault]).toBeUndefined();
        expect(manager.unlockedState).toBeNull();
    });
});

describe('persistDeferredMultisigCallData', () => {
    it('writes deferred call data into the network scope it was signed on', async () => {
        const manager = makeLockedManager();
        manager.unlockedState = makeUnlockedState();
        manager.unlockSession = makeSession();
        const ctx = makeCtx(manager);

        await persistDeferredMultisigCallData(ctx, {
            multisigAddress: MULTISIG_ADDRESS,
            innerCallHex: INNER_CALL_HEX,
            genesisHash: OTHER_GENESIS,
        });

        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        const cache = lastLockedPlain?.networkData[OTHER_GENESIS]?.multisigCallDataCache ?? {};
        expect(cache[`${MULTISIG_ADDRESS}:${callHash}`]).toBe(INNER_CALL_HEX);
        expect(lastLockedPlain?.networkData[GENESIS]?.multisigCallDataCache ?? {}).toEqual({});
    });
});

describe('persistAnnouncementAfterSend with an explicit write context', () => {
    it('persists the pending announcement while the wallet stays locked', async () => {
        const manager = makeLockedManager();
        const ctx = makeCtx(manager);
        const writeCtx: VaultWriteContext = { genesisHash: GENESIS, session: makeSession() };

        await persistAnnouncementAfterSend(ctx, 'wss://test-endpoint', makeAnnounceMetadata(), writeCtx);

        const announcements = lastLockedPlain?.networkData[GENESIS]?.pendingAnnouncements ?? [];
        expect(announcements).toHaveLength(1);
        expect(announcements[0]).toMatchObject({
            callHash: '0x' + '11'.repeat(32),
            callDataHex: INNER_CALL_HEX,
            realAddress: '5RealAddress',
            delegateAddress: MULTISIG_ADDRESS,
            multisigAddress: MULTISIG_ADDRESS,
            genesisHash: GENESIS,
            status: 'pending',
        });
        expect(manager.unlockedState).toBeNull();
        expect(manager.signingKeys.size).toBe(0);
        expect(ctx.ensurePendingReconcileAlarm).toHaveBeenCalled();
    });

    it('fails closed when the write context genesis hash diverges from the vault', async () => {
        const manager = makeLockedManager();
        const ctx = makeCtx(manager);
        const writeCtx: VaultWriteContext = { genesisHash: OTHER_GENESIS, session: makeSession() };

        await expect(
            persistAnnouncementAfterSend(ctx, 'wss://test-endpoint', makeAnnounceMetadata(), writeCtx),
        ).rejects.toThrow();

        expect(lastLockedPlain).toBeNull();
        expect(manager.unlockedState).toBeNull();
    });
});
