/**
 * Ledger WebAuthn / auth UI: LedgerAuthPage.
 */
import { useEffect, useState } from 'preact/hooks';
import { Header } from '../components/Header';
import { Button, Spinner } from '../components/ui';
import { LedgerIcon } from '../components/icons';
import { DeviceAnimation } from '../components/DeviceAnimation';
import { sendMessage } from '../lib/api';
import { returnToExtensionPopupScreen } from '../lib/extension-popup';
import { catchDebug, error, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import { i18n } from '../../i18n';

const LEDGER_VENDOR_ID = 0x2c97;

type Status = 'idle' | 'waiting' | 'success' | 'error';

export function LedgerAuthPage() {
    const [status, setStatus] = useState<Status>('idle');
    const [deviceName, setDeviceName] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    useEffect(() => {
        void sendMessage('get_state')
            .then((s) => {
                setVerbose(isVerboseLoggingEnabled(s));
            })
            .catch(
                catchDebug('[LedgerAuth]', 'get_state failed', () => {
                    setVerbose(false);
                }),
            );
    }, []);

    const requestDevice = async () => {
        if (!navigator.hid?.requestDevice) {
            setStatus('error');
            setErrorMsg('WebHID is not available in this browser.');
            return;
        }

        setStatus('waiting');
        try {
            const devices = await navigator.hid.requestDevice({
                filters: [{ vendorId: LEDGER_VENDOR_ID }],
            });

            const first = devices[0];
            if (!first) {
                setStatus('error');
                setErrorMsg('No device selected. Connect your Ledger and try again.');
                return;
            }

            setDeviceName(first.productName || 'Ledger Device');
            setStatus('success');

            chrome.runtime.sendMessage({ type: 'ledger_device_authorized', transport: 'hid' });
        } catch (err) {
            const msg = (err as Error).message || '';
            if (msg.includes('user gesture')) {
                setStatus('idle');
                return;
            }
            error('[ledger-auth]', err);
            setStatus('error');
            setErrorMsg(msg || 'Failed to access device.');
        }
    };

    const closeTabAndReturnToLedgerConnect = async () => {
        await returnToExtensionPopupScreen('account-ledger');
    };

    return (
        <div class="app-shell">
            <div class="screen">
                <div class="screen-body">
                    <Header title={i18n.t('accounts:ledgerAuth.title')} showBack={false} />

                    <div class="screen-content u-items-center u-justify-center u-text-center">
                        <DeviceAnimation
                            icon={<LedgerIcon size={36} />}
                            color="var(--ledger)"
                            status={status === 'success' ? 'success' : status === 'error' ? 'error' : 'active'}
                            height={200}
                        />

                        <div class="u-flex-col u-gap-2">
                            <h2
                                class={
                                    status === 'success'
                                        ? 'u-text-lg u-role-primary u-color-success u-m-0'
                                        : 'u-text-lg u-role-primary u-color-1 u-m-0'
                                }
                            >
                                {status === 'success'
                                    ? i18n.t('accounts:ledgerAuth.connected', { name: deviceName })
                                    : i18n.t('accounts:ledgerAuth.connectPrompt')}
                            </h2>
                            <p class="u-lh-relaxed u-m-0 u-text-sm u-color-2">
                                {status === 'success'
                                    ? i18n.t('accounts:ledgerAuth.successDesc')
                                    : i18n.t('accounts:ledgerAuth.connectDesc')}
                            </p>
                        </div>

                        {status === 'waiting' && (
                            <div class="u-row-center u-gap-2 u-color-2 u-text-sm">
                                <Spinner size={16} />
                                {i18n.t('accounts:ledgerAuth.waiting')}
                            </div>
                        )}

                        {status === 'error' && <div class="inline-danger">{errorMsg}</div>}
                    </div>

                    {status !== 'waiting' && (
                        <div class="screen-footer">
                            {status === 'idle' && (
                                <Button variant="ledger" fullWidth onClick={() => void requestDevice()}>
                                    <LedgerIcon size={16} />
                                    {i18n.t('accounts:ledgerAuth.selectDevice')}
                                </Button>
                            )}
                            {status === 'success' && (
                                <Button
                                    variant="secondary"
                                    fullWidth
                                    onClick={() => void closeTabAndReturnToLedgerConnect()}
                                >
                                    {i18n.t('accounts:ledgerAuth.closeTab')}
                                </Button>
                            )}
                            {status === 'error' && (
                                <Button variant="ledger" fullWidth onClick={() => void requestDevice()}>
                                    <LedgerIcon size={16} />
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
