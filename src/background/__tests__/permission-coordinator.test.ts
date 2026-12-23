import { encodeAddress } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EncryptedVault, VaultPlaintext, VaultUnlockedState } from '../../shared/types';
import { KIND } from '../../shared/types';
import { STORAGE_KEYS } from '../../shared/constants';
import type { VaultManager } from '../vault-manager';
import {
    fingerprintEncryptedVault,
    PermissionCoordinator,
    type PermissionApprovalFinalizer,
} from '../permissions/coordinator';
import { buildAuthorizedSitesProjection } from '../permissions/model';
import type { PermissionStorageAdapter } from '../permissions/store';
import { PermissionStateStore, PermissionStorageError } from '../permissions/store';

const { clearAlarm, decryptVaultWithSession, lockVaultWithSession, scheduleAlarm } = vi.hoisted(() => ({
    clearAlarm: vi.fn(async () => undefined),
    decryptVaultWithSession: vi.fn(),
    lockVaultWithSession: vi.fn(),
    scheduleAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../platform/alarms', () => ({ clearAlarm, scheduleAlarm }));
vi.mock('../../domain/crypto', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../domain/crypto')>()),
    decryptVaultWithSession,
}));
vi.mock('../../domain/vault', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../domain/vault')>()),
    lockVaultWithSession,
}));

const ADDRESS = encodeAddress(new Uint8Array(32), 42);
const BASE_ENCRYPTED = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: 'AA==' },
    cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
    ciphertext: 'base',
} satisfies EncryptedVault;
const TARGET_ENCRYPTED = { ...BASE_ENCRYPTED, ciphertext: 'target' } satisfies EncryptedVault;

function vaultWithPermission(): VaultPlaintext {
    return {
        version: 2,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Finney',
                rpcEndpoint: 'wss://example.test',
                genesisHash: `0x${'11'.repeat(32)}`,
                chainId: 'finney',
            },
        },
        accounts: [
            {
                id: 'account-1',
                label: 'Account',
                address: ADDRESS,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.software,
                    mnemonic:
                        'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
                },
            },
        ],
        permissions: {
            'https://dapp.example': {
                origin: 'https://dapp.example',
                accountIds: ['account-1'],
                updatedAt: '2026-01-01T00:00:00.000Z',
            },
        },
        networkData: {},
    };
}

function unlockedFrom(vault: VaultPlaintext): VaultUnlockedState {
    return {
        version: vault.version,
        updatedAt: vault.updatedAt,
        settings: vault.settings,
        accounts: vault.accounts,
        permissions: vault.permissions,
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    } as unknown as VaultUnlockedState;
}

class FailureStorage implements PermissionStorageAdapter {
    readonly values = new Map<string, unknown>();
    getCount = 0;
    setCount = 0;
    failAtGet = 0;
    failAtSet = 0;
    corruptPendingAtSet = 0;

    async get(key: string): Promise<unknown> {
        this.getCount += 1;
        if (this.getCount === this.failAtGet) throw new Error(`get ${this.getCount} failed`);
        return this.values.get(key) ?? null;
    }

    async set(key: string, value: unknown): Promise<void> {
        this.setCount += 1;
        if (this.setCount === this.failAtSet) throw new Error(`set ${this.setCount} failed`);
        this.values.set(key, structuredClone(value));
        if (this.setCount === this.corruptPendingAtSet) {
            const stored = this.values.get(key) as { pending?: { operationId?: string } };
            if (stored.pending) stored.pending.operationId = 'unexpected-operation';
        }
    }

    async remove(key: string): Promise<void> {
        this.values.delete(key);
    }
}

interface FakeVaultControls {
    manager: VaultManager;
    failCandidate: boolean;
    failValidation: boolean;
    failAccept: boolean;
    failCache: 'accounts' | 'proxy' | 'network' | null;
    failCacheAfterCommit: 'accounts' | 'proxy' | 'network' | null;
    failDelete: boolean;
    failDerivedCleanup: boolean;
    deleted: boolean;
    accepted: (candidate: EncryptedVault) => void;
    getPlaintext(): VaultPlaintext;
}

