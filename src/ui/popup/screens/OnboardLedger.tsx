/**
 * Popup screen: OnboardLedger.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PopupState } from '../../../shared/types';
import { Button, OrbitSpinner } from '../../components/ui';
import { ErrorSheet } from '../../components/ErrorSheet';
import { sendMessage } from '../../lib/api';
import { updateState, walletState } from '../../lib/store';
import { pop, replace } from '../../lib/navigate';
import { useLedgerFlow } from '../hooks/useLedgerFlow';
import { useLedgerRename, useLedgerScreenState } from '../hooks/useLedgerScreenState';
import { LedgerAuthorizeFooter, LedgerChooseAccountsPanel, LedgerSetupPanel } from '../components/LedgerFlowPanels';
import { clearOnboarding, onboardingPassword, startOnboarding } from '../lib/onboardingFlow';
import { i18n } from '../../../i18n';
import { Header } from '../../components/Header';
import { OnboardingSteps } from '../components/OnboardingSteps';
import { debug, errDetail } from '../../../shared/logger';
import { defaultLedgerAccountLabel } from '../../lib/account-labels';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';

export function OnboardLedger() {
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
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const sharedPassword = onboardingPassword.value;
    const { ledgerStep, scrollRef, handleBackFromAccounts } = useLedgerScreenState(
        accounts.length,
        devices.length,
        errorCode,
        resetFlow,
    );
    const rename = useLedgerRename(renameAccount);

    useEffect(() => {
        if (!onboardingPassword.value) {
            startOnboarding('ledger');
            replace('create-password');
        }
    }, []);

    const handleBackFromLedgerSetup = () => {
        resetFlow();
        pop();
    };

    const connectLedgerTitle = i18n.t('onboarding:titles.connectLedger');
    const chooseLedgerAccountsTitle = i18n.t('onboarding:titles.chooseLedgerAccounts');

    /** The wallet once its first account made it: a failure on a later one is retried from there. */
    const madeWalletRef = useRef<PopupState | null>(null);

    const handleCreateWallet = async () => {
        if (selectedAccounts.length === 0) {
            setError(i18n.t('onboarding:ledger.selectAtLeastOne'));
            return;
        }
        if (!sharedPassword) {
            setError(i18n.t('onboarding:ledger.passwordRequired'));
            return;
        }

        setSaving(true);
        try {
            for (const account of selectedAccounts) {
                if (madeWalletRef.current?.accounts.some(({ address }) => address === account.address)) continue;
                const ledgerAccount = {
                    label: accountLabels[account.address] || defaultLedgerAccountLabel(account.accountIndex),
                    address: account.address,
                    publicKeyHex: account.publicKeyHex,
                    derivationPath: account.derivationPath,
                    ledgerAccountIndex: account.accountIndex,
                    ledgerAddressOffset: account.addressOffset,
                    ledgerDeviceName: deviceName,
                    ledgerKeyHint: keyHint,
                };
                madeWalletRef.current = madeWalletRef.current
                    ? await sendMessage('add_account_ledger', ledgerAccount)
                    : await sendMessage('create_wallet_ledger', { password: sharedPassword, ...ledgerAccount });
            }
            const state = madeWalletRef.current;
            if (!state) return;

            const previousAccountCount = walletState.value.accounts.length;
            updateState(state);
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);
            replace('home');
            clearOnboarding();
        } catch (err) {
            debug('[OnboardLedger]', 'create wallet from ledger failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setSaving(false);
        }
    };

    if (!sharedPassword) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.setPassword')} showBack={false} />
                <div class="screen-content">
                    <OnboardingSteps current={1} total={3} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-text-center u-gap-3">
                        <OrbitSpinner size={48} />
                        <p class="u-text-sm u-color-2">{i18n.t('onboarding:returningToPassword')}</p>
                    </div>
                </div>
            </div>
        );
    }

    if (!capabilities?.ledgerSupported) {
        return (
            <div class="screen-body">
                <Header title={connectLedgerTitle} onBack={handleBackFromLedgerSetup} />
                <div class="screen-content">
                    <OnboardingSteps current={2} total={3} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-text-center">
                        <div class="inline-warning">
                            {capabilities?.reason || i18n.t('onboarding:ledger.notSupported')}
                        </div>
                    </div>
                </div>
                <div class="screen-footer">
                    <Button variant="secondary" fullWidth onClick={handleBackFromLedgerSetup}>
                        {i18n.t('common:back')}
                    </Button>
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
                    footerClass="screen-footer u-flex-col u-gap-2"
                    beforeContent={<OnboardingSteps current={3} total={3} />}
                    primaryAction={{
                        label: i18n.t('onboarding:ledger.createWalletButton', { count: selectedAccounts.length }),
                        loadingLabel: i18n.t('onboarding:ledger.creatingWallet'),
                        onClick: () => void handleCreateWallet(),
                        disabled: saving || selectedAccounts.length === 0,
                        loading: saving,
                    }}
                />
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={connectLedgerTitle} onBack={handleBackFromLedgerSetup} />
            <div class="screen-content u-gap-4">
                <LedgerSetupPanel
                    devices={devices}
                    appOpen={appOpen}
                    loading={loading}
                    accountsLength={accounts.length}
                    ledgerFlowError={ledgerFlowError}
                    errorCode={errorCode}
                    onCheckAppOpen={checkAppOpen}
                    beforeContent={<OnboardingSteps current={2} total={3} />}
                />
            </div>
            <LedgerAuthorizeFooter loading={loading} onAuthorize={() => void authorizeDevice()} />
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
