/**
 * Popup screen: WatchAdd.
 */
import { useState } from 'preact/hooks';
import { pop } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { navigateToAccountByAddress } from '../../lib/account-navigation';
import { useIsMounted } from '../../lib/useIsMounted';
import { ErrorSheet } from '../../components/ErrorSheet';
import { isValidSS58Address } from '../../../shared/identity';
import { Header } from '../../components/Header';
import { Button, Input } from '../../components/ui';
import { AddressField } from '../../components/AddressField';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function WatchAdd() {
    const { t } = useTranslation('accounts');
    const isMounted = useIsMounted();
    const [address, setAddress] = useState('');
    const [label, setLabel] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const trimmed = address.trim();
    const valid = isValidSS58Address(trimmed);
    const isDuplicate = valid ? walletState.value.accounts.some((a) => a.address === trimmed) : false;
    const canSubmit = valid && !isDuplicate && !loading;

    const handleSubmit = async () => {
        if (!canSubmit) return;
        setLoading(true);
        try {
            const newState = await sendMessage('add_watch_only_account', {
                address: trimmed,
                label: label.trim() || undefined,
            });
            walletState.value = newState;
            if (isMounted()) navigateToAccountByAddress(newState.accounts, trimmed);
        } catch (err) {
            debug('[WatchAdd]', 'add watch-only account failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('watchAdd.watchOnlyTitle')} onBack={() => pop()} />
            <div class="screen-content">
                <AddressField
                    label={t('common:address')}
                    value={address}
                    onInput={setAddress}
                    showBalance
                    hidePicker
                    error={isDuplicate ? t('watchAdd.alreadyExists') : undefined}
                />

                <Input
                    label={t('watchAdd.accountNameLabel')}
                    placeholder={t('watchAdd.accountNamePlaceholder')}
                    value={label}
                    onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && canSubmit) handleSubmit();
                    }}
                />

                <p class="u-color-3 u-text-xs">{t('watchAdd.description')}</p>
            </div>
            <div class="screen-footer">
                <Button variant="primary" fullWidth disabled={!canSubmit} onClick={handleSubmit}>
                    {loading ? t('watchAdd.adding') : t('watchAdd.addButton')}
                </Button>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
