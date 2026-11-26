/**
 * Popup screen: OnboardVault — create wallet via Polkadot Vault QR scan.
 * Mirrors the scan/confirm flow of VaultImport, but creates the wallet
 * instead of adding an account to an existing one.
 */
import { useEffect, useState, useCallback } from 'preact/hooks';
import { replace } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { updateState, walletState } from '../../lib/store';
import { openCameraAuth } from '../../lib/vault-scan';
import { truncateMiddle } from '../../lib/format';
import { Button, Identicon, Input, Spinner, OrbitSpinner } from '../../components/ui';
import { CheckIcon, VaultIcon, ICON_LG } from '../../components/icons';
import { QrScanner } from '../../components/QrScanner';
import { QR_SIZE } from '../../components/QrPayloadDisplay';
import { parseAddressQr, type ParsedAddressQr } from '../../../background/qr-signer/uos';
import { clearOnboarding, onboardingPassword, startOnboarding } from '../lib/onboardingFlow';
import { i18n } from '../../../i18n';
import { debug, errDetail, error as logError } from '../../../shared/logger';
import { Header } from '../../components/Header';
import { OnboardingSteps } from '../components/OnboardingSteps';
import { defaultVaultAccountLabel } from '../../lib/account-labels';
import { EMPTY_ACCOUNTS } from '../../../shared/account-labels';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';

type Stage = 'scan' | 'confirm' | 'saving' | 'error' | 'camera-error';

