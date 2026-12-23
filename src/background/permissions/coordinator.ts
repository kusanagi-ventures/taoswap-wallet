import { VAULT_PLAINTEXT_VERSION } from '../../shared/constants';
import { decryptVaultWithSession } from '../../domain/crypto';
import type { VaultUnlockSession } from '../../domain/crypto';
import { lockVaultWithSession, prunePermissionsForAccountIds } from '../../domain/vault';
import { scheduleAlarm, clearAlarm } from '../../platform/alarms';
import { PERMISSION_RECONCILE_ALARM_NAME } from '../../shared/constants';
import type { EncryptedVault, VaultPlaintext } from '../../shared/types';
import { createId } from '../../shared/utils';
import { debug, errDetail } from '../../shared/logger';
import type { VaultManager } from '../vault-manager';
import {
    buildAuthorizedSitesProjection,
    computePermissionRevocations,
    haveEqualAuthorizedSites,
    haveEqualEffectivePermissions,
    intersectAuthorizedSites,
    type ApprovalCancellationPolicy,
    type PendingPermissionMutationV1,
} from './model';
import {
    assertValidAuthorizedSites,
    PermissionStateStore,
    PermissionStorageError,
    type PermissionStateWriter,
} from './store';

const PERMISSION_RECONCILE_RETRY_MINUTES = 1;
const VAULT_FINGERPRINT_ALGORITHM = 'SHA-256';

