/**
 * Popup screen: LedgerConnect.
 */
import { useRef, useState } from 'preact/hooks';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { navigateToAccountByAddress } from '../../lib/account-navigation';
import { ErrorSheet } from '../../components/ErrorSheet';
import { Header } from '../../components/Header';
import { useLedgerFlow } from '../hooks/useLedgerFlow';
import { useLedgerRename, useLedgerScreenState } from '../hooks/useLedgerScreenState';
import { LedgerAuthorizeFooter, LedgerChooseAccountsPanel, LedgerSetupPanel } from '../components/LedgerFlowPanels';
import { defaultLedgerAccountLabel } from '../../lib/account-labels';
import { useIsMounted } from '../../lib/useIsMounted';
import { i18n } from '../../../i18n';
import { debug, errDetail } from '../../../shared/logger';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';

export function LedgerConnect() {
    const isMounted = useIsMounted();
    const {
        capabilities,
        devices,
        deviceName,
        keyHint,
        appOpen,
        accounts,
        selectedAccounts,
        selectedAddresses,
        sequentialCount,
        byIndexInput,
        loading,
        error: ledgerFlowError,
        errorCode,
        accountLabels,
        balanceMap,
        balancesLoading,
        setByIndexInput,
        authorizeDevice,
        checkAppOpen,
        loadMoreSequential,
        loadByIndex,
        toggleSelectedAddress,
        renameAccount,
        resetFlow,
    } = useLedgerFlow();
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState('');
    const { ledgerStep, scrollRef, handleBackFromAccounts } = useLedgerScreenState(
        accounts.length,
        devices.length,
        errorCode,
        resetFlow,
    );
    const rename = useLedgerRename(renameAccount);

    const connectLedgerTitle = i18n.t('onboarding:titles.connectLedger');
    const chooseLedgerAccountsTitle = i18n.t('onboarding:titles.chooseLedgerAccounts');

    /** What a former try added before it failed on a later account. */
    const addedRef = useRef(new Set<string>());
    const accountsBeforeRef = useRef(walletState.value.accounts.length);

    const addSelected = async () => {
        if (selectedAccounts.length === 0) return;
        setAdding(true);
        try {
            for (const account of selectedAccounts) {
                if (addedRef.current.has(account.address)) continue;
                const state = await sendMessage('add_account_ledger', {
                    label: accountLabels[account.address] || defaultLedgerAccountLabel(account.accountIndex),
                    address: account.address,
                    publicKeyHex: account.publicKeyHex,
                    derivationPath: account.derivationPath,
                    ledgerAccountIndex: account.accountIndex,
                    ledgerAddressOffset: account.addressOffset,
                    ledgerDeviceName: deviceName,
                    ledgerKeyHint: keyHint,
                });
                addedRef.current.add(account.address);
                walletState.value = state;
            }
            const { accounts: held } = walletState.value;
            markHomeFirstAccountTourPendingIfNeeded(accountsBeforeRef.current, held);
            if (isMounted()) navigateToAccountByAddress(held, selectedAccounts[0]?.address);
        } catch (err) {
            debug('[LedgerConnect]', 'add ledger accounts failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setAdding(false);
        }
    };

    if (!capabilities?.ledgerSupported) {
        return (
            <div class="screen-body">
                <Header title={connectLedgerTitle} />
                <div class="screen-content u-items-center u-justify-center u-text-center">
                    <div class="inline-warning">{capabilities?.reason || i18n.t('onboarding:ledger.notSupported')}</div>
                </div>
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    if (ledgerStep === 'accounts') {
        return (
            <div class="screen-body">
                <Header title={chooseLedgerAccountsTitle} onBack={handleBackFromAccounts} />
                <LedgerChooseAccountsPanel
                    scrollRef={scrollRef}
                    accounts={accounts}
                    selectedAddresses={selectedAddresses}
                    accountLabels={accountLabels}
                    balanceMap={balanceMap}
                    balancesLoading={balancesLoading}
                    editingName={rename.editingName}
                    editValue={rename.editValue}
                    onEditValue={rename.setEditValue}
                    onSaveRename={rename.saveRename}
                    onCancelRename={rename.cancelRename}
                    onStartRename={rename.startRename}
                    onToggleSelect={toggleSelectedAddress}
                    sequentialCount={sequentialCount}
                    byIndexInput={byIndexInput}
                    onByIndexInput={setByIndexInput}
                    loading={loading}
                    appOpen={appOpen}
                    onLoadMoreSequential={loadMoreSequential}
                    onLoadByIndex={loadByIndex}
                    primaryAction={{
                        label: i18n.t('onboarding:ledger.addAccountsButton', { count: selectedAccounts.length }),
                        loadingLabel: i18n.t('onboarding:ledger.adding'),
                        onClick: () => void addSelected(),
                        disabled: adding || selectedAccounts.length === 0,
                        loading: adding,
                    }}
                />
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={connectLedgerTitle} />
            <div class="screen-content u-gap-4">
                <LedgerSetupPanel
                    devices={devices}
                    appOpen={appOpen}
                    loading={loading}
                    accountsLength={accounts.length}
                    ledgerFlowError={ledgerFlowError}
                    errorCode={errorCode}
                    onCheckAppOpen={checkAppOpen}
                />
            </div>
            <LedgerAuthorizeFooter loading={loading} onAuthorize={() => void authorizeDevice()} />
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