function createFakeVault(source: VaultPlaintext, initialEncrypted: EncryptedVault = BASE_ENCRYPTED): FakeVaultControls {
    const controls: FakeVaultControls = {
        manager: null as unknown as VaultManager,
        failCandidate: false,
        failValidation: false,
        failAccept: false,
        failCache: null,
        failCacheAfterCommit: null,
        failDelete: false,
        failDerivedCleanup: false,
        deleted: false,
        accepted: vi.fn(),
        getPlaintext: () => structuredClone(source),
    };
    let encrypted: EncryptedVault | null = initialEncrypted;
    let unlocked = unlockedFrom(source);
    let currentPlaintext = structuredClone(source);
    let queue: Promise<void> = Promise.resolve();
    const manager = {
        encryptedVault: encrypted,
        unlockSession: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
        unlockedState: unlocked,
        runExclusiveVaultOperation: async <R>(operation: () => Promise<R>) => {
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            const wait = queue;
            queue = gate;
            await wait;
            try {
                return await operation();
            } finally {
                release();
            }
        },
        patchAndPersistVault: async <R>(
            patch: (
                vault: VaultPlaintext,
            ) => Promise<{ patched: VaultPlaintext; result: R }> | { patched: VaultPlaintext; result: R },
        ) =>
            manager.runExclusiveVaultOperation(async () => {
                const { patched, result } = await patch(structuredClone(currentPlaintext));
                currentPlaintext = structuredClone(patched);
                unlocked = unlockedFrom(currentPlaintext);
                manager.unlockedState = unlocked;
                return result;
            }),
        requireUnlockSession: () => (manager as { unlockSession: unknown }).unlockSession,
        requireVault: () => {
            if (!encrypted) throw new Error('Encrypted vault is not set.');
            return encrypted;
        },
        persistEncryptedVaultCandidate: async (candidate: EncryptedVault) => {
            if (controls.failCandidate) throw new Error('candidate failed');
            encrypted = candidate;
        },
        validateVaultRecovery: async () => undefined,
        validateVaultCandidate: () => {
            if (controls.failValidation) throw new Error('invalid vault candidate');
        },
        acceptCommittedVault: (candidate: EncryptedVault, nextPlaintext: VaultPlaintext) => {
            encrypted = candidate;
            manager.encryptedVault = candidate;
            if (controls.failAccept) throw new Error('accept failed');
            currentPlaintext = structuredClone(nextPlaintext);
            unlocked = unlockedFrom(currentPlaintext);
            manager.unlockedState = unlocked;
            controls.accepted(candidate);
        },
        acceptCommittedWalletReplacement: (candidate: EncryptedVault, nextPlaintext: VaultPlaintext) => {
            encrypted = candidate;
            manager.encryptedVault = candidate;
            if (controls.failAccept) throw new Error('accept failed');
            currentPlaintext = structuredClone(nextPlaintext);
            unlocked = unlockedFrom(currentPlaintext);
            manager.unlockedState = unlocked;
            controls.accepted(candidate);
        },
        buildUnlockedMemory: (plaintext: VaultPlaintext) => {
            unlocked = unlockedFrom(plaintext);
            manager.unlockedState = unlocked;
        },
        requireUnlockedState: () => unlocked,
        persistAccountsPublicCache: vi.fn(async () => {
            if (
                controls.failCache === 'accounts' ||
                (controls.failCacheAfterCommit === 'accounts' && vi.mocked(controls.accepted).mock.calls.length > 0)
            ) {
                throw new Error('accounts cache failed');
            }
        }),
        persistProxyRelationshipsCache: vi.fn(async () => {
            if (
                controls.failCache === 'proxy' ||
                (controls.failCacheAfterCommit === 'proxy' && vi.mocked(controls.accepted).mock.calls.length > 0)
            ) {
                throw new Error('proxy cache failed');
            }
        }),
        persistNetworkConfigCache: vi.fn(async () => {
            if (
                controls.failCache === 'network' ||
                (controls.failCacheAfterCommit === 'network' && vi.mocked(controls.accepted).mock.calls.length > 0)
            ) {
                throw new Error('network cache failed');
            }
        }),
        removePersistedEncryptedVault: async () => {
            if (controls.failDelete) throw new Error('delete failed');
            controls.deleted = true;
            encrypted = null;
        },
        clearCommittedVaultMemory: () => {
            manager.encryptedVault = null;
            manager.unlockSession = null;
            manager.unlockedState = null;
        },
        discardUnlockedMemory: () => {
            manager.unlockSession = null;
            manager.unlockedState = null;
        },
        clearDerivedPublicCaches: async () => {
            if (controls.failDerivedCleanup) throw new Error('derived cleanup failed');
        },
        touchActivity: vi.fn(async () => undefined),
        touchActivityAfterCommit: vi.fn(async () => undefined),
    } as unknown as VaultManager;
    controls.manager = manager;
    controls.getPlaintext = () => structuredClone(currentPlaintext);
    return controls;
}

async function createHarness(source = vaultWithPermission(), persistedSource = source) {
    const storage = new FailureStorage();
    const initialSites = buildAuthorizedSitesProjection(persistedSource);
    storage.values.set(STORAGE_KEYS.permissionState, {
        version: 2,
        revision: 0,
        sites: initialSites,
        pending: null,
    });
    const permissionAccess = PermissionStateStore.create(storage);
    const permissionState = permissionAccess.reader;
    await permissionState.initialize();
    const vault = createFakeVault(source);
    decryptVaultWithSession.mockImplementation(async () => vault.getPlaintext());
    const approvals = {
        establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
        cancelPendingForPermissionMutation: vi.fn(async () => undefined),
        resetForWalletLifecycle: vi.fn(async () => undefined),
    } satisfies PermissionApprovalFinalizer;
    const coordinator = new PermissionCoordinator(vault.manager, permissionState, permissionAccess.writer, approvals);
    return {
        source,
        storage,
        permissionState,
        permissionWriter: permissionAccess.writer,
        vault,
        approvals,
        coordinator,
    };
}