export function OnboardVault() {
    const [stage, setStage] = useState<Stage>('scan');
    const [parsed, setParsed] = useState<ParsedAddressQr | null>(null);
    const [label, setLabel] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    const sharedPassword = onboardingPassword.value;

    useEffect(() => {
        if (!sharedPassword) {
            startOnboarding('vault');
            replace('create-password');
        }
    }, []);

    const handleScan = useCallback((data: string) => {
        try {
            const result = parseAddressQr(data);
            if (!result) {
                setErrorMsg(i18n.t('onboarding:vault.parseError'));
                setStage('error');
                return;
            }
            setParsed(result);
            setLabel(defaultVaultAccountLabel(EMPTY_ACCOUNTS));
            setStage('confirm');
        } catch (err) {
            debug('[OnboardVault]', 'parse address QR failed', errDetail(err));
            logError('[onboard-vault]', err);
            setErrorMsg(err instanceof Error ? err.message : i18n.t('onboarding:vault.parseFailed'));
            setStage('error');
        }
    }, []);

    const handleCameraError = useCallback((err: Error) => {
        void openCameraAuth();
        setErrorMsg(err.message);
        setStage('camera-error');
    }, []);

    const handleSave = async () => {
        if (!parsed || !sharedPassword) return;
        setStage('saving');
        try {
            const previousAccountCount = walletState.value.accounts.length;
            const state = await sendMessage('create_wallet_vault', {
                password: sharedPassword,
                address: parsed.address,
                publicKeyHex: parsed.publicKeyHex,
                cryptoType: parsed.cryptoType,
                label: label.trim() || defaultVaultAccountLabel(EMPTY_ACCOUNTS),
            });
            updateState(state);
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);
            replace('home');
            clearOnboarding();
        } catch (err) {
            debug('[OnboardVault]', 'create wallet with vault failed', errDetail(err));
            logError('[onboard-vault]', err);
            setErrorMsg(err instanceof Error ? err.message : i18n.t('onboarding:vault.createFailed'));
            setStage('error');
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

    if (stage === 'scan') {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.scanVaultAccount')} onBack={() => replace('welcome')} />
                <div class="screen-content u-flex-col u-items-center u-gap-4 u-text-center">
                    <OnboardingSteps current={2} total={3} />
                    <div class="u-flex u-items-center u-justify-center u-r-lg onboarding-hero-icon onboarding-hero-icon--vault">
                        <VaultIcon size={ICON_LG} color="var(--vault)" />
                    </div>
                    <div class="u-text-center">
                        <div class="u-lh-relaxed u-color-2 u-text-sm">{i18n.t('onboarding:vault.scanSubtitle')}</div>
                    </div>
                    <QrScanner
                        onScan={handleScan}
                        onError={handleCameraError}
                        width={QR_SIZE}
                        height={QR_SIZE}
                        active
                    />
                </div>
                <div class="screen-footer">
                    <Button fullWidth variant="secondary" onClick={() => replace('welcome')}>
                        {i18n.t('onboarding:vault.cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    if (stage === 'confirm' && parsed) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.confirmVaultAccount')} onBack={() => setStage('scan')} />
                <div class="screen-content u-gap-4">
                    <OnboardingSteps current={3} total={3} />
                    <div class="u-flex u-items-center u-justify-center u-r-lg onboarding-hero-icon onboarding-hero-icon--vault">
                        <VaultIcon size={ICON_LG} color="var(--vault)" />
                    </div>
                    <div class="u-text-center">
                        <div class="u-lh-relaxed u-color-2 u-text-sm">{i18n.t('onboarding:vault.confirmSubtitle')}</div>
                    </div>
                    <div class="card">
                        <div class="u-flex u-items-center u-gap-3">
                            <Identicon address={parsed.address} size={32} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{i18n.t('onboarding:vault.walletAddress')}</div>
                                <div class="account-address u-role-address u-break-all">
                                    {truncateMiddle(parsed.address, 12, 10)}
                                </div>
                            </div>
                            <CheckIcon size={16} color="var(--success)" strokeWidth={2} />
                        </div>
                    </div>
                    <Input
                        label={i18n.t('onboarding:vault.accountNameLabel')}
                        value={label}
                        onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
                        placeholder={defaultVaultAccountLabel(EMPTY_ACCOUNTS)}
                    />
                </div>
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button fullWidth variant="primary" onClick={() => void handleSave()}>
                        {i18n.t('onboarding:vault.createWallet')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={() => setStage('scan')}>
                        {i18n.t('onboarding:vault.scanAgain')}
                    </Button>
                </div>
            </div>
        );
    }

    if (stage === 'saving') {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.confirmVaultAccount')} showBack={false} />
                <div class="screen-content">
                    <OnboardingSteps current={3} total={3} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-gap-3">
                        <div class="u-flex u-items-center u-gap-2 u-color-2 u-text-sm">
                            <Spinner size={16} />
                            {i18n.t('onboarding:vault.creatingWallet')}
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (stage === 'camera-error') {
        return (
            <div class="screen-body">
                <Header title={i18n.t('onboarding:titles.scanVaultAccount')} onBack={() => setStage('scan')} />
                <div class="screen-content">
                    <OnboardingSteps current={2} total={3} />
                    <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-gap-3 u-text-center">
                        <p class="u-text-sm u-color-2">{i18n.t('accounts:vault.cameraPermissionMsg')}</p>
                    </div>
                </div>
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button fullWidth variant="vault" onClick={() => setStage('scan')}>
                        {i18n.t('onboarding:vault.tryAgain')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={() => void openCameraAuth()}>
                        {i18n.t('onboarding:vault.authorizeCamera')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={() => replace('welcome')}>
                        {i18n.t('onboarding:vault.cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    // stage === 'error'
    return (
        <div class="screen-body">
            <Header title={i18n.t('onboarding:titles.scanVaultAccount')} onBack={() => setStage('scan')} />
            <div class="screen-content">
                <OnboardingSteps current={2} total={3} />
                <div class="u-flex-1 u-flex-col u-items-center u-justify-center u-gap-3 u-text-center">
                    <div class="inline-danger">{errorMsg}</div>
                </div>
            </div>
            <div class="screen-footer u-flex-col u-gap-2">
                <Button
                    fullWidth
                    variant="vault"
                    onClick={() => {
                        setErrorMsg('');
                        setStage('scan');
                    }}
                >
                    {i18n.t('onboarding:vault.tryAgain')}
                </Button>
                <Button fullWidth variant="secondary" onClick={() => replace('welcome')}>
                    {i18n.t('onboarding:vault.cancel')}
                </Button>
            </div>
        </div>
    );
}
