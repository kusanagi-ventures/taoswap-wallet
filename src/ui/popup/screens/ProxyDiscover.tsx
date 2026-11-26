/**
 * Popup screen: ProxyDiscover — scan wallet accounts for on-chain proxy relationships.
 */
import { useState, useEffect } from 'preact/hooks';
import { pop } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { navigateToAccount } from '../../lib/account-navigation';
import { Header } from '../../components/Header';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { OrbitSpinner, Badge, Identicon, Button, CopyButton } from '../../components/ui';
import { ErrorSheet } from '../../components/ErrorSheet';
import { ChevronRightIcon } from '../../components/icons';
import { isWatchOnly, isPureProxy } from '../../../shared/types';
import type { VaultAccountPublicInfo } from '../../../shared/types';
import { hasCapability } from '../../../domain/capabilities';
import { truncateMiddle } from '../../lib/format';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

interface FoundProxy {
    delegate: string;
    proxyType: string;
    delay: number;
}

interface EnrichedProxy extends FoundProxy {
    delegateAccount: VaultAccountPublicInfo | undefined;
    canImport: boolean;
    inWallet: boolean;
}

export function ProxyDiscover() {
    const { t } = useTranslation('accounts');
    const [scanning, setScanning] = useState(false);
    const [error, setError] = useState('');
    const [importing, setImporting] = useState(false);
    const [rawResults, setRawResults] = useState<Map<string, FoundProxy[]>>(new Map());

    const state = walletState.value;
    const accounts = state?.accounts ?? [];
    const existingRels = state?.proxyRelationships ?? [];
    const scannableAccounts = accounts.filter((a) => !isWatchOnly(a) && !isPureProxy(a));

    useEffect(() => {
        if (scannableAccounts.length === 0) return;
        setScanning(true);
        setError('');
        Promise.allSettled(
            scannableAccounts.map(async (acc) => ({
                address: acc.address,
                result: await sendMessage('query_chain_proxies', { realAddress: acc.address }),
            })),
        )
            .then((settled) => {
                const results = new Map<string, FoundProxy[]>();
                for (const s of settled) {
                    if (s.status === 'fulfilled' && s.value.result.proxies.length > 0) {
                        results.set(s.value.address, s.value.result.proxies);
                    }
                }
                setRawResults(results);
                if (results.size === 0 && settled.every((s) => s.status === 'rejected')) {
                    setError(t('proxy.discover.networkError'));
                }
            })
            .finally(() => setScanning(false));
    }, []);

    const handleImport = async (realAddress: string, proxy: FoundProxy) => {
        setImporting(true);
        try {
            const newState = await sendMessage('add_proxy_relationship', {
                delegateAddress: proxy.delegate,
                realAddress,
                proxyType: proxy.proxyType,
                delay: proxy.delay,
            });
            walletState.value = newState;
            try {
                walletState.value = await sendMessage('verify_proxy_relationships');
            } catch (err) {
                debug('[ProxyDiscover]', 'verify_proxy_relationships after import failed', errDetail(err));
            }
        } catch (err) {
            debug('[ProxyDiscover]', 'add_proxy_relationship on import failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setImporting(false);
        }
    };

    const isAlreadyImported = (realAddress: string, proxy: FoundProxy) =>
        existingRels.some(
            (r) =>
                r.realAddress === realAddress &&
                r.delegateAddress === proxy.delegate &&
                r.proxyType === proxy.proxyType &&
                r.delay === proxy.delay,
        );

    const getDelegateState = (
        delegateAddress: string,
    ): {
        account: VaultAccountPublicInfo | undefined;
        canImport: boolean;
    } => {
        const account = accounts.find((a: VaultAccountPublicInfo) => a.address === delegateAddress);
        const canImport = !!account && hasCapability(account, 'can_be_proxy_delegate');
        return { account, canImport };
    };

    const filteredGroups: Array<{ address: string; label: string; proxies: EnrichedProxy[] }> = [];
    for (const [address, proxies] of rawResults) {
        const newProxies = proxies.filter((p) => !isAlreadyImported(address, p));
        if (newProxies.length === 0) continue;
        const acc = accounts.find((a: VaultAccountPublicInfo) => a.address === address);
        filteredGroups.push({
            address,
            label: acc?.label ?? truncateMiddle(address, 8, 6),
            proxies: newProxies.map((p) => {
                const { account, canImport } = getDelegateState(p.delegate);
                return { ...p, delegateAccount: account, canImport, inWallet: !!account };
            }),
        });
    }

    const hasExternal = filteredGroups.some((g) => g.proxies.some((p) => !p.inWallet));

    return (
        <div class="screen-body">
            <Header title={t('proxy.discover.screenTitle')} onBack={() => pop()} />
            <div class="screen-content">
                {scanning && (
                    <div class="u-flex-center u-flex-col u-gap-3" style={{ flex: 1, padding: 'var(--sp-8) 0' }}>
                        <OrbitSpinner size={72} />
                        <span class="u-text-sm u-color-3" style={{ animation: 'text-pulse 2s ease-in-out infinite' }}>
                            {t('proxy.discover.scanning', { count: scannableAccounts.length })}
                        </span>
                    </div>
                )}

                {!scanning && scannableAccounts.length === 0 && (
                    <div class="u-flex-center u-flex-col u-gap-3" style={{ flex: 1, padding: 'var(--sp-8) 0' }}>
                        <span class="u-text-sm u-color-3">{t('proxy.discover.noAccounts')}</span>
                    </div>
                )}

                {!scanning && scannableAccounts.length > 0 && filteredGroups.length === 0 && (
                    <div class="u-flex-center u-flex-col u-gap-3" style={{ flex: 1, padding: 'var(--sp-8) 0' }}>
                        <span class="u-text-sm u-color-3">{t('proxy.discover.noResults')}</span>
                    </div>
                )}

                {!scanning && hasExternal && (
                    <p class="u-text-sm u-color-3 u-px-3 u-mb-2">{t('proxy.discover.externalHint')}</p>
                )}

                {!scanning &&
                    filteredGroups.map((group) => {
                        const realAccount = accounts.find((a: VaultAccountPublicInfo) => a.address === group.address);
                        return (
                            <CollapsibleSection
                                key={group.address}
                                title={group.label}
                                count={group.proxies.length}
                                defaultExpanded
                                trailing={
                                    <Badge variant="pure">
                                        {t('proxy.discover.realAccountBadge')} <ChevronRightIcon size={12} />
                                    </Badge>
                                }
                                onTrailingClick={() => {
                                    if (realAccount) navigateToAccount(realAccount);
                                }}
                            >
                                {group.proxies.map((proxy) => {
                                    const key = `${group.address}:${proxy.delegate}:${proxy.proxyType}:${proxy.delay}`;
                                    return (
                                        <div key={key} class="controller-card">
                                            <div class="u-flex u-items-center u-gap-2 u-flex-1 u-min-w-0">
                                                <Identicon address={proxy.delegate} size={24} />
                                                <div class="u-flex-1 u-min-w-0">
                                                    <div class="account-label truncate">
                                                        {proxy.delegateAccount
                                                            ? proxy.delegateAccount.label
                                                            : truncateMiddle(proxy.delegate, 8, 6)}
                                                    </div>
                                                    <div class="u-text-xs u-color-3">
                                                        {t('proxy.discover.typeLabel', { type: proxy.proxyType })}{' '}
                                                        {t('proxy.discover.delayLabel', { count: proxy.delay })}
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="u-flex u-items-center u-gap-2">
                                                {proxy.inWallet && proxy.canImport && (
                                                    <>
                                                        <Badge variant="success">
                                                            {t('proxy.discover.inWalletBadge')}
                                                        </Badge>
                                                        <Button
                                                            variant="secondary"
                                                            size="sm"
                                                            disabled={importing}
                                                            onClick={() => handleImport(group.address, proxy)}
                                                        >
                                                            {importing
                                                                ? t('proxy.discover.importingButton')
                                                                : t('proxy.discover.importButton')}
                                                        </Button>
                                                    </>
                                                )}
                                                {proxy.inWallet && !proxy.canImport && (
                                                    <>
                                                        <Badge variant="success">
                                                            {t('proxy.discover.inWalletBadge')}
                                                        </Badge>
                                                        <span class="u-text-sm u-color-3">
                                                            {t('proxy.discover.cannotDelegate')}
                                                        </span>
                                                    </>
                                                )}
                                                {!proxy.inWallet && (
                                                    <>
                                                        <Badge variant="watch">
                                                            {t('proxy.discover.externalBadge')}
                                                        </Badge>
                                                        <CopyButton
                                                            text={proxy.delegate}
                                                            ariaLabel={t('common:copyDelegateAddress')}
                                                            size="sm"
                                                        />
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </CollapsibleSection>
                        );
                    })}
            </div>

            <ErrorSheet error={error} onClose={() => setError('')} title={t('proxy.discover.failedTitle')} />
        </div>
    );
}