describe('PermissionCoordinator commit protocol', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        decryptVaultWithSession.mockImplementation(async () => vaultWithPermission());
        lockVaultWithSession.mockResolvedValue(TARGET_ENCRYPTED);
    });

    it('restores the base state when encrypted vault persistence fails before commit', async () => {
        const harness = await createHarness();
        harness.vault.failCandidate = true;

        await expect(
            harness.coordinator.mutate((vault) => {
                const patched = { ...vault, permissions: {} };
                return { patched, result: true };
            }),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        expect(harness.vault.accepted).not.toHaveBeenCalled();
        expect(harness.permissionState.getSnapshot().pending).toBeNull();
        expect(harness.permissionState.getEffectiveAccounts('https://dapp.example')).toHaveLength(1);
    });

    it('does not write the encrypted candidate when the durable pending barrier fails', async () => {
        const harness = await createHarness();
        harness.storage.failAtSet = 1;

        await expect(
            harness.coordinator.mutate((vault) => ({
                patched: { ...vault, permissions: {} },
                result: undefined,
            })),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        expect(harness.vault.manager.encryptedVault).toEqual(BASE_ENCRYPTED);
        expect(harness.vault.accepted).not.toHaveBeenCalled();
        expect(harness.permissionState.getSnapshot().pending).toBeNull();
    });

    it('keeps unlock restricted while reconciliation is waiting to establish the durable barrier', async () => {
        const persistedSource = vaultWithPermission();
        const actualSource = { ...persistedSource, permissions: {} };
        const harness = await createHarness(actualSource, persistedSource);
        let releaseBarrier!: () => void;
        let markBarrierStarted!: () => void;
        const barrierGate = new Promise<void>((resolve) => {
            releaseBarrier = resolve;
        });
        const barrierStarted = new Promise<void>((resolve) => {
            markBarrierStarted = resolve;
        });
        harness.approvals.establishPermissionBarrier = vi.fn(async (establish) => {
            markBarrierStarted();
            await barrierGate;
            await establish();
        });
        harness.vault.manager.unlockedState = null;

        const activating = harness.coordinator.activateUnlockedVault(
            harness.vault.manager.requireUnlockSession(),
            actualSource,
        );
        await barrierStarted;

        expect(harness.permissionState.getEffectiveAccounts('https://dapp.example')).toBeNull();
        expect(harness.vault.manager.unlockedState).toBeNull();
        releaseBarrier();
        await activating;
        expect(harness.vault.manager.unlockedState).not.toBeNull();
    });

    it('keeps the wallet locked when unlock reconciliation fails', async () => {
        const persistedSource = vaultWithPermission();
        const actualSource = { ...persistedSource, permissions: {} };
        const harness = await createHarness(actualSource, persistedSource);
        const session = harness.vault.manager.requireUnlockSession();
        harness.vault.manager.unlockedState = null;
        harness.vault.manager.unlockSession = null;
        harness.storage.failAtSet = 1;

        await expect(harness.coordinator.activateUnlockedVault(session, actualSource)).rejects.toBeInstanceOf(
            PermissionStorageError,
        );

        expect(harness.vault.manager.unlockedState).toBeNull();
        expect(harness.vault.manager.unlockSession).toBeNull();
        expect(harness.permissionState.getEffectiveAccounts('https://dapp.example')).toBeNull();
    });

    it.each([
        'accept',
        'approvals',
        'accounts',
        'proxy',
        'network',
        'publish',
        'readback',
        'mismatch',
        'clear',
    ] as const)('keeps fail-closed pending and returns success after commit when %s fails', async (stage) => {
        const harness = await createHarness();
        if (stage === 'accept') harness.vault.failAccept = true;
        if (stage === 'approvals')
            harness.approvals.cancelPendingForPermissionMutation.mockRejectedValueOnce(
                new Error('approval cancellation failed'),
            );
        if (stage === 'accounts' || stage === 'proxy' || stage === 'network') {
            harness.vault.failCacheAfterCommit = stage;
        }
        if (stage === 'publish') harness.storage.failAtSet = 2;
        if (stage === 'readback') harness.storage.failAtGet = 2;
        if (stage === 'mismatch') harness.storage.corruptPendingAtSet = 2;
        if (stage === 'clear') harness.storage.failAtSet = 3;

        await expect(
            harness.coordinator.mutate((vault) => ({
                patched: { ...vault, permissions: {} },
                result: 'saved',
            })),
        ).resolves.toBe('saved');

        expect(harness.vault.manager.encryptedVault).toEqual(TARGET_ENCRYPTED);
        expect(harness.permissionState.getEffectiveAccounts('https://dapp.example')).toBeNull();
        expect(harness.permissionState.getSnapshot().pending).not.toBeNull();
        expect(scheduleAlarm).toHaveBeenCalled();

        const restartedAccess = PermissionStateStore.create(harness.storage);
        const restarted = restartedAccess.reader;
        await restarted.initialize();
        expect(restarted.getEffectiveAccounts('https://dapp.example')).toBeNull();

        const committedSource = { ...harness.source, permissions: {} };
        const restartedVault = createFakeVault(committedSource, TARGET_ENCRYPTED);
        decryptVaultWithSession.mockImplementation(async () => restartedVault.getPlaintext());
        const restartedApprovals = {
            establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
            cancelPendingForPermissionMutation: vi.fn(async () => undefined),
            resetForWalletLifecycle: vi.fn(async () => undefined),
        } satisfies PermissionApprovalFinalizer;
        const restartedCoordinator = new PermissionCoordinator(
            restartedVault.manager,
            restarted,
            restartedAccess.writer,
            restartedApprovals,
        );

        await restartedCoordinator.reconcile();

        expect(restarted.getSnapshot().pending).toBeNull();
        expect(restarted.getEffectiveSites()).toEqual({});
        expect(restartedApprovals.cancelPendingForPermissionMutation).toHaveBeenCalledTimes(1);
        expect(restartedVault.manager.persistAccountsPublicCache).toHaveBeenCalledTimes(1);
        expect(restartedVault.manager.persistProxyRelationshipsCache).toHaveBeenCalledTimes(1);
        expect(restartedVault.manager.persistNetworkConfigCache).toHaveBeenCalledTimes(1);
    });

    it('publishes the target, clears pending, and clears the alarm after a successful commit', async () => {
        const harness = await createHarness();

        const result = await harness.coordinator.mutate((vault) => ({
            patched: { ...vault, permissions: {} },
            result: 'saved',
        }));

        expect(result).toBe('saved');
        expect(harness.permissionState.getSnapshot()).toMatchObject({
            revision: 1,
            sites: {},
            pending: null,
        });
        expect(harness.approvals.cancelPendingForPermissionMutation).toHaveBeenCalledTimes(1);
        expect(clearAlarm).toHaveBeenCalled();
        // A page reaches this through a disconnection, which must not put the lock off.
        expect(harness.vault.manager.touchActivityAfterCommit).not.toHaveBeenCalled();
    });

    it('rejects an ambiguous target projection before the durable barrier or vault write', async () => {
        const harness = await createHarness();
        const duplicateAddress = encodeAddress(new Uint8Array(32), 0);

        await expect(
            harness.coordinator.mutate((vault) => ({
                patched: {
                    ...vault,
                    accounts: [
                        ...vault.accounts,
                        {
                            ...vault.accounts[0],
                            id: 'account-duplicate',
                            address: duplicateAddress,
                        },
                    ],
                    permissions: {
                        'https://dapp.example': {
                            ...vault.permissions['https://dapp.example'],
                            accountIds: ['account-1', 'account-duplicate'],
                        },
                    },
                },
                result: undefined,
            })),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        expect(harness.storage.setCount).toBe(0);
        expect(lockVaultWithSession).not.toHaveBeenCalled();
        expect(harness.vault.accepted).not.toHaveBeenCalled();
    });

    it('reconciles an already committed vault projection and cancels only actual revocations', async () => {
        const harness = await createHarness();
        const actualVault = { ...harness.source, permissions: {} };
        decryptVaultWithSession.mockResolvedValue(actualVault);

        await harness.coordinator.reconcile();

        expect(harness.permissionState.getSnapshot()).toMatchObject({
            revision: 1,
            sites: {},
            pending: null,
        });
        expect(harness.approvals.cancelPendingForPermissionMutation).toHaveBeenCalledWith(
            expect.objectContaining({
                approvalPolicy: 'matching_pending',
                revocations: [{ origin: 'https://dapp.example', accountIds: null }],
            }),
        );
    });

    it('refreshes derived account metadata without treating it as a permission revocation', async () => {
        const harness = await createHarness();
        const renamed = structuredClone(harness.source);
        renamed.accounts[0].label = 'Renamed';
        decryptVaultWithSession.mockResolvedValue(renamed);

        await harness.coordinator.reconcile();

        expect(harness.permissionState.getPublishedSites()['https://dapp.example'].accounts[0].name).toBe('Renamed');
        expect(harness.permissionState.getSnapshot().revision).toBe(0);
        expect(harness.approvals.cancelPendingForPermissionMutation).not.toHaveBeenCalled();
        expect(harness.vault.manager.persistAccountsPublicCache).toHaveBeenCalledTimes(1);
        expect(harness.vault.manager.persistProxyRelationshipsCache).toHaveBeenCalledTimes(1);
        expect(harness.vault.manager.persistNetworkConfigCache).toHaveBeenCalledTimes(1);
    });

    it('keeps a metadata patch committed and schedules reconciliation when locked cache persistence fails', async () => {
        const harness = await createHarness();
        harness.vault.failCache = 'network';

        await expect(
            harness.coordinator.patchVaultAndRefreshProjection((vault) => ({
                patched: {
                    ...vault,
                    accounts: vault.accounts.map((account) => ({ ...account, label: 'Ledger account' })),
                },
                result: 'saved',
            })),
        ).resolves.toBe('saved');

        expect(harness.permissionState.getPublishedSites()['https://dapp.example'].accounts[0].name).toBe(
            'Ledger account',
        );
        expect(scheduleAlarm).toHaveBeenCalled();
    });

    it('refreshes permission metadata after an ordinary vault patch through the canonical wrapper', async () => {
        const harness = await createHarness();

        await harness.coordinator.patchVaultAndRefreshProjection((vault) => ({
            patched: {
                ...vault,
                accounts: vault.accounts.map((account) => ({ ...account, label: 'Ledger account' })),
            },
            result: undefined,
        }));

        expect(harness.permissionState.getPublishedSites()['https://dapp.example'].accounts[0].name).toBe(
            'Ledger account',
        );
        expect(harness.permissionState.getSnapshot().revision).toBe(0);
        expect(harness.approvals.cancelPendingForPermissionMutation).not.toHaveBeenCalled();
    });

    it('serializes concurrent permission updates without losing the first committed change', async () => {
        const harness = await createHarness();
        let secondSawFirstCommit = false;

        const first = harness.coordinator.mutate((vault) => ({
            patched: { ...vault, permissions: {} },
            result: 'first',
        }));
        const second = harness.coordinator.mutate((vault) => {
            secondSawFirstCommit = Object.keys(vault.permissions).length === 0;
            return {
                patched: {
                    ...vault,
                    permissions: {
                        'https://second.example': {
                            origin: 'https://second.example',
                            accountIds: ['account-1'],
                            updatedAt: '2026-01-02T00:00:00.000Z',
                        },
                    },
                },
                result: 'second',
            };
        });

        await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second']);
        expect(secondSawFirstCommit).toBe(true);
        expect(harness.permissionState.getPublishedSites()).toHaveProperty('https://second.example');
        expect(harness.permissionState.getPublishedSites()).not.toHaveProperty('https://dapp.example');
    });

    it('serializes metadata refresh against permission revocation without restoring access', async () => {
        const harness = await createHarness();
        let releaseMetadataPatch!: () => void;
        let markMetadataPatchStarted!: () => void;
        const metadataPatchGate = new Promise<void>((resolve) => {
            releaseMetadataPatch = resolve;
        });
        const metadataPatchStarted = new Promise<void>((resolve) => {
            markMetadataPatchStarted = resolve;
        });

        const metadataRefresh = harness.coordinator.patchVaultAndRefreshProjection(async (vault) => {
            markMetadataPatchStarted();
            await metadataPatchGate;
            return {
                patched: {
                    ...vault,
                    accounts: vault.accounts.map((account) => ({ ...account, label: 'Renamed' })),
                },
                result: 'metadata',
            };
        });
        await metadataPatchStarted;
        const revoke = harness.coordinator.mutate((vault) => ({
            patched: { ...vault, permissions: {} },
            result: 'revoke',
        }));

        releaseMetadataPatch();
        await expect(Promise.all([metadataRefresh, revoke])).resolves.toEqual(['metadata', 'revoke']);

        expect(harness.vault.getPlaintext().accounts[0].label).toBe('Renamed');
        expect(harness.vault.getPlaintext().permissions).toEqual({});
        expect(harness.permissionState.getEffectiveSites()).toEqual({});
    });

    it('serializes an ordinary vault patch against permission revocation without losing either change', async () => {
        const harness = await createHarness();
        let releaseOrdinaryPatch!: () => void;
        let markOrdinaryPatchStarted!: () => void;
        const ordinaryPatchGate = new Promise<void>((resolve) => {
            releaseOrdinaryPatch = resolve;
        });
        const ordinaryPatchStarted = new Promise<void>((resolve) => {
            markOrdinaryPatchStarted = resolve;
        });

        const ordinaryPatch = harness.vault.manager.patchAndPersistVault(async (vault) => {
            markOrdinaryPatchStarted();
            await ordinaryPatchGate;
            return {
                patched: {
                    ...vault,
                    settings: { ...vault.settings, autoLockMinutes: 30 },
                },
                result: 'ordinary',
            };
        });
        await ordinaryPatchStarted;
        const revoke = harness.coordinator.mutate((vault) => ({
            patched: { ...vault, permissions: {} },
            result: 'revoke',
        }));

        releaseOrdinaryPatch();
        await expect(Promise.all([ordinaryPatch, revoke])).resolves.toEqual(['ordinary', 'revoke']);

        expect(harness.vault.getPlaintext().settings.autoLockMinutes).toBe(30);
        expect(harness.vault.getPlaintext().permissions).toEqual({});
        expect(harness.permissionState.getEffectiveSites()).toEqual({});
    });

    it('does not let a failed mutation leak into the next successful mutation', async () => {
        const harness = await createHarness();
        harness.vault.failCandidate = true;

        await expect(
            harness.coordinator.mutate((vault) => ({
                patched: { ...vault, permissions: {} },
                result: undefined,
            })),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        harness.vault.failCandidate = false;
        let nextSawCommittedBase = false;
        await harness.coordinator.mutate((vault) => {
            nextSawCommittedBase = Boolean(vault.permissions['https://dapp.example']);
            return { patched: vault, result: undefined };
        });

        expect(nextSawCommittedBase).toBe(true);
    });

    it.each(
        (['revoke', 'grant'] as const).flatMap((mutation) =>
            (['prepared', 'committed', 'published', 'cleared'] as const).flatMap((stage) =>
                (['restored_session', 'manual_unlock'] as const).map((unlockMode) => ({
                    mutation,
                    stage,
                    unlockMode,
                })),
            ),
        ),
    )(
        'recovers $mutation permissions after a worker restart at the $stage stage with $unlockMode',
        async ({ mutation, stage, unlockMode }) => {
            const authorized = vaultWithPermission();
            const empty = { ...authorized, permissions: {} };
            const base = mutation === 'revoke' ? authorized : empty;
            const target = mutation === 'revoke' ? empty : authorized;
            const harness = await createHarness(base);
            const baseSites = buildAuthorizedSitesProjection(base);
            const targetSites = buildAuthorizedSitesProjection(target);
            const pending = {
                version: 1 as const,
                operationId: `permission-${mutation}-${stage}`,
                baseRevision: 0,
                targetRevision: 1,
                restrictiveSites: {},
                revocations: mutation === 'revoke' ? [{ origin: 'https://dapp.example', accountIds: null }] : [],
                approvalPolicy: 'matching_pending' as const,
                baseVaultFingerprint: await fingerprintEncryptedVault(BASE_ENCRYPTED),
                targetVaultFingerprint: await fingerprintEncryptedVault(TARGET_ENCRYPTED),
            };

            await harness.permissionWriter.prepare(baseSites, pending);
            if (stage === 'published' || stage === 'cleared') {
                await harness.permissionWriter.publishCommitted(targetSites, pending);
            }
            if (stage === 'cleared') {
                await harness.permissionWriter.clearPending(pending.operationId);
            }

            const persistedVault = stage === 'prepared' ? base : target;
            const persistedEncrypted = stage === 'prepared' ? BASE_ENCRYPTED : TARGET_ENCRYPTED;
            const restartedAccess = PermissionStateStore.create(harness.storage);
            await restartedAccess.reader.initialize();
            const restartedVault = createFakeVault(persistedVault, persistedEncrypted);
            const session = restartedVault.manager.requireUnlockSession();
            const restartedApprovals = {
                establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
                cancelPendingForPermissionMutation: vi.fn(async () => undefined),
                resetForWalletLifecycle: vi.fn(async () => undefined),
            } satisfies PermissionApprovalFinalizer;
            const restartedCoordinator = new PermissionCoordinator(
                restartedVault.manager,
                restartedAccess.reader,
                restartedAccess.writer,
                restartedApprovals,
            );
            decryptVaultWithSession.mockImplementation(async () => restartedVault.getPlaintext());

            const expectedLockedSites = stage === 'cleared' ? targetSites : {};
            if (unlockMode === 'manual_unlock') {
                restartedVault.manager.unlockedState = null;
                restartedVault.manager.unlockSession = null;
            }
            expect(restartedAccess.reader.getEffectiveSites()).toEqual(expectedLockedSites);

            if (unlockMode === 'manual_unlock') {
                await restartedCoordinator.activateUnlockedVault(session, persistedVault);
            } else {
                await restartedCoordinator.reconcile();
            }

            const expectedFinalSites = stage === 'prepared' ? baseSites : targetSites;
            expect(restartedAccess.reader.getEffectiveSites()).toEqual(expectedFinalSites);
            expect(restartedAccess.reader.getSnapshot().pending).toBeNull();
            expect(restartedApprovals.cancelPendingForPermissionMutation).toHaveBeenCalledTimes(
                stage === 'committed' || stage === 'published' ? 1 : 0,
            );
        },
    );

    it('keeps repeated reconciliation idempotent after a completed revocation', async () => {
        const harness = await createHarness();
        await harness.coordinator.mutate((vault) => ({
            patched: { ...vault, permissions: {} },
            result: undefined,
        }));
        const revisionAfterCommit = harness.permissionState.getSnapshot().revision;
        const permissionWritesAfterCommit = harness.storage.setCount;

        await harness.coordinator.reconcile();
        await harness.coordinator.reconcile();

        expect(harness.permissionState.getSnapshot()).toMatchObject({
            revision: revisionAfterCommit,
            sites: {},
            pending: null,
        });
        expect(harness.storage.setCount).toBe(permissionWritesAfterCommit);
        expect(harness.approvals.cancelPendingForPermissionMutation).toHaveBeenCalledTimes(1);
    });

    it('keeps the current wallet when replacement fails before the encrypted-vault commit', async () => {
        const harness = await createHarness();
        harness.vault.failCandidate = true;
        const replacement = {
            ...harness.source,
            permissions: {
                'https://replacement.example': {
                    origin: 'https://replacement.example',
                    accountIds: ['account-1'],
                    updatedAt: '2026-01-02T00:00:00.000Z',
                },
            },
        };

        await expect(
            harness.coordinator.replaceWalletVault(
                TARGET_ENCRYPTED,
                replacement,
                harness.vault.manager.requireUnlockSession(),
            ),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        expect(harness.permissionState.getSnapshot().pending).toBeNull();
        expect(harness.permissionState.getPublishedSites()).toHaveProperty('https://dapp.example');
        expect(harness.vault.manager.encryptedVault).toEqual(BASE_ENCRYPTED);
    });

    it('writes a first wallet once: of two windows that create at the same time, the second is refused', async () => {
        const harness = await createHarness();
        const session = harness.vault.manager.requireUnlockSession();
        harness.vault.manager.encryptedVault = null;
        harness.vault.manager.unlockedState = null;

        const create = (encrypted: typeof TARGET_ENCRYPTED) =>
            harness.coordinator.createWalletVault(encrypted, harness.source, session);
        const [first, second] = await Promise.allSettled([create(TARGET_ENCRYPTED), create(BASE_ENCRYPTED)]);

        expect(first.status).toBe('fulfilled');
        expect(second).toMatchObject({
            status: 'rejected',
            reason: { message: expect.stringMatching(/already exists/) },
        });
        expect(harness.vault.manager.encryptedVault).toEqual(TARGET_ENCRYPTED);
    });

    it('rejects an invalid replacement before establishing a permission barrier', async () => {
        const harness = await createHarness();
        harness.vault.failValidation = true;

        await expect(
            harness.coordinator.replaceWalletVault(
                TARGET_ENCRYPTED,
                harness.source,
                harness.vault.manager.requireUnlockSession(),
            ),
        ).rejects.toThrow('invalid vault candidate');

        expect(harness.storage.setCount).toBe(0);
        expect(harness.permissionState.getSnapshot().pending).toBeNull();
        expect(harness.vault.manager.encryptedVault).toEqual(BASE_ENCRYPTED);
    });

    it('does not treat a prepared all-pending replacement as committed after restart', async () => {
        const harness = await createHarness();
        harness.vault.failCandidate = true;
        harness.storage.failAtSet = 2;

        await expect(
            harness.coordinator.replaceWalletVault(
                TARGET_ENCRYPTED,
                harness.source,
                harness.vault.manager.requireUnlockSession(),
            ),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        const restartedAccess = PermissionStateStore.create(harness.storage);
        await restartedAccess.reader.initialize();
        const restartedVault = createFakeVault(harness.source, BASE_ENCRYPTED);
        decryptVaultWithSession.mockImplementation(async () => restartedVault.getPlaintext());
        const restartedApprovals = {
            establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
            cancelPendingForPermissionMutation: vi.fn(async () => undefined),
            resetForWalletLifecycle: vi.fn(async () => undefined),
        } satisfies PermissionApprovalFinalizer;
        const restartedCoordinator = new PermissionCoordinator(
            restartedVault.manager,
            restartedAccess.reader,
            restartedAccess.writer,
            restartedApprovals,
        );

        await restartedCoordinator.reconcile();

        expect(restartedAccess.reader.getSnapshot().pending).toBeNull();
        expect(restartedApprovals.resetForWalletLifecycle).not.toHaveBeenCalled();
        expect(restartedAccess.reader.getPublishedSites()).toHaveProperty('https://dapp.example');
    });

    it('does not treat a re-encrypted base vault as a committed replacement after restart', async () => {
        const harness = await createHarness();
        harness.vault.failCandidate = true;
        harness.storage.failAtSet = 2;

        await expect(
            harness.coordinator.replaceWalletVault(
                TARGET_ENCRYPTED,
                harness.source,
                harness.vault.manager.requireUnlockSession(),
            ),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        const reEncryptedBase: EncryptedVault = {
            ...BASE_ENCRYPTED,
            kdf: { ...BASE_ENCRYPTED.kdf, salt: 'AQ==' },
            cipher: { ...BASE_ENCRYPTED.cipher, iv: 'AQ==' },
        };
        const restartedAccess = PermissionStateStore.create(harness.storage);
        await restartedAccess.reader.initialize();
        const restartedVault = createFakeVault(harness.source, reEncryptedBase);
        decryptVaultWithSession.mockImplementation(async () => restartedVault.getPlaintext());
        const restartedApprovals = {
            establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
            cancelPendingForPermissionMutation: vi.fn(async () => undefined),
            resetForWalletLifecycle: vi.fn(async () => undefined),
        } satisfies PermissionApprovalFinalizer;
        const restartedCoordinator = new PermissionCoordinator(
            restartedVault.manager,
            restartedAccess.reader,
            restartedAccess.writer,
            restartedApprovals,
        );

        await restartedCoordinator.reconcile();

        expect(restartedApprovals.resetForWalletLifecycle).not.toHaveBeenCalled();
        expect(restartedAccess.reader.getSnapshot().pending).toBeNull();
        expect(restartedAccess.reader.getPublishedSites()).toHaveProperty('https://dapp.example');
    });

    it('keeps replacement committed and all-pending restricted when finalization fails', async () => {
        const harness = await createHarness();
        harness.storage.failAtSet = 2;
        const replacement = {
            ...harness.source,
            permissions: {
                'https://replacement.example': {
                    origin: 'https://replacement.example',
                    accountIds: ['account-1'],
                    updatedAt: '2026-01-02T00:00:00.000Z',
                },
            },
        };

        await expect(
            harness.coordinator.replaceWalletVault(
                TARGET_ENCRYPTED,
                replacement,
                harness.vault.manager.requireUnlockSession(),
            ),
        ).resolves.toBeUndefined();

        expect(harness.vault.manager.encryptedVault).toEqual(TARGET_ENCRYPTED);
        expect(harness.permissionState.getSnapshot().pending?.approvalPolicy).toBe('all_pending');
        expect(harness.permissionState.getEffectiveSites()).toEqual(buildAuthorizedSitesProjection(replacement));
        const restarted = PermissionStateStore.create(harness.storage).reader;
        await restarted.initialize();
        expect(restarted.getEffectiveSites()).toEqual({});
    });

    it('keeps the wallet lifecycle barrier when durable session reset fails after replacement commit', async () => {
        const harness = await createHarness();
        harness.approvals.resetForWalletLifecycle.mockRejectedValueOnce(new Error('session reset failed'));

        await expect(
            harness.coordinator.replaceWalletVault(
                TARGET_ENCRYPTED,
                harness.source,
                harness.vault.manager.requireUnlockSession(),
            ),
        ).resolves.toBeUndefined();

        expect(harness.vault.manager.encryptedVault).toEqual(TARGET_ENCRYPTED);
        expect(harness.permissionState.getSnapshot().pending?.approvalPolicy).toBe('all_pending');
        expect(scheduleAlarm).toHaveBeenCalled();
        expect(harness.approvals.cancelPendingForPermissionMutation).not.toHaveBeenCalled();
    });

    it('reapplies a persisted lifecycle reset while the committed replacement is locked', async () => {
        const harness = await createHarness();
        harness.approvals.resetForWalletLifecycle.mockRejectedValueOnce(new Error('session reset failed'));
        await harness.coordinator.replaceWalletVault(
            TARGET_ENCRYPTED,
            harness.source,
            harness.vault.manager.requireUnlockSession(),
        );

        harness.vault.manager.unlockedState = null;
        harness.vault.manager.unlockSession = null;
        harness.approvals.resetForWalletLifecycle.mockClear();
        harness.approvals.resetForWalletLifecycle.mockResolvedValueOnce(undefined);

        await harness.coordinator.reconcile();

        expect(harness.approvals.resetForWalletLifecycle).toHaveBeenCalledTimes(1);
        expect(harness.permissionState.getSnapshot().pending?.approvalPolicy).toBe('all_pending');
    });

    it('does not expand a locked restrictive view when another replacement is prepared', async () => {
        const harness = await createHarness();
        const restrictedReplacement = { ...harness.source, permissions: {} };
        const replacementSession = harness.vault.manager.requireUnlockSession();
        harness.approvals.resetForWalletLifecycle.mockRejectedValueOnce(new Error('session reset failed'));
        await harness.coordinator.replaceWalletVault(TARGET_ENCRYPTED, restrictedReplacement, replacementSession);

        harness.vault.manager.unlockedState = null;
        harness.vault.manager.unlockSession = null;
        harness.vault.failCandidate = true;
        harness.storage.failAtSet = 3;

        await expect(
            harness.coordinator.replaceWalletVault(TARGET_ENCRYPTED, harness.source, replacementSession),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        expect(harness.permissionState.getSnapshot().pending?.restrictiveSites).toEqual({});
        expect(harness.permissionState.getEffectiveSites()).toEqual({});
    });

    it('recognizes a committed all-pending replacement with unchanged permissions after restart', async () => {
        const harness = await createHarness();
        harness.approvals.resetForWalletLifecycle.mockRejectedValueOnce(new Error('session reset failed'));
        await harness.coordinator.replaceWalletVault(
            TARGET_ENCRYPTED,
            harness.source,
            harness.vault.manager.requireUnlockSession(),
        );

        const restartedAccess = PermissionStateStore.create(harness.storage);
        await restartedAccess.reader.initialize();
        const restartedVault = createFakeVault(harness.source, TARGET_ENCRYPTED);
        decryptVaultWithSession.mockImplementation(async () => restartedVault.getPlaintext());
        const restartedApprovals = {
            establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
            cancelPendingForPermissionMutation: vi.fn(async () => undefined),
            resetForWalletLifecycle: vi.fn(async () => undefined),
        } satisfies PermissionApprovalFinalizer;
        const restartedCoordinator = new PermissionCoordinator(
            restartedVault.manager,
            restartedAccess.reader,
            restartedAccess.writer,
            restartedApprovals,
        );

        await restartedCoordinator.reconcile();

        expect(restartedApprovals.resetForWalletLifecycle).toHaveBeenCalledTimes(1);
        expect(restartedAccess.reader.getSnapshot().pending).toBeNull();
    });

    it('recognizes a committed replacement when only non-ciphertext envelope fields changed', async () => {
        const harness = await createHarness();
        const replacementEncrypted: EncryptedVault = {
            ...BASE_ENCRYPTED,
            cipher: { ...BASE_ENCRYPTED.cipher, iv: 'AQ==' },
        };
        harness.approvals.resetForWalletLifecycle.mockRejectedValueOnce(new Error('session reset failed'));
        await harness.coordinator.replaceWalletVault(
            replacementEncrypted,
            harness.source,
            harness.vault.manager.requireUnlockSession(),
        );

        const restartedAccess = PermissionStateStore.create(harness.storage);
        await restartedAccess.reader.initialize();
        const restartedVault = createFakeVault(harness.source, replacementEncrypted);
        decryptVaultWithSession.mockImplementation(async () => restartedVault.getPlaintext());
        const restartedApprovals = {
            establishPermissionBarrier: (establish: () => Promise<void>) => establish(),
            cancelPendingForPermissionMutation: vi.fn(async () => undefined),
            resetForWalletLifecycle: vi.fn(async () => undefined),
        } satisfies PermissionApprovalFinalizer;
        const restartedCoordinator = new PermissionCoordinator(
            restartedVault.manager,
            restartedAccess.reader,
            restartedAccess.writer,
            restartedApprovals,
        );

        await restartedCoordinator.reconcile();

        expect(restartedApprovals.resetForWalletLifecycle).toHaveBeenCalledTimes(1);
        expect(restartedAccess.reader.getSnapshot().pending).toBeNull();
    });

    it('restores the permission envelope when encrypted-vault deletion fails before commit', async () => {
        const harness = await createHarness();
        harness.vault.failDelete = true;

        await expect(harness.coordinator.deleteWallet()).rejects.toBeInstanceOf(PermissionStorageError);

        expect(harness.vault.deleted).toBe(false);
        expect(harness.vault.manager.encryptedVault).toEqual(BASE_ENCRYPTED);
        expect(harness.permissionState.getSnapshot().pending).toBeNull();
        expect(harness.permissionState.getEffectiveAccounts('https://dapp.example')).toHaveLength(1);
    });

    it('keeps wallet deletion committed and access empty when derived cleanup fails', async () => {
        const harness = await createHarness();
        harness.vault.failDerivedCleanup = true;

        await expect(harness.coordinator.deleteWallet()).resolves.toBeUndefined();

        expect(harness.vault.deleted).toBe(true);
        expect(harness.vault.manager.encryptedVault).toBeNull();
        expect(harness.permissionState.getEffectiveSites()).toEqual({});
        expect(harness.permissionState.getSnapshot().pending).not.toBeNull();
        expect(scheduleAlarm).toHaveBeenCalled();
    });

    it('keeps the empty lifecycle barrier when durable session reset fails after wallet deletion', async () => {
        const harness = await createHarness();
        harness.approvals.resetForWalletLifecycle.mockRejectedValueOnce(new Error('session reset failed'));

        await expect(harness.coordinator.deleteWallet()).resolves.toBeUndefined();

        expect(harness.vault.deleted).toBe(true);
        expect(harness.vault.manager.encryptedVault).toBeNull();
        expect(harness.permissionState.getSnapshot().pending?.approvalPolicy).toBe('all_pending');
        expect(harness.permissionState.getEffectiveSites()).toEqual({});
        expect(scheduleAlarm).toHaveBeenCalled();

        await expect(harness.coordinator.reconcile()).resolves.toBeUndefined();

        expect(harness.permissionState.getSnapshot().pending).toBeNull();
        expect(harness.approvals.resetForWalletLifecycle).toHaveBeenCalledTimes(2);
    });

    it('does not create a new permission revision for an already-empty missing wallet', async () => {
        const source = { ...vaultWithPermission(), permissions: {} };
        const harness = await createHarness(source);
        harness.vault.manager.encryptedVault = null;
        harness.vault.manager.unlockedState = null;

        await expect(harness.coordinator.reconcile()).resolves.toBeUndefined();

        expect(harness.permissionState.getSnapshot()).toMatchObject({
            revision: 0,
            sites: {},
            pending: null,
        });
        expect(harness.approvals.resetForWalletLifecycle).toHaveBeenCalledTimes(1);
    });
});
