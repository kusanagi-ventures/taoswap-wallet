/**
 * Popup screen: DevAccounts.
 */
import { useState } from 'preact/hooks';
import { walletState, updateState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { Header } from '../../components/Header';
import { ErrorSheet } from '../../components/ErrorSheet';
import { Checkbox, Identicon } from '../../components/ui';
import { SurfaceButton } from '../../components/SurfaceButton';
import { truncateMiddle } from '../../lib/format';
import { DEV_ACCOUNTS } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function DevAccounts() {
    const { t } = useTranslation('settings');
    const state = walletState.value;
    const enabledDevAccounts = new Set(state.enabledDevAccounts ?? []);
    const [loadingName, setLoadingName] = useState<string | null>(null);
    const [error, setError] = useState('');

    const handleToggle = async (name: string, enabled: boolean) => {
        setLoadingName(name);
        try {
            const newState = await sendMessage('toggle_dev_account', { name, enabled });
            updateState(newState);
        } catch (err) {
            debug('[DevAccounts]', 'toggle dev account failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoadingName(null);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('devAccounts.title')} />
            <div class="screen-content">
                <div class="option-desc">{t('devAccounts.description')}</div>
                <div class="u-flex-col u-gap-2">
                    {DEV_ACCOUNTS.map((acc) => {
                        const checked = enabledDevAccounts.has(acc.name);
                        const isLoading = loadingName === acc.name;
                        return (
                            <SurfaceButton
                                key={acc.name}
                                surface="row"
                                selected={checked}
                                selectedTone="warning"
                                aria-pressed={checked}
                                disabled={isLoading}
                                onClick={() => {
                                    void handleToggle(acc.name, !checked);
                                }}
                                class="u-py-2 u-px-3 u-flex u-items-center u-gap-2 u-r-sm u-w-full u-text-left"
                                style={{
                                    opacity: isLoading ? 0.6 : 1,
                                    cursor: isLoading ? 'default' : 'pointer',
                                }}
                            >
                                <Identicon address={acc.address} size={24} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label u-text-sm">{acc.label}</div>
                                    <div class="option-desc truncate u-text-xs">{truncateMiddle(acc.address)}</div>
                                </div>
                                <Checkbox checked={checked} color={checked ? 'var(--warning)' : undefined} />
                            </SurfaceButton>
                        );
                    })}
                </div>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
