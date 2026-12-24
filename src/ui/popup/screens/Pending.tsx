/**
 * Popup screen: Pending (announcements + multisig operations, aggregated across all accounts).
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { walletState, pendingVerified, updateState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { replace } from '../../lib/navigate';
import { navigateToAccount } from '../../lib/account-navigation';
import { AnnouncementSection, type AnnouncementOperationResult } from '../../components/AnnouncementSection';
import { MultisigOperationSection, type ExecuteResult } from '../../components/MultisigOperationSection';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildCallbackResult, buildErrorResult, buildNestedResult, buildSingleResult } from '../../lib/result-builders';
import { MULTISIG_OP_COPY } from '../../components/MultisigOperationSection';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Badge, Button, OrbitSpinner } from '../../components/ui';
import { truncateMiddle } from '../../lib/format';
import { isPureProxy, isMultisig, KIND } from '../../../shared/types';
import type { PendingAnnouncement, VaultAccountPublicInfo, ProxyRelationship } from '../../../shared/types';
import { resolveSupportedAnnouncementActions } from '../../../domain/announcement-actions';
import { accountAddressesEqual, findAccountByAddress } from '../../../shared/identity';
import {
    getActionableMultisigs,
    countActionableOps,
    EMPTY_PENDING_OPS,
    EMPTY_PENDING_OPS_MAP,
} from '../../../shared/multisig-utils';
import { ChevronRightIcon } from '../../components/icons';
import { catchDebug } from '../../../shared/logger';
import { Header } from '../../components/Header';
import { TOUR_TARGETS } from '../../tour/tourTargets';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n';

interface PendingGroup {
    ownerAddress: string;
    account: VaultAccountPublicInfo;
    cancelMode: 'direct' | 'multisig';
    multisigAddress?: string;
    multisigAccount?: VaultAccountPublicInfo;
    typeLabel: string;
    announcementIds: string[];
    hasOperations: boolean;
}

interface AnnouncementLifecycleState {
    result: AnnouncementOperationResult | null;
    retainedGroups: Record<string, PendingGroup>;
}

function withoutOwner(groups: Record<string, PendingGroup>, ownerAddress: string): Record<string, PendingGroup> {
    if (!(ownerAddress in groups)) return groups;
    const { [ownerAddress]: _removed, ...remaining } = groups;
    return remaining;
}

function mergePendingGroups(liveGroups: PendingGroup[], retainedGroups: Record<string, PendingGroup>): PendingGroup[] {
    const liveOwners = new Set<string>();
    const displayed = liveGroups.map((liveGroup) => {
        liveOwners.add(liveGroup.ownerAddress);
        const retainedGroup = retainedGroups[liveGroup.ownerAddress];
        if (!retainedGroup || liveGroup.announcementIds.length > 0) return liveGroup;
        return { ...retainedGroup, ...liveGroup, announcementIds: retainedGroup.announcementIds };
    });

    for (const retainedGroup of Object.values(retainedGroups)) {
        if (!liveOwners.has(retainedGroup.ownerAddress)) displayed.push(retainedGroup);
    }

    return displayed;
}

function badgeVariant(group: PendingGroup): 'multisig' | 'pure' | 'proxy' {
    if (isMultisig(group.account)) return 'multisig';
    if (isPureProxy(group.account)) return 'pure';
    return 'proxy';
}

function buildPendingGroups(
    announcements: readonly PendingAnnouncement[],
    accounts: readonly VaultAccountPublicInfo[],
    relationships: readonly ProxyRelationship[],
): PendingGroup[] {
    const accountMap = new Map(accounts.map((a) => [a.address, a]));
    const annToOwner = new Map<string, string>();

    for (const ann of announcements) {
        const delegateAcct = findAccountByAddress(accounts, ann.delegateAddress);
        const realAcct = findAccountByAddress(accounts, ann.realAddress);
        const { withdraw } = resolveSupportedAnnouncementActions(ann, accounts);

        // One this wallet can neither withdraw nor reject is listed too: the delay is its warning.
        const owner = (withdraw?.route === 'multisig' ? delegateAcct : realAcct) ?? delegateAcct;
        if (owner) annToOwner.set(ann.id, owner.address);
    }

    const ownerToAnns = new Map<string, string[]>();
    for (const [annId, owner] of annToOwner) {
        const arr = ownerToAnns.get(owner) ?? [];
        arr.push(annId);
        ownerToAnns.set(owner, arr);
    }

    const result: PendingGroup[] = [];
    for (const [address, ids] of ownerToAnns) {
        const account = accountMap.get(address)!;

        let cancelMode: 'direct' | 'multisig' = 'direct';
        let multisigAddr: string | undefined;
        let multisigAcct: VaultAccountPublicInfo | undefined;

        if (account.signer.kind === KIND.multisig) {
            cancelMode = 'multisig';
            multisigAddr = address;
            multisigAcct = account;
        } else if (isPureProxy(account)) {
            const controllerRel = relationships.find(
                (r) => r.kind === KIND.pure_proxy && accountAddressesEqual(r.realAddress, address),
            );
            const controller = controllerRel ? findAccountByAddress(accounts, controllerRel.delegateAddress) : null;
            if (controller?.signer.kind === KIND.multisig) {
                cancelMode = 'multisig';
                multisigAddr = controller.address;
                multisigAcct = controller;
            }
        }

        let typeLabel = 'Account';
        if (isPureProxy(account)) {
            typeLabel = cancelMode === 'multisig' ? 'Multisig Pure Proxy' : 'Pure Proxy';
        } else if (isMultisig(account)) {
            typeLabel = 'Multisig';
        } else if (relationships.some((r) => r.kind === KIND.proxy && accountAddressesEqual(r.realAddress, address))) {
            typeLabel = 'Proxy';
        }

        result.push({
            ownerAddress: address,
            account,
            cancelMode,
            ...(multisigAddr ? { multisigAddress: multisigAddr } : {}),
            multisigAccount: multisigAcct,
            typeLabel,
            announcementIds: ids,
            hasOperations: account.signer.kind === KIND.multisig,
        });
    }

    const actionableMultisigs = getActionableMultisigs(accounts);

    for (const ms of actionableMultisigs) {
        const existing = result.find((g) => g.ownerAddress === ms.address);
        if (existing) {
            existing.hasOperations = true;
        } else {
            if (ms.signer.kind !== KIND.multisig) continue;
            result.push({
                ownerAddress: ms.address,
                account: ms,
                cancelMode: 'multisig',
                multisigAddress: ms.address,
                multisigAccount: ms,
                typeLabel: 'Multisig',
                announcementIds: [],
                hasOperations: true,
            });
        }
    }

    return result;
}

function navigateToDetails(group: PendingGroup): void {
    navigateToAccount(group.account);
}

export function Pending() {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const verified = pendingVerified.value;
    const currentBlock = state.currentBlock ?? null;
    // Single source of truth for multisig ops; fed by the backend-verified snapshot via updateState.
    const multisigOps = state.pendingMultisigOps ?? EMPTY_PENDING_OPS_MAP;

    // On open, trigger a chain-verified backend reconcile; the resulting PopupState (pending
    // count, verified multisig ops, finalized block) is broadcast and rendered in place.
    useEffect(() => {
        let cancelled = false;
        sendMessage('refresh_pending')
            .then((s) => {
                if (!cancelled && s) updateState(s);
            })
            .catch(catchDebug('[Pending]', 'refresh_pending failed'));
        return () => {
            cancelled = true;
        };
    }, []);

    const [announcementCounts, setAnnouncementCounts] = useState<Record<string, number>>({});
    const [announcementLifecycle, setAnnouncementLifecycle] = useState<AnnouncementLifecycleState>({
        result: null,
        retainedGroups: {},
    });
    const [executeResult, setExecuteResult] = useState<ExecuteResult | null>(null);
    // Announcement actions are retained per owner in announcementLifecycle.
    const [actionInFlight, setActionInFlight] = useState(false);

    const groups = useMemo(
        () => buildPendingGroups(state.pendingAnnouncements, state.accounts, state.proxyRelationships),
        [state.pendingAnnouncements, state.accounts, state.proxyRelationships],
    );
    const displayedGroups = useMemo(
        () => mergePendingGroups(groups, announcementLifecycle.retainedGroups),
        [groups, announcementLifecycle.retainedGroups],
    );

    const operationCounts = useMemo(() => {
        const result: Record<string, number> = {};
        for (const group of displayedGroups) {
            if (!group.hasOperations) continue;
            const account = group.account;
            if (account.signer.kind !== KIND.multisig) continue;
            result[group.ownerAddress] = countActionableOps(
                account,
                state.accounts,
                multisigOps[group.ownerAddress] ?? [],
            );
        }
        return result;
    }, [displayedGroups, multisigOps, state.accounts]);

    const groupTotals = useMemo(() => {
        const result: Record<string, number> = {};
        for (const group of displayedGroups) {
            const announcedCount =
                group.announcementIds.length > 0
                    ? Math.max(announcementCounts[group.ownerAddress] ?? 0, group.announcementIds.length)
                    : 0;
            result[group.ownerAddress] = announcedCount + (operationCounts[group.ownerAddress] ?? 0);
        }
        return result;
    }, [displayedGroups, announcementCounts, operationCounts]);

    const totalCount = Object.values(groupTotals).reduce((sum, count) => sum + count, 0);

    const hasKnownAnnouncements = displayedGroups.some((group) => group.announcementIds.length > 0);
    const showEmptyState =
        verified && !actionInFlight && (displayedGroups.length === 0 || (!hasKnownAnnouncements && totalCount === 0));

    if (announcementLifecycle.result) {
        const announcementResult = announcementLifecycle.result;
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        if (announcementResult.viaMevShield) {
            return (
                <OperationResultScreen
                    txOperation={announcementResult.operation}
                    {...buildNestedResult({
                        headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                        variant: 'mevShield',
                        txHash: announcementResult.txHash,
                        blockHash: announcementResult.blockHash,
                        innerTxHash: announcementResult.innerTxHash,
                        network,
                        primaryAction: {
                            label: i18n.t('common:operationResult.doneLabel'),
                            fullWidth: true,
                            onClick: () =>
                                setAnnouncementLifecycle((prev) =>
                                    prev.result === null ? prev : { ...prev, result: null },
                                ),
                        },
                    })}
                />
            );
        }
        return (
            <OperationResultScreen
                txOperation={announcementResult.operation}
                {...buildCallbackResult({
                    headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                    status: announcementResult.status,
                    title: announcementResult.title,
                    txHash: announcementResult.txHash,
                    blockHash: announcementResult.blockHash,
                    innerTxHash: announcementResult.innerTxHash,
                    error: announcementResult.error,
                    network,
                    doneLabel: MULTISIG_OP_COPY.done,
                    onDone: () =>
                        setAnnouncementLifecycle((prev) => (prev.result === null ? prev : { ...prev, result: null })),
                })}
            />
        );
    }

    if (executeResult) {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        const clearExecute = () => setExecuteResult(null);

        if (executeResult.status === 'error') {
            return (
                <OperationResultScreen
                    txOperation={executeResult.operation}
                    {...buildErrorResult({
                        headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                        tone: 'error',
                        title: MULTISIG_OP_COPY.operationFailed,
                        txHash: executeResult.txHash,
                        blockHash: executeResult.blockHash,
                        network,
                        error: executeResult.error,
                        primaryAction: { label: MULTISIG_OP_COPY.done, fullWidth: true, onClick: clearExecute },
                    })}
                />
            );
        }

        if (executeResult.viaPureProxy) {
            return (
                <OperationResultScreen
                    txOperation={executeResult.operation}
                    {...buildNestedResult({
                        headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                        variant: 'pureProxy',
                        txHash: executeResult.txHash,
                        blockHash: executeResult.blockHash,
                        innerError: executeResult.innerError,
                        network,
                        primaryAction: { label: MULTISIG_OP_COPY.done, fullWidth: true, onClick: clearExecute },
                    })}
                />
            );
        }

        return (
            <OperationResultScreen
                txOperation={executeResult.operation}
                {...buildSingleResult({
                    headerTitle: MULTISIG_OP_COPY.multisigOperationTitle,
                    tone: 'success',
                    title:
                        executeResult.kind === 'cancel'
                            ? MULTISIG_OP_COPY.operationCancelled
                            : executeResult.kind === 'approve'
                              ? MULTISIG_OP_COPY.operationApproved
                              : MULTISIG_OP_COPY.operationExecuted,
                    txHash: executeResult.txHash,
                    blockHash: executeResult.blockHash,
                    network,
                    primaryAction: { label: MULTISIG_OP_COPY.done, fullWidth: true, onClick: clearExecute },
                })}
            />
        );
    }

    if (!verified) {
        return (
            <div class="screen-body">
                <Header title={t('pending.title')} showBack={false} dataTourId={TOUR_TARGETS.pending.overview} />
                <div class="screen-content u-gap-2">
                    <div class="u-flex u-items-center u-justify-center u-flex-1">
                        <OrbitSpinner size={64} />
                    </div>
                </div>
            </div>
        );
    }

    if (showEmptyState) {
        return (
            <div class="screen-body">
                <Header title={t('pending.title')} showBack={false} dataTourId={TOUR_TARGETS.pending.overview} />
                <div class="screen-content u-gap-2">
                    <div class="u-flex u-flex-col u-items-center u-justify-center u-flex-1 u-gap-4">
                        <p class="u-color-3 u-text-sm u-text-center">{t('pending.noItems')}</p>
                        <Button variant="secondary" onClick={() => replace('home')}>
                            {t('pending.goToWallet')}
                        </Button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('pending.title')} showBack={false} dataTourId={TOUR_TARGETS.pending.overview} />
            <div class="screen-content u-gap-2">
                {displayedGroups.map((group) => {
                    const groupTotal = groupTotals[group.ownerAddress] ?? 0;
                    const announcementRetained = group.ownerAddress in announcementLifecycle.retainedGroups;
                    return (
                        <CollapsibleSection
                            key={group.ownerAddress}
                            title={group.account.label || truncateMiddle(group.account.address, 6, 4)}
                            count={groupTotal}
                            defaultExpanded
                            hidden={!announcementRetained && groupTotal === 0}
                            trailing={
                                <Badge variant={badgeVariant(group)}>
                                    {group.typeLabel} <ChevronRightIcon size={12} />
                                </Badge>
                            }
                            onTrailingClick={() => navigateToDetails(group)}
                        >
                            {group.hasOperations && (
                                <MultisigOperationSection
                                    multisigAddress={group.ownerAddress}
                                    operations={multisigOps[group.ownerAddress] ?? EMPTY_PENDING_OPS}
                                    loading={!verified}
                                    filterActionable
                                    onExecuteResult={setExecuteResult}
                                    onActionInFlightChange={setActionInFlight}
                                    onRefresh={() => {
                                        // Fires after an approve completes (a real mutation), so it must
                                        // bypass the passive reconcile cooldown. Scope it to this multisig
                                        // (group.ownerAddress is always a multisig here — hasOperations is
                                        // only true for KIND.multisig groups) so it refreshes just this
                                        // account's ops via reconcileMultisigPending, not a full pass.
                                        sendMessage('refresh_pending', { multisigAddress: group.ownerAddress })
                                            .then((s) => {
                                                if (s) updateState(s);
                                            })
                                            .catch(catchDebug('[Pending]', 'refresh_pending on refresh failed'));
                                    }}
                                />
                            )}
                            {group.announcementIds.length > 0 && (
                                <AnnouncementSection
                                    accountAddress={group.ownerAddress}
                                    cancelMode={group.cancelMode}
                                    multisigAddress={group.multisigAddress}
                                    multisigAccount={group.multisigAccount}
                                    allAccounts={state.accounts}
                                    proxyRelationships={state.proxyRelationships}
                                    announcementIds={group.announcementIds}
                                    initialCurrentBlock={currentBlock}
                                    onResult={(result) =>
                                        setAnnouncementLifecycle((prev) => ({
                                            result,
                                            retainedGroups: withoutOwner(prev.retainedGroups, group.ownerAddress),
                                        }))
                                    }
                                    onActionInFlightChange={(active) =>
                                        setAnnouncementLifecycle((prev) => {
                                            if (active) {
                                                if (prev.retainedGroups[group.ownerAddress] === group) return prev;
                                                return {
                                                    ...prev,
                                                    retainedGroups: {
                                                        ...prev.retainedGroups,
                                                        [group.ownerAddress]: group,
                                                    },
                                                };
                                            }
                                            const retainedGroups = withoutOwner(
                                                prev.retainedGroups,
                                                group.ownerAddress,
                                            );
                                            return retainedGroups === prev.retainedGroups
                                                ? prev
                                                : { ...prev, retainedGroups };
                                        })
                                    }
                                    onCountChange={(count) =>
                                        setAnnouncementCounts((prev) =>
                                            prev[group.ownerAddress] === count
                                                ? prev
                                                : { ...prev, [group.ownerAddress]: count },
                                        )
                                    }
                                />
                            )}
                        </CollapsibleSection>
                    );
                })}
            </div>
        </div>
    );
}
