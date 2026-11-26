/**
 * Popup screen: Ledger account details.
 *
 * Displays Ledger hardware wallet metadata: device name, account index,
 * derivation path, key type, and key hint.
 */
import { useMemo } from 'preact/hooks';
import { RenameInput } from '../../components/RenameInput';
import { Header } from '../../components/Header';
import { Badge, CopyButton, Identicon } from '../../components/ui';
import { ContextMenu } from '../../components/ContextMenu';
import { ErrorSheet } from '../../components/ErrorSheet';
import { AccountMetricRow } from '../../components/AccountMetricRow';
import { RemoveAccountSheet } from '../../components/RemoveAccountSheet';
import { pop } from '../../lib/navigate';
import { activeAccount, walletState, portfolio } from '../../lib/store';
import { isLedger, getCryptoType, KIND } from '../../../shared/types';
import { stripLedgerPrefix } from '../../../shared/ledger-utils';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { useTranslation } from '../../../i18n/useTranslation';
import { truncateMiddle } from '../../lib/format';
import { formatBalanceMetricFromRao, formatStakedMetricFromPortfolio } from '../../lib/account-metric-display';
import { useAccountCardActions } from '../../lib/useAccountCardActions';

export function LedgerDetails() {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const account = activeAccount.value;

    const {
        menuOpen,
        setMenuOpen,
        editingName,
        editValue,
        setEditValue,
        setEditingName,
        saveRename,
        heroBalanceRao,
        confirmDelete,
        setConfirmDelete,
        deleting,
        handleDelete,
        error,
        setError,
        buildMenuItems,
    } = useAccountCardActions(account, '[LedgerDetails]');

    const ledgerMeta = useMemo(() => {
        if (!account || !isLedger(account)) return null;
        if (account.signer.kind !== KIND.ledger) return null;
        const { derivationPath, ledgerAccountIndex, ledgerAddressOffset, ledgerDeviceName, ledgerKeyHint } =
            account.signer;
        return {
            deviceName: ledgerDeviceName ? stripLedgerPrefix(ledgerDeviceName) : null,
            accountIndex: ledgerAccountIndex,
            addressOffset: ledgerAddressOffset,
            derivationPath,
            keyHint: ledgerKeyHint ?? null,
            cryptoType: getCryptoType(account),
        };
    }, [account]);

    if (!account || !ledgerMeta) {
        return (
            <div class="screen-body">
                <Header title={t('ledger.details.screenTitle')} onBack={() => pop()} />
                <div class="center u-flex-1 u-color-3 u-text-sm">{t('ledger.details.noSelection')}</div>
            </div>
        );
    }

    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;

    const accountMenu = (
        <ContextMenu
            items={buildMenuItems(isFinney)}
            isOpen={menuOpen}
            onToggle={() => setMenuOpen((value) => !value)}
        />
    );

    return (
        <div class="screen-body">
            <Header title={t('ledger.details.screenTitle')} onBack={() => pop()} right={accountMenu} />

            <div class="screen-content">
                <div class="account-detail-block">
                    <div class="u-flex u-items-center u-gap-3">
                        <Identicon address={account.address} size={40} />
                        <div class="u-flex-1 u-min-w-0 u-flex u-items-center u-gap-2">
                            {editingName ? (
                                <RenameInput
                                    value={editValue}
                                    onInput={setEditValue}
                                    onSave={saveRename}
                                    onCancel={() => setEditingName(false)}
                                />
                            ) : (
                                <span class="account-label truncate">{account.label}</span>
                            )}
                            <div class="spacer" />
                            <Badge variant="ledger">LEDGER</Badge>
                        </div>
                    </div>

                    <div class="u-flex-col u-gap-3 u-mt-3">
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('common:address')}</span>
                            <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">
                                {truncateMiddle(account.address, 12, 10)}
                            </span>
                            <CopyButton text={account.address} ariaLabel={t('menu.copyAddress')} size="sm" />
                        </div>
                        <AccountMetricRow
                            label={t('common:balance')}
                            value={formatBalanceMetricFromRao(heroBalanceRao)}
                            target="portfolio"
                        />
                        <AccountMetricRow
                            label={t('common:staked')}
                            value={formatStakedMetricFromPortfolio(portfolio.value, account.address)}
                            target="stakes"
                            address={account.address}
                        />
                        {ledgerMeta.deviceName && (
                            <div class="u-flex u-items-center u-gap-2">
                                <span class="detail-label">{t('ledger.details.device')}</span>
                                <span class="u-flex-1 u-min-w-0 u-text-sm u-color-1">{ledgerMeta.deviceName}</span>
                            </div>
                        )}
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('ledger.details.accountIndex')}</span>
                            <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                                {ledgerMeta.accountIndex}
                            </span>
                        </div>
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('ledger.details.addressOffset')}</span>
                            <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                                {ledgerMeta.addressOffset}
                            </span>
                        </div>
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('ledger.details.keyType')}</span>
                            <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                                {ledgerMeta.cryptoType}
                            </span>
                        </div>
                        <div class="u-flex u-items-center u-gap-2">
                            <span class="detail-label">{t('ledger.details.derivationPath')}</span>
                            <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                                {ledgerMeta.derivationPath}
                            </span>
                            <CopyButton
                                text={ledgerMeta.derivationPath}
                                ariaLabel={`${t('common:copy')} ${t('ledger.details.derivationPath')}`}
                                size="sm"
                            />
                        </div>
                        {ledgerMeta.keyHint && (
                            <div class="u-flex u-items-center u-gap-2">
                                <span class="detail-label">{t('ledger.details.keyHint')}</span>
                                <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                                    ...{ledgerMeta.keyHint}
                                </span>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <RemoveAccountSheet
                open={confirmDelete}
                onClose={() => setConfirmDelete(false)}
                deleting={deleting}
                onConfirm={() => void handleDelete()}
            />
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
