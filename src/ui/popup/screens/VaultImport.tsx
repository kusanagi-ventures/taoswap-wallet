/**
 * Popup screen: Polkadot Vault hub — add accounts, authorize camera, set up networks.
 * Account import uses inline QrScanner (camera works in popup when permission is granted).
 */
import { useState, useCallback } from 'preact/hooks';
import { pop, push } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { navigateToAccountByAddress } from '../../lib/account-navigation';
import { openCameraAuth } from '../../lib/vault-scan';
import { truncateMiddle } from '../../lib/format';
import { Header } from '../../components/Header';
import { Button, Identicon, Input, Spinner } from '../../components/ui';
import { VaultIcon, GlobeIcon, CameraCheckIcon, CheckIcon, CrossIcon } from '../../components/icons';
import { QrScanner } from '../../components/QrScanner';
import { QR_SIZE } from '../../components/QrPayloadDisplay';
import { parseAddressQr, type ParsedAddressQr } from '../../../background/qr-signer/uos';
import { debug, errDetail, error as logError } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { defaultVaultAccountLabel } from '../../lib/account-labels';
import { useIsMounted } from '../../lib/useIsMounted';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';
import { ListRowButton } from '../../components/SurfaceButton';

type Stage = 'hub' | 'scan' | 'confirm' | 'saving' | 'error' | 'camera-error';