/** @internal Exported for deterministic crash-recovery regression tests. */
export async function fingerprintEncryptedVault(vault: EncryptedVault | null): Promise<string | null> {
    if (!vault) return null;
    const canonicalEnvelope = JSON.stringify([
        vault.version,
        vault.updatedAt,
        vault.kdf.algorithm,
        vault.kdf.hash,
        vault.kdf.iterations,
        vault.kdf.salt,
        vault.cipher.algorithm,
        vault.cipher.iv,
        vault.ciphertext,
    ]);
    const digest = await crypto.subtle.digest(VAULT_FINGERPRINT_ALGORITHM, new TextEncoder().encode(canonicalEnvelope));
    return `0x${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export interface PermissionApprovalFinalizer {
    establishPermissionBarrier(establish: () => Promise<void>): Promise<void>;
    cancelPendingForPermissionMutation(pending: PendingPermissionMutationV1): Promise<void>;
    resetForWalletLifecycle(): Promise<void>;
}

export interface PermissionMutationOptions {
    approvalPolicy?: ApprovalCancellationPolicy;
}

export class PermissionCoordinator {
    constructor(
        private readonly vault: VaultManager,
        private readonly permissionState: PermissionStateStore,
        private readonly permissionWriter: PermissionStateWriter,
        private readonly approvals: PermissionApprovalFinalizer,
    ) {}

    async patchVaultAndRefreshProjection<R>(
        patch: (
            vault: VaultPlaintext,
        ) => Promise<{ patched: VaultPlaintext; result: R }> | { patched: VaultPlaintext; result: R },
    ): Promise<R> {
        if (this.permissionState.getSnapshot().pending) {
            await this.reconcile();
        }
        const result = await this.vault.patchAndPersistVault(patch);
        await this.refreshDerivedStateAfterVaultCommit();
        return result;
    }

    async mutate<R>(
        patch: (
            vault: VaultPlaintext,
        ) => Promise<{ patched: VaultPlaintext; result: R }> | { patched: VaultPlaintext; result: R },
        options: PermissionMutationOptions = {},
    ): Promise<R> {
        return this.vault.runExclusiveVaultOperation(() => this.mutateInsideQueue(patch, options));
    }

    private async mutateInsideQueue<R>(
        patch: (
            vault: VaultPlaintext,
        ) => Promise<{ patched: VaultPlaintext; result: R }> | { patched: VaultPlaintext; result: R },
        options: PermissionMutationOptions = {},
    ): Promise<R> {
        await this.reconcileInsideQueue();

        const session = this.vault.requireUnlockSession();
        const encrypted = this.vault.requireVault();
        const source = await decryptVaultWithSession(encrypted, session);
        const workingSource = structuredClone(source);
        const baseSites = buildAuthorizedSitesProjection(source);
        assertValidAuthorizedSites(baseSites);
        let prepared: PendingPermissionMutationV1 | null = null;
        let committed = false;
        let mutationResult: R | undefined;

        try {
            const { patched, result } = await patch(workingSource);
            mutationResult = result;
            if (patched === workingSource) return result;
            await this.vault.validateVaultCandidate(patched);
            const targetSites = buildAuthorizedSitesProjection(patched);
            assertValidAuthorizedSites(targetSites);
            const snapshot = this.permissionState.getSnapshot();
            const baseRevision = snapshot.revision;
            const candidate = await lockVaultWithSession(patched, session, encrypted);
            prepared = {
                version: 1,
                operationId: createId('permission'),
                baseRevision,
                targetRevision: baseRevision + 1,
                restrictiveSites: intersectAuthorizedSites(baseSites, targetSites),
                revocations: computePermissionRevocations(baseSites, targetSites),
                approvalPolicy: options.approvalPolicy ?? 'matching_pending',
                baseVaultFingerprint: await fingerprintEncryptedVault(encrypted),
                targetVaultFingerprint: await fingerprintEncryptedVault(candidate),
            };

            await this.approvals.establishPermissionBarrier(() =>
                this.permissionWriter.prepare(baseSites, prepared as PendingPermissionMutationV1),
            );
            await this.vault.persistEncryptedVaultCandidate(candidate);
            committed = true;
            this.vault.acceptCommittedVault(candidate, patched);
            this.permissionWriter.markCommitted(targetSites);

            try {
                await this.finalizeCommitted(prepared, targetSites);
            } catch (error) {
                debug('[permission-coordinator]', 'post-commit finalization failed', errDetail(error));
                await this.scheduleReconciliation();
            }

            await this.vault.touchActivityAfterCommit();
            return result;
        } catch (error) {
            if (committed) {
                debug('[permission-coordinator]', 'post-commit permission memory update failed', errDetail(error));
                await this.scheduleReconciliation();
                return mutationResult as R;
            }
            this.vault.buildUnlockedMemory(source);
            if (prepared) {
                try {
                    await this.permissionWriter.replaceFromVault(baseSites, prepared.baseRevision);
                } catch (restoreError) {
                    debug(
                        '[permission-coordinator]',
                        'restore permission state after pre-commit failure failed',
                        errDetail(restoreError),
                    );
                }
            }
            if (error instanceof PermissionStorageError) throw error;
            const wrapped = new PermissionStorageError('Permission change was not saved.', { cause: error });
            debug('[permission-coordinator]', 'pre-commit permission mutation failed', errDetail(error));
            throw wrapped;
        }
    }

    async reconcile(): Promise<void> {
        if (!this.vault.encryptedVault) {
            await this.vault.runExclusiveVaultOperation(() => this.reconcileMissingVaultInsideQueue());
            return;
        }
        if (!this.vault.unlockedState) {
            const pending = this.permissionState.getSnapshot().pending;
            if (pending?.approvalPolicy === 'all_pending') {
                try {
                    await this.approvals.resetForWalletLifecycle();
                } catch (error) {
                    debug('[permission-coordinator]', 'locked wallet lifecycle session reset failed', errDetail(error));
                }
            }
            return;
        }
        await this.vault.runExclusiveVaultOperation(async () => {
            await this.reconcileInsideQueue();
            await this.migratePlaintextInsideQueue();
        });
    }

    async activateUnlockedVault(session: VaultUnlockSession, plaintext: VaultPlaintext): Promise<void> {
        await this.vault.runExclusiveVaultOperation(async () => {
            await this.vault.validateVaultRecovery(plaintext);
            const actualSites = buildAuthorizedSitesProjection(plaintext);
            assertValidAuthorizedSites(actualSites);
            this.permissionWriter.markRestrictive(
                intersectAuthorizedSites(this.permissionState.getEffectiveSites(), actualSites),
            );
            const previousSession = this.vault.unlockSession;
            const wasUnlocked = this.vault.unlockedState !== null;
            this.vault.unlockSession = session;
            try {
                await this.reconcileInsideQueue(plaintext, true);
                await this.migratePlaintextInsideQueue();
            } catch (error) {
                debug('[permission-coordinator]', 'activate unlocked vault reconciliation failed', errDetail(error));
                if (wasUnlocked && previousSession) {
                    this.vault.unlockSession = previousSession;
                } else {
                    this.vault.discardUnlockedMemory();
                }
                throw error;
            }
        });
    }

    private async migratePlaintextInsideQueue(): Promise<void> {
        if (!this.vault.unlockedState || this.vault.unlockedState.version === VAULT_PLAINTEXT_VERSION) return;
        await this.mutateInsideQueue((vault) => ({
            patched: { ...vault, version: VAULT_PLAINTEXT_VERSION },
            result: undefined,
        }));
    }

    async healDanglingPermissionIds(): Promise<void> {
        if (!this.vault.unlockedState) {
            await this.reconcile();
            return;
        }
        // Visible IDs can prove a no-op; missing IDs must be checked against the full vault below.
        const visibleIds = new Set(this.vault.unlockedState.accounts.map((account) => account.id));
        if (
            !this.permissionState.getSnapshot().pending &&
            Object.values(this.vault.unlockedState.permissions).every((permission) =>
                permission.accountIds.every((id) => visibleIds.has(id)),
            )
        )
            return;
        await this.mutate((vault) => {
            const validAccountIds = new Set(vault.accounts.map((account) => account.id));
            const danglingAccountIds = new Set(
                Object.values(vault.permissions)
                    .flatMap((permission) => permission.accountIds)
                    .filter((accountId) => !validAccountIds.has(accountId)),
            );
            const permissions = prunePermissionsForAccountIds(vault.permissions, danglingAccountIds);
            if (permissions === vault.permissions) return { patched: vault, result: undefined };
            return {
                patched: {
                    ...vault,
                    permissions,
                    updatedAt: new Date().toISOString(),
                },
                result: undefined,
            };
        });
    }

    async refreshDerivedStateAfterVaultCommit(): Promise<void> {
        if (!this.vault.unlockedState) return;
        try {
            await this.reconcile();
        } catch (error) {
            debug('[permission-coordinator]', 'refresh derived permission state failed', errDetail(error));
            await this.scheduleReconciliation();
        }
    }

    /** Writes the first wallet. Refused once one exists, whose keys this one would erase. */
    async createWalletVault(
        candidate: EncryptedVault,
        plaintext: VaultPlaintext,
        session: VaultUnlockSession,
    ): Promise<void> {
        await this.writeWalletVault(candidate, plaintext, session, true);
    }

    async replaceWalletVault(
        candidate: EncryptedVault,
        plaintext: VaultPlaintext,
        session: VaultUnlockSession,
    ): Promise<void> {
        await this.writeWalletVault(candidate, plaintext, session, false);
    }

    private async writeWalletVault(
        candidate: EncryptedVault,
        plaintext: VaultPlaintext,
        session: VaultUnlockSession,
        first: boolean,
    ): Promise<void> {
        await this.vault.runExclusiveVaultOperation(async () => {
            if (first && this.vault.encryptedVault) throw new Error('Wallet already exists. Unlock it instead.');
            await this.reconcileInsideQueue();
            await this.vault.validateVaultCandidate(plaintext);
            const snapshot = this.permissionState.getSnapshot();
            const baseSites = this.vault.unlockedState
                ? buildAuthorizedSitesProjection(this.vault.unlockedState)
                : this.permissionState.getEffectiveSites();
            const targetSites = buildAuthorizedSitesProjection(plaintext);
            assertValidAuthorizedSites(baseSites);
            assertValidAuthorizedSites(targetSites);
            const pending: PendingPermissionMutationV1 = {
                version: 1,
                operationId: createId('permission'),
                baseRevision: snapshot.revision,
                targetRevision: snapshot.revision + 1,
                restrictiveSites: intersectAuthorizedSites(baseSites, targetSites),
                revocations: computePermissionRevocations(baseSites, targetSites),
                approvalPolicy: 'all_pending',
                baseVaultFingerprint: await fingerprintEncryptedVault(this.vault.encryptedVault),
                targetVaultFingerprint: await fingerprintEncryptedVault(candidate),
            };
            let committed = false;
            try {
                await this.approvals.establishPermissionBarrier(() =>
                    this.permissionWriter.prepare(baseSites, pending),
                );
                await this.vault.persistEncryptedVaultCandidate(candidate);
                committed = true;
                this.vault.unlockSession = session;
                this.vault.unlockAttempts = { count: 0, lockedUntil: 0 };
                this.vault.acceptCommittedWalletReplacement(candidate, plaintext);
                this.permissionWriter.markCommitted(targetSites);
                try {
                    await this.finalizeCommitted(pending, targetSites);
                } catch (error) {
                    debug(
                        '[permission-coordinator]',
                        'post-commit wallet replacement finalization failed',
                        errDetail(error),
                    );
                    await this.scheduleReconciliation();
                }
            } catch (error) {
                if (committed) {
                    debug(
                        '[permission-coordinator]',
                        'post-commit wallet replacement memory update failed',
                        errDetail(error),
                    );
                    await this.scheduleReconciliation();
                    return;
                }
                try {
                    await this.permissionWriter.replaceFromVault(baseSites, pending.baseRevision);
                } catch (restoreError) {
                    debug(
                        '[permission-coordinator]',
                        'restore permission state after wallet replacement failure failed',
                        errDetail(restoreError),
                    );
                }
                throw new PermissionStorageError('Wallet replacement was not saved.', { cause: error });
            }
        });
    }

    async deleteWallet(password?: string): Promise<void> {
        const deleteInsideQueue = async (): Promise<void> => {
            await this.reconcileInsideQueue();
            const snapshot = this.permissionState.getSnapshot();
            const baseSites = this.vault.unlockedState
                ? buildAuthorizedSitesProjection(this.vault.unlockedState)
                : snapshot.sites;
            const pending: PendingPermissionMutationV1 = {
                version: 1,
                operationId: createId('permission'),
                baseRevision: snapshot.revision,
                targetRevision: snapshot.revision + 1,
                restrictiveSites: {},
                revocations: Object.keys(baseSites).map((origin) => ({ origin, accountIds: null })),
                approvalPolicy: 'all_pending',
                baseVaultFingerprint: await fingerprintEncryptedVault(this.vault.encryptedVault),
                targetVaultFingerprint: null,
            };
            assertValidAuthorizedSites(baseSites);
            await this.approvals.establishPermissionBarrier(() => this.permissionWriter.prepare(baseSites, pending));
            try {
                await this.vault.removePersistedEncryptedVault();
            } catch (error) {
                debug('[permission-coordinator]', 'remove encrypted vault failed', errDetail(error));
                try {
                    await this.permissionWriter.replaceFromVault(baseSites, pending.baseRevision);
                } catch (restoreError) {
                    debug(
                        '[permission-coordinator]',
                        'restore permission state after wallet delete failure failed',
                        errDetail(restoreError),
                    );
                }
                throw new PermissionStorageError('Wallet deletion was not saved.', { cause: error });
            }

            this.vault.clearCommittedVaultMemory();
            this.permissionWriter.markCommitted({});
            try {
                await this.finalizeMissingVault(pending);
            } catch (error) {
                debug('[permission-coordinator]', 'post-commit wallet deletion cleanup failed', errDetail(error));
                await this.scheduleReconciliation();
            }
        };

        if (password) {
            await this.vault.runExclusiveWithPassword(password, deleteInsideQueue);
            return;
        }
        await this.vault.runExclusiveVaultOperation(deleteInsideQueue);
    }

    private async reconcileMissingVaultInsideQueue(): Promise<void> {
        const snapshot = this.permissionState.getSnapshot();
        if (!snapshot.pending && Object.keys(snapshot.sites).length === 0) {
            await this.approvals.resetForWalletLifecycle();
            this.permissionWriter.markCommitted({});
            this.permissionWriter.resetLivePhase();
            await this.clearReconciliationAlarm();
            return;
        }
        const pending =
            snapshot.pending?.approvalPolicy === 'all_pending'
                ? snapshot.pending
                : {
                      version: 1 as const,
                      operationId: createId('permission-missing-vault'),
                      baseRevision: snapshot.revision,
                      targetRevision: snapshot.revision + 1,
                      restrictiveSites: {},
                      revocations: Object.keys(snapshot.sites).map((origin) => ({ origin, accountIds: null })),
                      approvalPolicy: 'all_pending' as const,
                      baseVaultFingerprint: null,
                      targetVaultFingerprint: null,
                  };
        if (snapshot.pending !== pending) {
            await this.approvals.establishPermissionBarrier(() =>
                this.permissionWriter.prepare(snapshot.sites, pending),
            );
        }
        this.permissionWriter.markCommitted({});
        try {
            await this.finalizeMissingVault(pending);
        } catch (error) {
            debug('[permission-coordinator]', 'missing-vault reconciliation failed', errDetail(error));
            await this.scheduleReconciliation();
            throw error;
        }
    }

    private async finalizeMissingVault(pending: PendingPermissionMutationV1): Promise<void> {
        await this.approvals.resetForWalletLifecycle();
        await this.vault.clearDerivedPublicCaches();
        await this.permissionWriter.publishCommitted({}, pending);
        await this.assertPersistedPending(pending);
        await this.permissionWriter.clearPending(pending.operationId);
        await this.clearReconciliationAlarm();
    }

    private async reconcileInsideQueue(validatedPlaintext?: VaultPlaintext, activateMemory = false): Promise<void> {
        const session = this.vault.unlockSession;
        const encrypted = this.vault.encryptedVault;
        if (!session || !encrypted) return;

        const plaintext = validatedPlaintext ?? (await decryptVaultWithSession(encrypted, session));
        // Only activateUnlockedVault supplies plaintext, after validating it in this same queue.
        if (!validatedPlaintext) await this.vault.validateVaultRecovery(plaintext);
        const ensureActiveMemory = (): void => {
            if (!activateMemory) return;
            this.vault.buildUnlockedMemory(plaintext);
            activateMemory = false;
        };
        const actualSites = buildAuthorizedSitesProjection(plaintext);
        assertValidAuthorizedSites(actualSites);
        const snapshot = this.permissionState.getSnapshot();
        const pending = snapshot.pending;

        if (!pending) {
            if (haveEqualEffectivePermissions(snapshot.sites, actualSites)) {
                if (!haveEqualAuthorizedSites(snapshot.sites, actualSites)) {
                    try {
                        await this.permissionWriter.refreshDerivedSites(actualSites);
                        ensureActiveMemory();
                        await this.persistLockedModeCaches();
                        this.permissionWriter.resetLivePhase();
                    } catch (error) {
                        debug('[permission-coordinator]', 'refresh permission projection failed', errDetail(error));
                        await this.scheduleReconciliation();
                        throw error;
                    }
                } else {
                    ensureActiveMemory();
                    await this.persistLockedModeCaches();
                    this.permissionWriter.resetLivePhase();
                }
                return;
            }

            const reconciliationPending: PendingPermissionMutationV1 = {
                version: 1,
                operationId: createId('permission-reconcile'),
                baseRevision: snapshot.revision,
                targetRevision: snapshot.revision + 1,
                restrictiveSites: intersectAuthorizedSites(snapshot.sites, actualSites),
                revocations: computePermissionRevocations(snapshot.sites, actualSites),
                approvalPolicy: 'matching_pending',
                baseVaultFingerprint: null,
                targetVaultFingerprint: await fingerprintEncryptedVault(encrypted),
            };
            try {
                await this.approvals.establishPermissionBarrier(() =>
                    this.permissionWriter.prepare(snapshot.sites, reconciliationPending),
                );
                ensureActiveMemory();
                this.permissionWriter.markCommitted(actualSites);
                await this.finalizeCommitted(reconciliationPending, actualSites);
            } catch (error) {
                debug('[permission-coordinator]', 'reconcile permission projection failed', errDetail(error));
                await this.scheduleReconciliation();
                throw error;
            }
            return;
        }

        const currentVaultFingerprint = await fingerprintEncryptedVault(encrypted);
        let targetWasCommitted = snapshot.revision === pending.targetRevision;
        if (!targetWasCommitted && currentVaultFingerprint === pending.targetVaultFingerprint) {
            targetWasCommitted = true;
        } else if (!targetWasCommitted && currentVaultFingerprint === pending.baseVaultFingerprint) {
            targetWasCommitted = false;
        } else if (!targetWasCommitted && haveEqualEffectivePermissions(snapshot.sites, actualSites)) {
            targetWasCommitted = false;
        } else if (!targetWasCommitted) {
            throw new PermissionStorageError('Encrypted vault changed during permission reconciliation.');
        }
        if (!targetWasCommitted) {
            await this.permissionWriter.replaceFromVault(actualSites, pending.baseRevision);
            await this.clearReconciliationAlarm();
            ensureActiveMemory();
            return;
        }

        ensureActiveMemory();
        if (!this.vault.unlockedState) this.vault.buildUnlockedMemory(plaintext);
        this.permissionWriter.markCommitted(actualSites);
        try {
            await this.finalizeCommitted(pending, actualSites);
        } catch (error) {
            debug('[permission-coordinator]', 'permission reconciliation failed', errDetail(error));
            await this.scheduleReconciliation();
            throw error;
        }
    }

    private async finalizeCommitted(
        pending: PendingPermissionMutationV1,
        targetSites: ReturnType<typeof buildAuthorizedSitesProjection>,
    ): Promise<void> {
        if (pending.approvalPolicy === 'all_pending') {
            await this.approvals.resetForWalletLifecycle();
        } else {
            await this.approvals.cancelPendingForPermissionMutation(pending);
        }
        await this.persistLockedModeCaches();
        await this.permissionWriter.publishCommitted(targetSites, pending);
        await this.assertPersistedPending(pending);
        await this.permissionWriter.clearPending(pending.operationId);
        await this.clearReconciliationAlarm();
    }

    private async persistLockedModeCaches(): Promise<void> {
        const state = this.vault.requireUnlockedState();
        await this.vault.persistAccountsPublicCache(state.accounts);
        await this.vault.persistProxyRelationshipsCache(state.proxyRelationships, state.settings.network.genesisHash);
        await this.vault.persistNetworkConfigCache(state.settings.network);
    }

    private async assertPersistedPending(pending: PendingPermissionMutationV1): Promise<void> {
        const persisted = await this.permissionState.readPersistedSnapshot();
        if (
            persisted.pending?.operationId !== pending.operationId ||
            persisted.pending.baseRevision !== pending.baseRevision ||
            persisted.pending.targetRevision !== pending.targetRevision
        ) {
            throw new PermissionStorageError('Permission mutation changed during finalization.');
        }
    }

    private async scheduleReconciliation(): Promise<void> {
        try {
            await scheduleAlarm(PERMISSION_RECONCILE_ALARM_NAME, PERMISSION_RECONCILE_RETRY_MINUTES);
        } catch (error) {
            debug('[permission-coordinator]', 'schedule permission reconciliation failed', errDetail(error));
        }
    }

    private async clearReconciliationAlarm(): Promise<void> {
        try {
            await clearAlarm(PERMISSION_RECONCILE_ALARM_NAME);
        } catch (error) {
            debug('[permission-coordinator]', 'clear permission reconciliation alarm failed', errDetail(error));
        }
    }
}
