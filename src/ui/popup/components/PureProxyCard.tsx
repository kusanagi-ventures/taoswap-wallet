import { EcosystemIcon } from '../../components/EcosystemIcon';
/**
 * Reusable popup/approval UI: PureProxyCard.
 */
import { useEffect, useState } from 'preact/hooks';
import { RenameInput } from '../../components/RenameInput';
import { Badge, Identicon } from '../../components/ui';
import { ContextMenu } from '../../components/ContextMenu';
import { AlertSheet } from '../../components/AlertSheet';
import { sendMessage } from '../../lib/api';
import {
    walletState,
    sendTaoPrefilledRecipient,
    killPureProxyTarget,
    withdrawPureProxyTarget,
    newOperationPureProxy,
} from '../../lib/store';
import { push } from '../../lib/navigate';
import { navigateToAccount } from '../../lib/account-navigation';
import { ErrorSheet } from '../../components/ErrorSheet';
import { truncateMiddle } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { raoToTaoString } from '../../../shared/utils';
import { getPureProxyMeta, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../shared/types';
import { WALLET_MANAGED_PURE_PROXY_TYPE } from '../../../domain/proxy';
import {
    PencilIcon,
    ClipboardIcon,
    TrashIcon,
    SendFundsIcon,
    ReceiveFundsIcon,
    NewOperationIcon,
    FileExportIcon,
} from '../../components/icons';
import { formatProxyBadge } from '../../../domain/proxy';
import { debug, errDetail } from '../../../shared/logger';
import { PureProxyMetaExport } from './PureProxyMetaExport';
import { i18n } from '../../../i18n';

type VerifyState = 'idle' | 'verified' | 'not_owned' | 'network_error';

interface PureProxyCardProps {
    pureAccount: VaultAccountPublicInfo;
    relationship: ProxyRelationship;
    multisigAddress: string;
    balanceRao?: string | null;
    hasPendingOps?: boolean;
    announcementCount?: number;
    signatories?: VaultAccountPublicInfo[];
    onTransferOwnership?: () => void;
}

export function PureProxyCard(props: PureProxyCardProps) {
    const { pureAccount, relationship, multisigAddress } = props;
    const [verifyState, setVerifyState] = useState<VerifyState>('idle');
    const [menuOpen, setMenuOpen] = useState(false);
    const [removeConfirm, setRemoveConfirm] = useState(false);
    const [editingLabel, setEditingLabel] = useState(false);
    const [editValue, setEditValue] = useState('');
    const [error, setError] = useState('');
    const [showMetaExport, setShowMetaExport] = useState(false);

    useEffect(() => {
        const rateLimitMs = 60_000;
        if (relationship.verifiedAt != null && Date.now() - relationship.verifiedAt < rateLimitMs) {
            setVerifyState(relationship.verified ? 'verified' : 'not_owned');
            return;
        }
        let cancelled = false;
        void sendMessage('verify_multisig_pure_proxy', {
            multisigAddress,
            pureProxyAddress: pureAccount.address,
        })
            .then((result) => {
                if (cancelled) return;
                setVerifyState(result.isOwnedByMultisig ? 'verified' : 'not_owned');
                if (!result.isOwnedByMultisig) {
                    const syncRetryDelayMs = 3_000;
                    const syncOnce = () =>
                        sendMessage('sync_pure_proxy_delegates', { pureAddresses: [pureAccount.address] }).then((s) => {
                            walletState.value = s;
                        });
                    void syncOnce().catch((err) => {
                        debug('[PureProxyCard]', 'sync_pure_proxy_delegates failed, retrying', errDetail(err));
                        setTimeout(() => {
                            void syncOnce().catch((retryErr) => {
                                debug('[PureProxyCard]', 'sync_pure_proxy_delegates retry failed', errDetail(retryErr));
                            });
                        }, syncRetryDelayMs);
                    });
                }
            })
            .catch((err) => {
                debug('[PureProxyCard]', 'verify_multisig_pure_proxy failed', errDetail(err));
                if (cancelled) return;
                setVerifyState('network_error');
            });
        return () => {
            cancelled = true;
        };
    }, [multisigAddress, pureAccount.address]);

    const saveRename = async () => {
        setEditingLabel(false);
        const trimmed = editValue.trim();
        if (!trimmed || trimmed === pureAccount.label) return;
        try {
            const newState = await sendMessage('rename_account', {
                address: pureAccount.address,
                newLabel: trimmed,
            });
            walletState.value = newState;
        } catch (err) {
            debug('[PureProxyCard]', 'rename account failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleRemove = async () => {
        setRemoveConfirm(false);
        try {
            const nextState = await sendMessage('remove_pure_proxy_record', {
                multisigAddress,
                pureProxyAddress: pureAccount.address,
            });
            walletState.value = nextState;
        } catch (err) {
            debug('[PureProxyCard]', 'remove Pure Proxy record failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const proxyDisplayName = pureAccount.label || truncateMiddle(pureAccount.address, 8, 6);
    const meta = getPureProxyMeta(pureAccount, walletState.value?.pureProxyMetas ?? []);
    const hasMeta = Boolean(meta);

    const holdsTao = BigInt(props.balanceRao ?? 0) > 0n;

    const buildRemoveDescription = (): string => {
        const parts: string[] = [];
        if (verifyState === 'verified') {
            parts.push(`This proxy is verified on-chain and controlled by this multisig.`);
        } else if (verifyState === 'not_owned') {
            parts.push(`This proxy is not owned by this multisig on-chain.`);
        }
        if (holdsTao) {
            parts.push(
                i18n.t('accounts:pureProxy.details.destroyHasFundsDescription', {
                    holdings: `${raoToTaoString(BigInt(props.balanceRao!))} TAO`,
                }),
            );
        }
        if (props.hasPendingOps) {
            parts.push(`This proxy has active pending operations. Remove is unavailable until they are resolved.`);
        }
        if (hasMeta && relationship.proxyType !== WALLET_MANAGED_PURE_PROXY_TYPE) {
            parts.push(
                `This proxy uses "${relationship.proxyType}" type and cannot be removed from chain. Only "Any" type proxies support on-chain removal.`,
            );
        }
        if (parts.length === 0) {
            parts.push(`What would you like to do with Pure Proxy "${proxyDisplayName}"?`);
        }
        return parts.join(' ');
    };

    return (
        <div class="u-flex-1 u-min-w-0">
            <div class="u-flex u-items-center u-justify-between">
                <button
                    type="button"
                    class="account-link"
                    onClick={(e) => {
                        e.stopPropagation();
                        navigateToAccount(pureAccount);
                    }}
                >
                    <Identicon address={pureAccount.address} size={36} />
                    <div class="u-flex-1 u-min-w-0">
                        {editingLabel ? (
                            <RenameInput
                                value={editValue}
                                onInput={setEditValue}
                                onSave={saveRename}
                                onCancel={() => setEditingLabel(false)}
                            />
                        ) : (
                            <div class="account-label u-role-address truncate">{proxyDisplayName}</div>
                        )}
                        <TruncatedAddress address={pureAccount.address} class="account-address" />
                    </div>
                </button>
                <div class="u-flex u-items-center u-gap-2 u-flex-shrink-0">
                    <Badge
                        variant={
                            verifyState === 'verified'
                                ? 'success'
                                : verifyState === 'not_owned'
                                  ? 'danger'
                                  : verifyState === 'network_error'
                                    ? 'warning'
                                    : 'default'
                        }
                    >
                        {verifyState === 'verified'
                            ? i18n.t('accounts:proxy.import.verifiedLabel')
                            : verifyState === 'not_owned'
                              ? i18n.t('accounts:proxy.status.notOwned')
                              : verifyState === 'network_error'
                                ? i18n.t('accounts:proxy.status.stale')
                                : ''}
                    </Badge>
                    <Badge variant="proxy">{formatProxyBadge(relationship.proxyType, relationship.delay)}</Badge>
                    <ContextMenu
                        items={[
                            {
                                label: i18n.t('accounts:menu.newOperation'),
                                icon: <NewOperationIcon />,
                                onClick: () => {
                                    newOperationPureProxy.value = pureAccount.address;
                                    push('multisig-initiate');
                                },
                            },
                            {
                                label: i18n.t('accounts:menu.addFunds'),
                                icon: <SendFundsIcon />,
                                onClick: () => {
                                    sendTaoPrefilledRecipient.value = pureAccount.address;
                                    push('send');
                                },
                            },
                            {
                                label: i18n.t('accounts:menu.withdrawFunds'),
                                icon: <ReceiveFundsIcon />,
                                onClick: () => {
                                    withdrawPureProxyTarget.value = pureAccount.address;
                                    push('multisig-initiate');
                                },
                                disabled: verifyState !== 'verified',
                            },
                            {
                                label: i18n.t('accounts:menu.rename'),
                                icon: <PencilIcon />,
                                onClick: () => {
                                    setEditValue(pureAccount.label || '');
                                    setEditingLabel(true);
                                },
                            },
                            {
                                label: i18n.t('accounts:menu.copyAddress'),
                                icon: <ClipboardIcon />,
                                onClick: () => {
                                    void navigator.clipboard.writeText(pureAccount.address);
                                },
                            },
                            {
                                label: i18n.t('accounts:menu.exportMetadata'),
                                icon: <FileExportIcon />,
                                onClick: () => setShowMetaExport(true),
                                disabled: !hasMeta,
                            },
                            {
                                label: i18n.t('accounts:menu.transferOwnership'),
                                icon: (
                                    <EcosystemIcon
                                        name="transfer-ownership"
                                        size={14}
                                        color="currentColor"
                                        strokeWidth={2}
                                    />
                                ),
                                onClick: () => props.onTransferOwnership?.(),
                                hidden:
                                    !props.onTransferOwnership ||
                                    !props.signatories?.length ||
                                    !!props.hasPendingOps ||
                                    (props.announcementCount ?? 0) > 0,
                            },
                            {
                                label: i18n.t('accounts:menu.remove'),
                                icon: <TrashIcon />,
                                onClick: () => setRemoveConfirm(true),
                                danger: true,
                            },
                        ]}
                        isOpen={menuOpen}
                        onToggle={() => setMenuOpen((v) => !v)}
                    />
                </div>
            </div>

            <AlertSheet
                open={removeConfirm}
                onClose={() => setRemoveConfirm(false)}
                tone="warning"
                title={i18n.t('accounts:pureProxy.optionsTitle')}
                description={buildRemoveDescription()}
                actions={[
                    ...(hasMeta &&
                    verifyState !== 'not_owned' &&
                    !props.hasPendingOps &&
                    !holdsTao &&
                    relationship.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE
                        ? [
                              {
                                  label: 'Remove from chain',
                                  variant: 'ghost-danger' as const,
                                  onClick: () => {
                                      setRemoveConfirm(false);
                                      killPureProxyTarget.value = pureAccount;
                                      push('multisig-initiate');
                                  },
                              },
                          ]
                        : []),
                    ...(!props.hasPendingOps
                        ? [
                              {
                                  label: 'Remove from wallet',
                                  variant: 'secondary' as const,
                                  onClick: () => void handleRemove(),
                              },
                          ]
                        : []),
                    {
                        label: 'Cancel',
                        variant: 'secondary',
                        onClick: () => setRemoveConfirm(false),
                    },
                ]}
            />
            <ErrorSheet error={error} onClose={() => setError('')} />
            {meta && (
                <PureProxyMetaExport
                    open={showMetaExport}
                    onClose={() => setShowMetaExport(false)}
                    address={pureAccount.address}
                    meta={meta}
                    onError={setError}
                />
            )}
        </div>
    );
}
