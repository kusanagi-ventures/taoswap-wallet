/**
 * Camera authorization page for Polkadot Vault operations.
 *
 * Requests camera permission via getUserMedia so that inline QrScanner
 * works in popup/sidepanel contexts afterwards. Same pattern as LedgerAuthPage
 * but for camera instead of WebHID.
 */
import { useState, useEffect } from 'preact/hooks';
import { Header } from '../components/Header';
import { Button, Spinner } from '../components/ui';
import { VaultIcon } from '../components/icons';
import { DeviceAnimation } from '../components/DeviceAnimation';
import { sendMessage } from '../lib/api';
import { returnToExtensionPopupScreen } from '../lib/extension-popup';
import { catchDebug, error as logError, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import { i18n } from '../../i18n';

type Status = 'idle' | 'waiting' | 'success' | 'error';

export function VaultScanPage() {
    const [status, setStatus] = useState<Status>('idle');
    const [errorMsg, setErrorMsg] = useState('');

    useEffect(() => {
        void sendMessage('get_state')
            .then((s) => setVerbose(isVerboseLoggingEnabled(s)))
            .catch(catchDebug('[VaultScan]', 'get_state failed', () => setVerbose(false)));
    }, []);

    const requestCamera = async () => {
        if (!navigator.mediaDevices?.getUserMedia) {
            setStatus('error');
            setErrorMsg('Camera API is not available in this browser.');
            return;
        }

        setStatus('waiting');
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true });
            stream.getTracks().forEach((t) => t.stop());
            setStatus('success');
        } catch (err) {
            logError('[vault-scan]', err);
            setStatus('error');
            setErrorMsg(err instanceof Error ? err.message : 'Failed to access camera.');
        }
    };

    const closeTabAndReturnToVaultImport = async () => {
        await returnToExtensionPopupScreen('account-vault');
    };

    return (
        <div class="app-shell">
            <div class="screen">
                <div class="screen-body">
                    <Header title={i18n.t('accounts:vaultScan.title')} showBack={false} />

                    <div class="screen-content u-items-center u-justify-center u-text-center">
                        <DeviceAnimation
                            icon={<VaultIcon size={36} />}
                            color="var(--vault)"
                            status={status === 'success' ? 'success' : status === 'error' ? 'error' : 'active'}
                            height={200}
                        />

                        <div class="u-flex-col u-gap-2">
                            <h2
                                class="u-text-lg u-role-primary u-m-0"
                                style={{
                                    color: status === 'success' ? 'var(--success)' : 'var(--text-1)',
                                    transition: 'color 0.3s ease',
                                }}
                            >
                                {status === 'success'
                                    ? i18n.t('accounts:vaultScan.authorized')
                                    : i18n.t('accounts:vaultScan.authorizeAccess')}
                            </h2>
                            <p class="u-lh-relaxed u-m-0 u-text-sm u-color-2">
                                {status === 'success'
                                    ? i18n.t('accounts:vaultScan.successDesc')
                                    : i18n.t('accounts:vaultScan.connectDesc')}
                            </p>
                        </div>

                        {status === 'waiting' && (
                            <div class="u-row-center u-gap-2 u-color-2 u-text-sm">
                                <Spinner size={16} />
                                {i18n.t('accounts:vaultScan.requesting')}
                            </div>
                        )}

                        {status === 'error' && <div class="inline-danger">{errorMsg}</div>}
                    </div>

                    {status !== 'waiting' && (
                        <div class="screen-footer">
                            {status === 'idle' && (
                                <Button variant="vault" fullWidth onClick={() => void requestCamera()}>
                                    <VaultIcon size={16} />
                                    {i18n.t('accounts:vaultScan.authorizeBtn')}
                                </Button>
                            )}
                            {status === 'success' && (
                                <Button
                                    variant="secondary"
                                    fullWidth
                                    onClick={() => void closeTabAndReturnToVaultImport()}
                                >
                                    {i18n.t('accounts:vaultScan.closeTab')}
                                </Button>
                            )}
                            {status === 'error' && (
                                <Button variant="vault" fullWidth onClick={() => void requestCamera()}>
                                    <VaultIcon size={16} />
                                    {i18n.t('common:tryAgain')}
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
