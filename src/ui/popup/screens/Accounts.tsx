import { MessageAuthoritySheet } from '../../components/MessageAuthoritySheet';
/**
 * Popup screen: Accounts.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { RenameInput } from '../../components/RenameInput';
import {
    walletState,
    selectAccount,
    activeAccount,
    selectedProxyDetailId,
    pureProxySetupMultisigAddress,
    sendTaoPrefilledRecipient,
    sendTaoPrefilledSender,
    destroyPureProxyOnOpen,
} from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { push, switchTab } from '../../lib/navigate';
import { Button, CopyButton, Input, AccountListItem } from '../../components/ui';
import { ContextMenu } from '../../components/ContextMenu';
import { FilterChips } from '../../components/FilterChips';
import { accountFilter, accountSearch, toggleFilter, clearFilters } from '../../lib/account-filters';
import { truncateMiddle } from '../../lib/format';
import {
    isLedger,
    isQrSigner,
    isMultisig,
    isWatchOnly,
    isPureProxy,
    getPureProxyMeta,
    KIND,
} from '../../../shared/types';
import type { LendingPosition, PureProxyMeta, VaultAccountPublicInfo } from '../../../shared/types';
import { getCryptoType } from '../../../shared/types';
import { isHexSoftwareSecretInput } from '../../../shared/utils';
import { getLinkedPureProxies, getLinkedRegularProxies, getProxyDelegatesForReal } from '../../../domain/proxy';
import { AlertSheet } from '../../components/AlertSheet';
import { AuthRevealSheet } from '../../components/AuthRevealSheet';
import { AccountTransferSheet } from '../../components/AccountTransferSheet';
import type { AuthResult } from '../../components/AuthConfirm';
import { MnemonicGrid } from '../../components/MnemonicGrid';
import { buildMultisigDeleteDescription } from '../../lib/multisig-delete';
import { buildAccountContextMenuItems } from '../../lib/account-context-menu';
import { prependAddProxyTypeMenuItems } from '../../lib/add-proxy-type-menu';
import { buildMultisigOverviewContextMenuItems } from '../../lib/multisig-overview-context-menu';
import { buildPureProxyContextMenuItems, buildDestroyPureProxyItem } from '../../lib/pure-proxy-context-menu';
import { PureProxyMetaExport } from '../components/PureProxyMetaExport';
import { SearchIcon } from '../../components/icons';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { mayHoldLending } from '../../../shared/lending';
import { openTaoswapPortfolio } from '../../lib/external-links';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { Header } from '../../components/Header';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n';
import { useSecretCopyWarningSession } from '../../lib/useSecretCopyWarningSession';
import { SecretClipboardWarningContent } from '../../components/SecretClipboardWarning';
import { focusFirstElement } from '../../lib/focusTrap';

export function Accounts() {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
    const [multisigDeleteAlert, setMultisigDeleteAlert] = useState<{
        address: string;
        pureProxyCount: number;
        proxyCount: number;
        unstakedTao: number | null;
        stakedTao: number | null;
        lending?: LendingPosition[] | null;
        loading: boolean;
    } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [exportAddress, setExportAddress] = useState<string | null>(null);
    const [messageAddress, setMessageAddress] = useState<string | null>(null);
    const [transferAddress, setTransferAddress] = useState<string | null>(null);
    const [exportMnemonic, setExportMnemonic] = useState<string[] | null>(null);
    const [exportSecretRevision, setExportSecretRevision] = useState(0);
    const [acknowledgedExportRevision, setAcknowledgedExportRevision] = useState<number | null>(null);
    const isRecoveryExport = exportMnemonic?.length === 1 && exportMnemonic[0].startsWith('{');
    const isHexExport = exportMnemonic?.length === 1 && isHexSoftwareSecretInput(exportMnemonic[0]);
    const [editingName, setEditingName] = useState<string | null>(null);
    const [editValue, setEditValue] = useState('');
    const [openMenuAddress, setOpenMenuAddress] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [pureProxyWarning, setPureProxyWarning] = useState<{
        address: string;
        items: Array<{ address: string; label: string }>;
    } | null>(null);
    const [metaExportTarget, setMetaExportTarget] = useState<{ meta: PureProxyMeta; address: string } | null>(null);
    const [removeFromWalletTarget, setRemoveFromWalletTarget] = useState<VaultAccountPublicInfo | null>(null);
    const activeRowRef = useRef<HTMLDivElement>(null);
    const confirmBarRef = useRef<HTMLDivElement>(null);
    const exportActionsRef = useRef<HTMLDivElement>(null);
    const exportCopyWarning = useSecretCopyWarningSession({
        revision: exportSecretRevision,
        acknowledgedRevision: acknowledgedExportRevision,
        onAcknowledgedRevisionChange: setAcknowledgedExportRevision,
    });

    useEffect(() => {
        if (activeRowRef.current?.scrollIntoView) {
            requestAnimationFrame(() => activeRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
        }
    }, []);

    useEffect(() => {
        if (confirmDelete && confirmBarRef.current) {
            requestAnimationFrame(() =>
                confirmBarRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
            );
        }
    }, [confirmDelete]);

    const closeExport = () => {
        exportCopyWarning.invalidatePendingCopies();
        setAcknowledgedExportRevision(null);
        setExportAddress(null);
        setExportMnemonic(null);
    };

    const openExport = (address: string) => {
        exportCopyWarning.invalidatePendingCopies();
        setAcknowledgedExportRevision(null);
        setExportMnemonic(null);
        setExportSecretRevision((revision) => revision + 1);
        setExportAddress(address);
    };

    const acknowledgeExportCopyWarning = () => {
        exportCopyWarning.acknowledge();
        requestAnimationFrame(() => focusFirstElement(exportActionsRef.current));
    };

    const handleExport = async (auth: AuthResult) => {
        if (!exportAddress) return;
        const result = await sendMessage('export_mnemonic', {
            address: exportAddress,
            password: auth.password,
            passkeyPrfOutput: auth.passkeyPrfOutput,
        });
        setExportMnemonic(
            result.recovery
                ? [JSON.stringify({ cryptoType: result.cryptoType, recovery: result.recovery }, null, 2)]
                : result.mnemonic.split(' '),
        );
    };

    const handleDelete = async (address: string, forceIgnorePureProxy?: boolean) => {
        const isLast = state.accounts.length === 1;
        setDeleting(true);
        try {
            const newState = await sendMessage('remove_account', { address, forceIgnorePureProxy });
            walletState.value = newState;
            setConfirmDelete(null);
            if (isLast) {
                push('add-account');
            }
        } catch (err) {
            debug('[Accounts]', 'remove account failed', errDetail(err));
            const msg = (err as Error).message;
            const match = msg.match(/controls Pure Proxy account\(s\):\s*(.+?)\./);
            if (match) {
                const addresses = match[1].split(',').map((s) => s.trim());
                const items = addresses.map((addr) => {
                    const acct = state.accounts.find((a) => a.address === addr);
                    return { address: addr, label: acct?.label || '' };
                });
                setPureProxyWarning({ address, items });
                setConfirmDelete(null);
            } else {
                setError(msg);
            }
        } finally {
            setDeleting(false);
        }
    };

    const saveRename = async () => {
        const addr = editingName;
        if (!addr) return;
        setEditingName(null);
        const trimmed = editValue.trim();
        if (!trimmed) return;
        try {
            const newState = await sendMessage('rename_account', { address: addr, newLabel: trimmed });
            walletState.value = newState;
        } catch (err) {
            debug('[Accounts]', 'rename account failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleTogglePin = async (address: string, currentlyPinned?: boolean) => {
        try {
            const newState = await sendMessage('toggle_pin_account', { address, pinned: currentlyPinned === false });
            walletState.value = newState;
        } catch (err) {
            debug('[Accounts]', 'toggle pin failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const sortedAccounts = [...state.accounts].sort((a, b) => a.label.localeCompare(b.label));

    const searchTerm = accountSearch.value.toLowerCase();
    const searchFiltered = sortedAccounts.filter((acc) => {
        if (!searchTerm) return true;
        return acc.label.toLowerCase().includes(searchTerm) || acc.address.toLowerCase().includes(searchTerm);
    });

    const chipDefs = [
        { key: 'pure', label: 'Pure', count: searchFiltered.filter((a) => isPureProxy(a)).length },
        {
            key: 'proxy',
            label: 'Proxy',
            count: searchFiltered.filter(
                (a) =>
                    state.proxyRelationships.some((r) => r.realAddress === a.address && r.kind === KIND.proxy) &&
                    !isPureProxy(a),
            ).length,
        },
        { key: 'multisig', label: 'Multisig', count: searchFiltered.filter((a) => isMultisig(a)).length },
        { key: 'ledger', label: 'Ledger', count: searchFiltered.filter((a) => isLedger(a)).length },
        { key: 'vault', label: 'Vault', count: searchFiltered.filter((a) => isQrSigner(a)).length },
        { key: 'watch', label: 'Watch', count: searchFiltered.filter((a) => isWatchOnly(a)).length },
    ].filter((c) => c.count > 0);

    const validKeys = new Set(chipDefs.map((c) => c.key));
    const currentFilter = accountFilter.value;
    if ([...currentFilter].some((k) => !validKeys.has(k))) {
        accountFilter.value = new Set([...currentFilter].filter((k) => validKeys.has(k)));
    }

    const finalFiltered = searchFiltered.filter((acc) => {
        const f = accountFilter.value;
        if (f.size === 0) return true;
        if (f.has('pure') && isPureProxy(acc)) return true;
        if (
            f.has('proxy') &&
            state.proxyRelationships.some((r) => r.realAddress === acc.address && r.kind === KIND.proxy) &&
            !isPureProxy(acc)
        )
            return true;
        if (f.has('multisig') && isMultisig(acc)) return true;
        if (f.has('ledger') && isLedger(acc)) return true;
        if (f.has('vault') && isQrSigner(acc)) return true;
        if (f.has('watch') && isWatchOnly(acc)) return true;
        return false;
    });

    return (
        <div class="screen-body accounts-screen">
            <Header title={t('title')} />
            <Input
                placeholder={t('searchPlaceholder')}
                value={accountSearch.value}
                onInput={(e) => {
                    accountSearch.value = (e.target as HTMLInputElement).value;
                }}
                startIcon={<SearchIcon size={16} color="var(--text-3)" />}
                inputClass="u-text-sm u-w-full"
            />
            <FilterChips
                chips={chipDefs}
                active={accountFilter.value}
                allLabel={t('filter.all')}
                onToggle={(key) => {
                    if (key === 'all') {
                        accountFilter.value = new Set();
                    } else {
                        toggleFilter(key);
                    }
                }}
            />
            <div class="screen-content">
                {finalFiltered.length === 0 && (
                    <div class="empty-state">
                        <span>{t('noAccountsMatch')}</span>
                        <Button variant="ghost" size="sm" onClick={clearFilters}>
                            {t('clearAllFilters')}
                        </Button>
                    </div>
                )}
                {finalFiltered.map((acc) => {
                    const isActive = activeAccount.value?.address === acc.address;
                    const isEditing = editingName === acc.address;
                    const linkedMultisigs = state.accounts.filter(
                        (account) =>
                            isMultisig(account) &&
                            (account.signer.kind === KIND.multisig ? account.signer.signatories : []).includes(
                                acc.address,
                            ),
                    ).length;
                    const proxyRelCount = state.proxyRelationships.filter(
                        (r) =>
                            r.kind === KIND.proxy &&
                            (r.realAddress === acc.address || r.delegateAddress === acc.address),
                    ).length;
                    const pureProxyCount = state.proxyRelationships.filter(
                        (r) => r.kind === KIND.pure_proxy && r.delegateAddress === acc.address,
                    ).length;
                    return (
                        <div key={acc.address} ref={isActive ? activeRowRef : undefined}>
                            <AccountListItem
                                account={acc}
                                selected={isActive}
                                editing={isEditing}
                                unpinned={acc.pinned === false}
                                badgeClickable={true}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                badgeHandlers={{
                                    onMultisigClick: () => {
                                        selectAccount(acc.address);
                                        push('multisig-details');
                                    },
                                    onPureClick: () => {
                                        selectedProxyDetailId.value = acc.address;
                                        selectAccount(acc.address);
                                        push('pure-proxy-details');
                                    },
                                    onProxyClick: () => {
                                        selectedProxyDetailId.value = acc.address;
                                        selectAccount(acc.address);
                                        push('proxy-details');
                                    },
                                    onDevClick: () => {
                                        push('dev-accounts');
                                    },
                                    onLedgerClick: () => {
                                        selectAccount(acc.address);
                                        push('ledger-details');
                                    },
                                    onVaultClick: () => {
                                        selectAccount(acc.address);
                                        push('vault-details');
                                    },
                                }}
                                nameContent={
                                    isEditing ? (
                                        <RenameInput
                                            value={editValue}
                                            onInput={setEditValue}
                                            onSave={saveRename}
                                            onCancel={() => setEditingName(null)}
                                        />
                                    ) : undefined
                                }
                                onClick={async () => {
                                    if (isEditing) return;
                                    if (acc.pinned === false) {
                                        try {
                                            const newState = await sendMessage('toggle_pin_account', {
                                                address: acc.address,
                                                pinned: true,
                                            });
                                            walletState.value = newState;
                                        } catch (err) {
                                            debug('[Accounts]', 'unpin to select account failed', errDetail(err));
                                            setError((err as Error).message);
                                            return;
                                        }
                                    }
                                    selectAccount(acc.address);
                                    switchTab('home');
                                }}
                                trailing={
                                    <ContextMenu
                                        items={
                                            isMultisig(acc)
                                                ? buildMultisigOverviewContextMenuItems(acc, {
                                                      onNewOperation: () => {
                                                          selectAccount(acc.address);
                                                          push('multisig-initiate');
                                                      },
                                                      onProxySetup: () => {
                                                          pureProxySetupMultisigAddress.value = acc.address;
                                                          selectAccount(acc.address);
                                                          push('multisig-proxy-setup');
                                                      },
                                                      onAddFunds: () => {
                                                          sendTaoPrefilledRecipient.value = acc.address;
                                                          selectAccount(acc.address);
                                                          push('send');
                                                      },
                                                      onRename: () => {
                                                          setEditingName(acc.address);
                                                          setEditValue(acc.label);
                                                      },
                                                      onCopyAddress: () => {
                                                          void navigator.clipboard
                                                              .writeText(acc.address)
                                                              .catch(
                                                                  catchDebug(
                                                                      '[Accounts]',
                                                                      'copy address to clipboard failed',
                                                                      () => setError(t('failedToCopy')),
                                                                  ),
                                                              );
                                                      },
                                                      onViewOnExplorer: isFinney
                                                          ? () => openTaoswapPortfolio(acc.address)
                                                          : undefined,
                                                      onImportSetup: () => {
                                                          selectAccount(acc.address);
                                                          push('multisig-import-setup');
                                                      },
                                                      onShareSetup: () => {
                                                          selectAccount(acc.address);
                                                          push('multisig-export-setup');
                                                      },
                                                      onRemoveFromWallet: async () => {
                                                          const linkedPure = getLinkedPureProxies(
                                                              acc.address,
                                                              state.accounts,
                                                              state.proxyRelationships,
                                                          ).length;
                                                          const linkedProxy = getLinkedRegularProxies(
                                                              acc.address,
                                                              state.accounts,
                                                              state.proxyRelationships,
                                                          ).length;
                                                          const delegateCount = getProxyDelegatesForReal(
                                                              acc.address,
                                                              state.accounts,
                                                              state.proxyRelationships,
                                                          ).length;
                                                          setMultisigDeleteAlert({
                                                              address: acc.address,
                                                              pureProxyCount: linkedPure,
                                                              proxyCount: linkedProxy + delegateCount,
                                                              unstakedTao: null,
                                                              stakedTao: null,
                                                              loading: true,
                                                          });
                                                          try {
                                                              const p = await sendMessage('get_portfolio', {
                                                                  address: acc.address,
                                                              });
                                                              setMultisigDeleteAlert((prev) =>
                                                                  prev
                                                                      ? {
                                                                            ...prev,
                                                                            unstakedTao: p.unstakedTao ?? 0,
                                                                            stakedTao: p.stakedTao ?? 0,
                                                                            lending: p.lending,
                                                                            loading: false,
                                                                        }
                                                                      : prev,
                                                              );
                                                          } catch (err) {
                                                              debug(
                                                                  '[Accounts]',
                                                                  'multisig remove portfolio check failed',
                                                                  errDetail(err),
                                                              );
                                                              setMultisigDeleteAlert((prev) =>
                                                                  prev ? { ...prev, loading: false } : prev,
                                                              );
                                                          }
                                                      },
                                                      onTogglePin: () => void handleTogglePin(acc.address, acc.pinned),
                                                      onTransferToMobile: () => setTransferAddress(acc.address),
                                                  })
                                                : isPureProxy(acc)
                                                  ? [
                                                        ...buildPureProxyContextMenuItems(
                                                            acc,
                                                            {
                                                                onAddType: () => {
                                                                    selectedProxyDetailId.value = acc.address;
                                                                    push('pure-proxy-add-type');
                                                                },
                                                                onAddFunds: () => {
                                                                    sendTaoPrefilledRecipient.value = acc.address;
                                                                    push('send');
                                                                },
                                                                onWithdraw: () => {
                                                                    sendTaoPrefilledSender.value = acc.address;
                                                                    push('send');
                                                                },
                                                                onRename: () => {
                                                                    setEditingName(acc.address);
                                                                    setEditValue(acc.label);
                                                                },
                                                                onCopyAddress: () => {
                                                                    void navigator.clipboard
                                                                        .writeText(acc.address)
                                                                        .catch(
                                                                            catchDebug(
                                                                                '[Accounts]',
                                                                                'copy address to clipboard failed',
                                                                                () => setError(t('failedToCopy')),
                                                                            ),
                                                                        );
                                                                },
                                                                onViewOnExplorer: isFinney
                                                                    ? () => openTaoswapPortfolio(acc.address)
                                                                    : undefined,
                                                                onExportMetadata: () => {
                                                                    const m = getPureProxyMeta(
                                                                        acc,
                                                                        state?.pureProxyMetas ?? [],
                                                                    );
                                                                    if (m)
                                                                        setMetaExportTarget({
                                                                            meta: m,
                                                                            address: acc.address,
                                                                        });
                                                                },
                                                                onTogglePin: () =>
                                                                    void handleTogglePin(acc.address, acc.pinned),
                                                                onRemoveFromWallet: () =>
                                                                    setRemoveFromWalletTarget(acc),
                                                                onTransferToMobile: () =>
                                                                    setTransferAddress(acc.address),
                                                            },
                                                            {
                                                                exportMetadataDisabled: !getPureProxyMeta(
                                                                    acc,
                                                                    state?.pureProxyMetas ?? [],
                                                                ),
                                                            },
                                                        ),
                                                        buildDestroyPureProxyItem(() => {
                                                            destroyPureProxyOnOpen.value = true;
                                                            selectedProxyDetailId.value = acc.address;
                                                            push('pure-proxy-details');
                                                        }),
                                                    ]
                                                  : state.proxyRelationships.some(
                                                          (r) => r.realAddress === acc.address && r.kind === KIND.proxy,
                                                      )
                                                    ? [
                                                          ...prependAddProxyTypeMenuItems(
                                                              acc.address,
                                                              state.proxyRelationships,
                                                          ),
                                                          ...buildAccountContextMenuItems(acc, {
                                                              onCopyAddress: (addr) => {
                                                                  void navigator.clipboard
                                                                      .writeText(addr)
                                                                      .catch(
                                                                          catchDebug(
                                                                              '[Accounts]',
                                                                              'copy address to clipboard failed',
                                                                              () => setError(t('failedToCopy')),
                                                                          ),
                                                                      );
                                                              },
                                                              onViewOnExplorer: isFinney
                                                                  ? (addr) => openTaoswapPortfolio(addr)
                                                                  : undefined,
                                                              onRename: (a) => {
                                                                  setEditingName(a.address);
                                                                  setEditValue(a.label);
                                                              },
                                                              onExportSeed: openExport,
                                                              onTransferToMobile: setTransferAddress,
                                                              onMessageAuthority: setMessageAddress,
                                                              onTogglePin: (a) =>
                                                                  void handleTogglePin(a.address, a.pinned),
                                                              onRemove: async (a) => {
                                                                  setConfirmDelete(a.address);
                                                              },
                                                          }),
                                                      ]
                                                    : buildAccountContextMenuItems(acc, {
                                                          onCopyAddress: (addr) => {
                                                              void navigator.clipboard
                                                                  .writeText(addr)
                                                                  .catch(
                                                                      catchDebug(
                                                                          '[Accounts]',
                                                                          'copy address to clipboard failed',
                                                                          () => setError(t('failedToCopy')),
                                                                      ),
                                                                  );
                                                          },
                                                          onViewOnExplorer: isFinney
                                                              ? (addr) => openTaoswapPortfolio(addr)
                                                              : undefined,
                                                          onRename: (a) => {
                                                              setEditingName(a.address);
                                                              setEditValue(a.label);
                                                          },
                                                          onExportSeed: openExport,
                                                          onTransferToMobile: setTransferAddress,
                                                          onMessageAuthority: setMessageAddress,
                                                          onTogglePin: (a) => void handleTogglePin(a.address, a.pinned),
                                                          onRemove: async (a) => {
                                                              setConfirmDelete(a.address);
                                                          },
                                                      })
                                        }
                                        isOpen={openMenuAddress === acc.address}
                                        onToggle={() =>
                                            setOpenMenuAddress((prev) => (prev === acc.address ? null : acc.address))
                                        }
                                    />
                                }
                            />

                            {confirmDelete === acc.address && (
                                <div ref={confirmBarRef} class="confirm-bar confirm-bar--danger">
                                    <span class="u-flex-1 u-min-w-0 u-color-danger">
                                        {state.accounts.length === 1
                                            ? t('removeLastAccountWarning')
                                            : linkedMultisigs > 0 && proxyRelCount > 0
                                              ? t('removeSignatoryAndProxy', {
                                                    multisigCount: linkedMultisigs,
                                                    proxyCount: proxyRelCount,
                                                })
                                              : linkedMultisigs > 0
                                                ? t('removeSignatory', { multisigCount: linkedMultisigs })
                                                : proxyRelCount > 0
                                                  ? t('removeProxyRelation', { proxyCount: proxyRelCount })
                                                  : pureProxyCount > 0
                                                    ? t('removePureProxyController', { pureProxyCount })
                                                    : t('removeConfirm')}
                                    </span>
                                    <button
                                        onClick={() => handleDelete(acc.address)}
                                        disabled={deleting}
                                        class="confirm-bar__action confirm-bar__action--danger"
                                    >
                                        {deleting ? t('deleting') : t('deleteButton')}
                                    </button>
                                    <button
                                        onClick={() => setConfirmDelete(null)}
                                        class="confirm-bar__action confirm-bar__action--cancel"
                                    >
                                        {t('cancel')}
                                    </button>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            <div class="screen-footer">
                <Button variant="primary" fullWidth onClick={() => push('add-account')}>
                    {t('addAccount')}
                </Button>
            </div>

            <MessageAuthoritySheet address={messageAddress} onClose={() => setMessageAddress(null)} />
            <AccountTransferSheet address={transferAddress} onClose={() => setTransferAddress(null)} />

            <AuthRevealSheet
                open={exportAddress !== null}
                onClose={closeExport}
                title={t('exportSeed')}
                revealedTitle={
                    exportCopyWarning.warningOpen
                        ? i18n.t('common:secretClipboardWarning.title')
                        : isRecoveryExport
                          ? t('recovery.exportTitle')
                          : isHexExport
                            ? t('exportHexSeedTitle')
                            : t('exportSeed')
                }
                prompt={t('exportSeedPrompt')}
                onVerify={handleExport}
                revealed={exportMnemonic !== null}
                warning={
                    exportCopyWarning.warningOpen
                        ? undefined
                        : isHexExport
                          ? t('exportSeedWarningHex')
                          : t('exportSeedWarningMnemonic')
                }
                dismissible={!exportCopyWarning.warningOpen}
            >
                {exportCopyWarning.warningOpen ? (
                    <SecretClipboardWarningContent
                        secretKind={isHexExport ? 'hexSeed' : 'recoveryPhrase'}
                        onAcknowledge={acknowledgeExportCopyWarning}
                    />
                ) : (
                    exportMnemonic && (
                        <>
                            {isHexExport || isRecoveryExport ? (
                                <div
                                    class="u-role-address u-text-xs u-break-all u-bg-3 u-p-3 u-r-md"
                                    style={{ userSelect: 'all' }}
                                >
                                    {exportMnemonic[0]}
                                </div>
                            ) : (
                                <MnemonicGrid words={exportMnemonic} />
                            )}
                            {exportAddress &&
                                (() => {
                                    const acct = state.accounts.find((a) => a.address === exportAddress);
                                    if (!acct) return null;
                                    const ct = getCryptoType(acct);
                                    return (
                                        <div class="u-text-xs u-color-3 u-role-address">
                                            {t('keyType', { type: ct })}
                                        </div>
                                    );
                                })()}
                            <div ref={exportActionsRef} class="u-flex u-items-center u-gap-3">
                                <CopyButton
                                    prominent
                                    text={
                                        isHexExport || isRecoveryExport ? exportMnemonic[0] : exportMnemonic.join(' ')
                                    }
                                    label={t('common:copy')}
                                    copiedLabel={i18n.t('common:copied')}
                                    onCopyError={() => {
                                        debug('[Accounts]', 'export seed copy failed', 'clipboard');
                                        setError(t('failedToCopy'));
                                    }}
                                    ariaLabel={t('copySeedAriaLabel')}
                                    onCopied={exportCopyWarning.onCopySucceeded}
                                />
                                <Button variant="primary" fullWidth onClick={closeExport}>
                                    {t('done')}
                                </Button>
                            </div>
                        </>
                    )
                )}
            </AuthRevealSheet>
            <AlertSheet
                open={multisigDeleteAlert !== null}
                onClose={() => setMultisigDeleteAlert(null)}
                tone="warning"
                title={t('removeMultisigTitle')}
                description={
                    multisigDeleteAlert
                        ? multisigDeleteAlert.loading
                            ? t('checkingBalance')
                            : buildMultisigDeleteDescription({
                                  unstakedTao: multisigDeleteAlert.unstakedTao,
                                  stakedTao: multisigDeleteAlert.stakedTao,
                                  lending: multisigDeleteAlert.lending,
                                  pureProxyCount: multisigDeleteAlert.pureProxyCount,
                                  proxyCount: multisigDeleteAlert.proxyCount,
                              })
                        : ''
                }
                actions={
                    multisigDeleteAlert
                        ? [
                              {
                                  label: deleting
                                      ? t('deleting')
                                      : (multisigDeleteAlert.unstakedTao ?? 0) > 0 ||
                                          (multisigDeleteAlert.stakedTao ?? 0) > 0 ||
                                          mayHoldLending(multisigDeleteAlert.lending)
                                        ? t('removeAnyway')
                                        : t('deleteButton'),
                                  variant: 'ghost-danger',
                                  disabled: deleting || multisigDeleteAlert.loading,
                                  onClick: () => {
                                      void handleDelete(multisigDeleteAlert.address);
                                      setMultisigDeleteAlert(null);
                                  },
                              },
                              ...((multisigDeleteAlert.unstakedTao ?? 0) > 0 || (multisigDeleteAlert.stakedTao ?? 0) > 0
                                  ? [
                                        {
                                            label: t('transferFunds'),
                                            variant: 'primary' as const,
                                            onClick: () => {
                                                selectAccount(multisigDeleteAlert.address);
                                                push('multisig-initiate');
                                                setMultisigDeleteAlert(null);
                                            },
                                        },
                                    ]
                                  : []),
                              {
                                  label: t('cancel'),
                                  variant: 'secondary',
                                  onClick: () => setMultisigDeleteAlert(null),
                              },
                          ]
                        : []
                }
            />
            <AlertSheet
                open={removeFromWalletTarget !== null}
                onClose={() => setRemoveFromWalletTarget(null)}
                tone="warning"
                title={t('removePureProxyTitle')}
                description={t('removePureProxyDesc')}
                actions={
                    removeFromWalletTarget
                        ? [
                              ...(getPureProxyMeta(removeFromWalletTarget, state?.pureProxyMetas ?? [])
                                  ? [
                                        {
                                            label: t('exportMetadataButton'),
                                            variant: 'secondary' as const,
                                            onClick: () => {
                                                const m = getPureProxyMeta(
                                                    removeFromWalletTarget,
                                                    state?.pureProxyMetas ?? [],
                                                );
                                                const addr = removeFromWalletTarget.address;
                                                setRemoveFromWalletTarget(null);
                                                if (m) setMetaExportTarget({ meta: m, address: addr });
                                            },
                                        },
                                    ]
                                  : []),
                              {
                                  label: t('removeAnyway'),
                                  variant: 'danger' as const,
                                  onClick: async () => {
                                      const addr = removeFromWalletTarget.address;
                                      const isLast = state.accounts.length === 1;
                                      setRemoveFromWalletTarget(null);
                                      try {
                                          const newState = await sendMessage('remove_account', {
                                              address: addr,
                                              force: true,
                                          });
                                          walletState.value = newState;
                                          if (isLast) {
                                              push('add-account');
                                          }
                                      } catch (err) {
                                          debug('[Accounts]', 'remove Pure Proxy from wallet failed', errDetail(err));
                                          setError((err as Error).message);
                                      }
                                  },
                              },
                              {
                                  label: t('cancel'),
                                  variant: 'secondary' as const,
                                  onClick: () => setRemoveFromWalletTarget(null),
                              },
                          ]
                        : []
                }
            />
            <AlertSheet
                open={!!pureProxyWarning}
                onClose={() => setPureProxyWarning(null)}
                tone="warning"
                title={t('controlsPureProxiesTitle')}
                description={t('controlsPureProxiesDesc')}
                actions={[
                    {
                        label: t('removeAnyway'),
                        variant: 'danger' as const,
                        onClick: () => {
                            const addr = pureProxyWarning!.address;
                            setPureProxyWarning(null);
                            void handleDelete(addr, true);
                        },
                    },
                    { label: t('cancel'), variant: 'secondary' as const, onClick: () => setPureProxyWarning(null) },
                ]}
            >
                {pureProxyWarning && (
                    <>
                        <ul class="u-lh-relaxed" style={{ paddingLeft: 'var(--sp-3)' }}>
                            {pureProxyWarning.items.map((item) => (
                                <li key={item.address}>
                                    {item.label
                                        ? `${item.label} (${truncateMiddle(item.address, 6, 4)})`
                                        : truncateMiddle(item.address, 8, 6)}
                                </li>
                            ))}
                        </ul>
                        <div class="u-mt-2">{t('cannotSignForThem')}</div>
                    </>
                )}
            </AlertSheet>
            <ErrorSheet error={error} onClose={() => setError('')} />
            {metaExportTarget && (
                <PureProxyMetaExport
                    open={metaExportTarget !== null}
                    onClose={() => setMetaExportTarget(null)}
                    address={metaExportTarget.address}
                    meta={metaExportTarget.meta}
                    onError={setError}
                />
            )}
        </div>
    );
}