export function VaultImport() {
    const { t } = useTranslation('accounts');
    const isMounted = useIsMounted();
    const [stage, setStage] = useState<Stage>('hub');
    const [parsed, setParsed] = useState<ParsedAddressQr | null>(null);
    const [label, setLabel] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    const [isDuplicate, setIsDuplicate] = useState(false);

    const handleScan = useCallback((data: string) => {
        try {
            const result = parseAddressQr(data);
            if (!result) {
                setErrorMsg(t('vault.parseError'));
                setStage('error');
                return;
            }
            const exists = walletState.value.accounts.some((a) => a.address === result.address);
            const defaultLabel = defaultVaultAccountLabel(walletState.value.accounts);
            if (exists) {
                setIsDuplicate(true);
                setParsed(result);
                setLabel(defaultLabel);
                setStage('confirm');
                return;
            }
            setIsDuplicate(false);
            setParsed(result);
            setLabel(defaultLabel);
            setStage('confirm');
        } catch (err) {
            debug('[VaultImport]', 'parse address QR failed', errDetail(err));
            logError('[vault-import]', err);
            setErrorMsg(err instanceof Error ? err.message : t('vault.failedToParseQr'));
            setStage('error');
        }
    }, []);

    const handleCameraError = useCallback((err: Error) => {
        void openCameraAuth();
        setErrorMsg(err.message);
        setStage('camera-error');
    }, []);

    const handleSave = async () => {
        if (!parsed) return;
        setStage('saving');
        try {
            const previousAccountCount = walletState.value.accounts.length;
            const state = await sendMessage('add_qr_signer_account', {
                address: parsed.address,
                publicKeyHex: parsed.publicKeyHex,
                cryptoType: parsed.cryptoType,
                genesisHash: parsed.genesisHash,
                label: label.trim() || defaultVaultAccountLabel(walletState.value.accounts),
            });
            walletState.value = state;
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);
            if (isMounted()) navigateToAccountByAddress(state.accounts, parsed.address);
        } catch (err) {
            debug('[VaultImport]', 'add QR signer account failed', errDetail(err));
            logError('[vault-import]', err);
            setErrorMsg(err instanceof Error ? err.message : t('vault.failedToAddAccount'));
            setStage('error');
        }
    };

    if (stage === 'scan') {
        return (
            <div class="screen-body">
                <Header title={t('vault.scanTitle')} onBack={() => setStage('hub')} />
                <div class="screen-content u-items-center u-gap-4 u-text-center">
                    <p class="u-text-sm u-color-2">{t('vault.scanDesc')}</p>
                    <QrScanner
                        onScan={handleScan}
                        onError={handleCameraError}
                        width={QR_SIZE}
                        height={QR_SIZE}
                        active
                    />
                </div>
                <div class="screen-footer">
                    <Button fullWidth variant="secondary" onClick={() => setStage('hub')}>
                        {t('cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    if (stage === 'confirm' && parsed) {
        const addressCardClass = isDuplicate
            ? 'u-row-center u-gap-3 u-p-3 u-r-md derived-address-card derived-address-card--danger'
            : 'u-row-center u-gap-3 u-p-3 u-r-md derived-address-card';
        const titleClass = isDuplicate
            ? 'option-title derived-address-card__title derived-address-card__title--danger'
            : 'option-title derived-address-card__title';
        return (
            <div class="screen-body">
                <Header
                    title={t('vault.confirmTitle')}
                    onBack={() => {
                        setIsDuplicate(false);
                        setStage('scan');
                    }}
                />
                <div class="screen-content u-gap-3">
                    <div class={addressCardClass}>
                        <Identicon address={parsed.address} size={32} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class={titleClass}>{t('vault.walletAddress')}</div>
                            <div class="account-address u-role-address u-color-2 u-break-all">
                                {truncateMiddle(parsed.address, 12, 10)}
                            </div>
                        </div>
                        {isDuplicate ? (
                            <CrossIcon size={16} color="var(--danger)" strokeWidth={2} />
                        ) : (
                            <CheckIcon size={16} color="var(--success)" strokeWidth={2} />
                        )}
                    </div>
                    {isDuplicate && <p class="u-text-xs u-color-danger">{t('vault.alreadyExists')}</p>}
                    <Input
                        label={t('vault.accountNameLabel')}
                        value={label}
                        onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
                        placeholder={defaultVaultAccountLabel(walletState.value.accounts)}
                    />
                </div>
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button fullWidth variant="primary" disabled={isDuplicate} onClick={() => void handleSave()}>
                        {t('vault.addButton')}
                    </Button>
                    <Button
                        fullWidth
                        variant="secondary"
                        onClick={() => {
                            setIsDuplicate(false);
                            setStage('scan');
                        }}
                    >
                        {t('vault.scanAgain')}
                    </Button>
                </div>
            </div>
        );
    }

    if (stage === 'saving') {
        return (
            <div class="screen-body">
                <Header title={t('vault.title')} showBack={false} />
                <div class="screen-content u-items-center u-justify-center u-gap-3">
                    <div class="u-flex u-items-center u-gap-2 u-color-2 u-text-sm">
                        <Spinner size={16} />
                        {t('vault.addingAccount')}
                    </div>
                </div>
            </div>
        );
    }

    if (stage === 'camera-error') {
        return (
            <div class="screen-body">
                <Header title={t('vault.title')} onBack={() => setStage('hub')} />
                <div class="screen-content u-items-center u-justify-center u-gap-3 u-text-center">
                    <p class="u-text-sm u-color-2">{t('vault.cameraPermissionMsg')}</p>
                </div>
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button fullWidth variant="vault" onClick={() => setStage('scan')}>
                        {t('vault.tryAgain')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={() => void openCameraAuth()}>
                        {t('vault.authorizeCameraBtn')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={() => pop()}>
                        {t('cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    if (stage === 'error') {
        return (
            <div class="screen-body">
                <Header title={t('vault.title')} onBack={() => setStage('hub')} />
                <div class="screen-content u-items-center u-justify-center u-gap-3 u-text-center">
                    <div class="inline-danger">{errorMsg}</div>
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
                        {t('vault.tryAgainCapital')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={() => pop()}>
                        {t('cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    // stage === 'hub'
    return (
        <div class="screen-body">
            <Header title={t('vault.title')} />
            <div class="screen-content u-gap-2">
                <div class="list-group">
                    <ListRowButton onClick={() => setStage('scan')}>
                        <div class="add-account-icon">
                            <VaultIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('vault.addVaultAccount')}</div>
                            <div class="option-desc">{t('vault.addVaultAccountDesc')}</div>
                        </div>
                    </ListRowButton>

                    <ListRowButton onClick={() => push('vault-metadata-setup')}>
                        <div class="add-account-icon">
                            <GlobeIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('vault.addNetwork')}</div>
                            <div class="option-desc">{t('vault.addNetworkDesc')}</div>
                        </div>
                    </ListRowButton>

                    <ListRowButton onClick={() => void openCameraAuth()}>
                        <div class="add-account-icon">
                            <CameraCheckIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('vault.authorizeCamera')}</div>
                            <div class="option-desc">{t('vault.authorizeCameraDesc')}</div>
                        </div>
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
