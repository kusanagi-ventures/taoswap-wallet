/**
 * Popup screen: Settings — Display Currency.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { Header } from '../../components/Header';
import { Input, OrbitSpinner } from '../../components/ui';
import { SearchIcon } from '../../components/icons';
import { sendMessage } from '../../lib/api';
import { walletState, updateState, portfolio, activeAccount, refreshPortfolioNow } from '../../lib/store';
import { getCurrencyDisplayName } from '../../../shared/utils';
import { DEFAULT_FIAT_CURRENCY } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { RadioGroup, RadioRow } from '../../components/SurfaceButton';

export function SettingsDisplayCurrency() {
    const { t } = useTranslation('settings');
    const [currencies, setCurrencies] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [saving, setSaving] = useState(false);
    const selectedRef = useRef<HTMLButtonElement>(null);

    const current = walletState.value.fiatCurrency;

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const list = await sendMessage('get_supported_currencies', undefined);
                if (!cancelled) setCurrencies(list);
            } catch (err) {
                debug('[SettingsCurrency]', 'get supported currencies failed', errDetail(err));
                if (!cancelled) setCurrencies([DEFAULT_FIAT_CURRENCY]);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!loading && selectedRef.current) {
            const el = selectedRef.current;
            const raf = requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
            return () => cancelAnimationFrame(raf);
        }
    }, [loading]);

    const query = search.trim().toLowerCase();
    const filtered = query
        ? currencies.filter((c) => c.includes(query) || getCurrencyDisplayName(c).toLowerCase().includes(query))
        : currencies;

    const selectCurrency = async (code: string) => {
        if (code === current || saving) return;
        setSaving(true);
        try {
            const state = await sendMessage('update_fiat_currency', { currency: code });
            updateState(state);
            if (portfolio.value) {
                portfolio.value = {
                    ...portfolio.value,
                    taoPriceInFiat: null,
                    fiatCurrency: state.fiatCurrency,
                };
            }
            const addr = activeAccount.value?.address;
            if (addr) {
                void refreshPortfolioNow(addr, { force: true });
            }
        } catch (err) {
            debug('[SettingsCurrency]', 'update fiat currency failed', errDetail(err));
            // keep current selection on error
        } finally {
            setSaving(false);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('currency.title')} />
            <div class="screen-content">
                <div class="u-mb-2">
                    <Input
                        placeholder={t('currency.searchPlaceholder')}
                        value={search}
                        onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
                        startIcon={<SearchIcon size={16} color="var(--text-3)" />}
                        inputClass="u-text-sm u-w-full"
                    />
                </div>

                {loading ? (
                    <div class="u-flex u-justify-center u-p-4">
                        <OrbitSpinner size={24} />
                    </div>
                ) : (
                    <RadioGroup class="list-group u-overflow-y-auto u-flex-1" aria-label={t('currency.title')}>
                        {filtered.length === 0 && (
                            <div class="option-desc u-text-center u-p-3">{t('currency.noResults')}</div>
                        )}
                        {filtered.map((code) => {
                            const isSelected = code === current;
                            return (
                                <RadioRow
                                    key={code}
                                    buttonRef={isSelected ? selectedRef : undefined}
                                    onClick={() => selectCurrency(code)}
                                    selected={isSelected}
                                    disabled={saving}
                                >
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="account-label">{getCurrencyDisplayName(code)}</div>
                                        <div class="option-desc">{code.toUpperCase()}</div>
                                    </div>
                                </RadioRow>
                            );
                        })}
                    </RadioGroup>
                )}
            </div>
        </div>
    );
}
