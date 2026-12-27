/**
 * Popup screen: ProxyImport — unified import for proxy and pure proxy.
 */
import { useEffect, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { pop, swap } from '../../lib/navigate';
import { useIsMounted } from '../../lib/useIsMounted';
import { sendMessage } from '../../lib/api';
import { walletState, selectedProxyDetailId, proxyImportPrefilledReal, proxyImportLockedMode } from '../../lib/store';
import { ErrorSheet } from '../../components/ErrorSheet';
import { AlertSheet } from '../../components/AlertSheet';
import { isValidSS58Address } from '../../../shared/identity';
import { WALLET_MANAGED_PURE_PROXY_TYPE } from '../../../domain/proxy';
import { BITTENSOR_SS58_PREFIX } from '../../../shared/constants';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { truncateMiddle, formatAmount } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { Header } from '../../components/Header';
import { Button, Badge, Identicon, Input, Checkbox, AccountListItem } from '../../components/ui';
import { AccountsIcon, CheckIcon, CrossIcon } from '../../components/icons';
import { SegmentedControl } from '../../components/SegmentedControl';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { AddressPickerButton } from '../../components/AddressPickerButton';
import { AddressField } from '../../components/AddressField';
import { BottomSheet } from '../../components/BottomSheet';
import { PickerDisplay, PickerTrigger } from '../../components/SurfaceButton';
import { getAllProxyRelationships } from '../../../domain/proxy';
import { hasCapability } from '../../../domain/capabilities';
import { isPureProxy, isWatchOnly, KIND } from '../../../shared/types';
import type { VaultAccountPublicInfo } from '../../../shared/types';
import { filterIntegerInput } from '../../lib/input-filters';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

type ImportMode = 'proxy' | 'pure';

interface FoundProxy {
    delegate: string;
    proxyType: string;
    delay: number;
}

export function ProxyImport() {
    const isMounted = useIsMounted();
    const { t } = useTranslation('accounts');

    const MODE_OPTIONS = [
        { value: 'proxy' as ImportMode, label: t('proxy.import.modeProxy') },
        { value: 'pure' as ImportMode, label: t('proxy.import.modePure') },
    ] as const;
    const [mode, setMode] = useState<ImportMode>('proxy');
    const [modeLocked, setModeLocked] = useState(false);

    // -- Shared --
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [loading, setLoading] = useState(false);
    const [searching, setSearching] = useState(false);

    // -- Proxy mode --
    const [selectedDelegate, setSelectedDelegate] = useState<VaultAccountPublicInfo | null>(null);
    const [realAddress, setRealAddress] = useState('');
    const [foundProxies, setFoundProxies] = useState<FoundProxy[]>([]);
    const [selectedTypes, setSelectedTypes] = useState<Set<string>>(new Set());
    const [showDelegatePicker, setShowDelegatePicker] = useState(false);
    const [delegateBalance, setDelegateBalance] = useState<number | null>(null);
    const [realBalance, setRealBalance] = useState<number | null>(null);

    // -- Pure proxy mode --
    const [pureAddress, setPureAddress] = useState('');
    const [foundControllers, setFoundControllers] = useState<FoundProxy[]>([]);
    const [metaSpawner, setMetaSpawner] = useState('');
    const [metaProxyType, setMetaProxyType] = useState('');
    const [metaSpawnerIndex, setMetaSpawnerIndex] = useState('0');
    const [metaCreationHeight, setMetaCreationHeight] = useState('');
    const [metaCreationExtIdx, setMetaCreationExtIdx] = useState('');
    const [pureLabel, setPureLabel] = useState('');
    const [verifyStatus, setVerifyStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');

    useEffect(() => {
        const prefilled = proxyImportPrefilledReal.value;
        if (prefilled) {
            setRealAddress(prefilled);
            proxyImportPrefilledReal.value = '';
        }
        const lockedMode = proxyImportLockedMode.value;
        if (lockedMode) {
            setMode(lockedMode);
            setModeLocked(true);
            proxyImportLockedMode.value = null;
        }
    }, []);

    const state = walletState.value;
    const accounts = state?.accounts ?? [];
    const existingRels = getAllProxyRelationships(state?.proxyRelationships ?? []);
    const eligibleDelegates = accounts
        .filter((a) => hasCapability(a, 'can_be_proxy_delegate'))
        .sort((a, b) => a.label.localeCompare(b.label));

    const eligiblePureControllers = foundControllers.filter((c) =>
        accounts.some((a) => a.address === c.delegate && hasCapability(a, 'can_be_pure_controller')),
    );
    const hasEligibleController = eligiblePureControllers.length > 0;

    const resetProxyState = () => {
        setSelectedDelegate(null);
        setRealAddress('');
        setFoundProxies([]);
        setSelectedTypes(new Set());
        setDelegateBalance(null);
        setRealBalance(null);
    };

    const resetPureState = () => {
        setPureAddress('');
        setFoundControllers([]);
        setMetaSpawner('');
        setMetaProxyType('');
        setMetaSpawnerIndex('0');
        setMetaCreationHeight('');
        setMetaCreationExtIdx('');
        setPureLabel('');
        setVerifyStatus('idle');
    };

    const handleModeChange = (newMode: ImportMode) => {
        if (newMode === mode) return;
        setMode(newMode);
        setError('');
        setNotice('');
        if (newMode === 'proxy') resetPureState();
        else resetProxyState();
    };

    // -- Proxy mode: balance fetches --
    useEffect(() => {
        const addr = selectedDelegate?.address;
        if (!addr) {
            setDelegateBalance(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [addr] })
            .then((r) => {
                if (cancelled) return;
                const raw = r[addr];
                setDelegateBalance(raw != null ? Number(BigInt(raw)) / 1_000_000_000 : null);
            })
            .catch(
                catchDebug('[ProxyImport]', 'get_account_balances for delegate failed', () => {
                    if (!cancelled) setDelegateBalance(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [selectedDelegate?.address]);

    const trimmedReal = realAddress.trim();
    const validReal = isValidSS58Address(trimmedReal);
    const realSameAsDelegate = selectedDelegate && trimmedReal === selectedDelegate.address;
    const matchedRealAccount = validReal ? accounts.find((a) => a.address === trimmedReal) : undefined;
    useEffect(() => {
        if (!validReal || realSameAsDelegate) {
            setRealBalance(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [trimmedReal] })
            .then((r) => {
                if (cancelled) return;
                const raw = r[trimmedReal];
                setRealBalance(raw != null ? Number(BigInt(raw)) / 1_000_000_000 : null);
            })
            .catch(
                catchDebug('[ProxyImport]', 'get_account_balances for real failed', () => {
                    if (!cancelled) setRealBalance(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [trimmedReal, validReal]);

    // -- Pure proxy mode: derived address --
    const trimmedPure = pureAddress.trim();
    const validPure = isValidSS58Address(trimmedPure);
    const normalizedPure = validPure ? encodeAddress(decodeAddress(trimmedPure), BITTENSOR_SS58_PREFIX) : '';
    const alreadyImported = validPure && accounts.some((a) => a.address === normalizedPure && isPureProxy(a));
    const conflictingAccount = validPure
        ? accounts.find((a) => a.address === normalizedPure && !isPureProxy(a) && !isWatchOnly(a))
        : undefined;

    // -- Handlers --

    const handleProxySearch = async () => {
        if (!selectedDelegate || !validReal) return;
        setSearching(true);
        setNotice('');
        setFoundProxies([]);
        setSelectedTypes(new Set());
        try {
            const result = await sendMessage('query_chain_proxies', {
                delegateAddress: selectedDelegate.address,
                realAddress: trimmedReal,
            });
            setFoundProxies(result.proxies);
            if (result.proxies.length === 0) setNotice(t('proxy.import.noProxyResults'));
        } catch (err) {
            debug('[ProxyImport]', 'query_chain_proxies (proxy search) failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setSearching(false);
        }
    };

    const toggleProxyType = (key: string) => {
        setSelectedTypes((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const handleProxyImport = async () => {
        if (!selectedDelegate || selectedTypes.size === 0) return;
        setLoading(true);
        try {
            for (const proxy of foundProxies) {
                const key = `${proxy.proxyType}:${proxy.delay}`;
                if (!selectedTypes.has(key)) continue;
                const isDup = existingRels.some(
                    (r) =>
                        r.kind === KIND.proxy &&
                        r.delegateAddress === selectedDelegate.address &&
                        r.realAddress === trimmedReal &&
                        r.proxyType === proxy.proxyType &&
                        r.delay === proxy.delay,
                );
                if (isDup) continue;
                const newState = await sendMessage('add_proxy_relationship', {
                    delegateAddress: selectedDelegate.address,
                    realAddress: trimmedReal,
                    proxyType: proxy.proxyType,
                    delay: proxy.delay,
                });
                walletState.value = newState;
            }
            try {
                const verified = await sendMessage('verify_proxy_relationships');
                walletState.value = verified;
            } catch (err) {
                debug('[ProxyImport]', 'verify_proxy_relationships after proxy import failed', errDetail(err));
            }
            if (!isMounted()) return;
            const realInWallet = accounts.some((a) => a.address === trimmedReal);
            if (realInWallet) {
                selectedProxyDetailId.value = trimmedReal;
                swap('proxy-details');
            } else {
                pop();
            }
        } catch (err) {
            debug('[ProxyImport]', 'add_proxy_relationship / proxy import failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const handlePureSearch = async () => {
        if (!validPure || alreadyImported || !!conflictingAccount) return;
        setSearching(true);
        setNotice('');
        setFoundControllers([]);
        setMetaSpawner('');
        setMetaProxyType('');
        setMetaSpawnerIndex('0');
        setMetaCreationHeight('');
        setMetaCreationExtIdx('');
        setVerifyStatus('idle');
        try {
            const result = await sendMessage('query_chain_proxies', { realAddress: trimmedPure });
            setFoundControllers(result.proxies);
            if (result.proxies.length === 0) {
                setNotice(t('proxy.import.noPureResults'));
            } else {
                const firstWalletMatch = result.proxies.find((p) =>
                    accounts.some((a) => a.address === p.delegate && hasCapability(a, 'can_be_pure_controller')),
                );
                setMetaProxyType(firstWalletMatch?.proxyType ?? result.proxies[0].proxyType);
            }
        } catch (err) {
            debug('[ProxyImport]', 'query_chain_proxies (pure search) failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setSearching(false);
        }
    };

    const canVerify =
        hasEligibleController &&
        metaSpawner.trim().length > 0 &&
        metaProxyType.trim().length > 0 &&
        metaCreationHeight.trim().length > 0 &&
        metaCreationExtIdx.trim().length > 0;

    const handleVerify = async () => {
        if (!canVerify) return;
        setVerifyStatus('checking');
        try {
            const result = await sendMessage('verify_pure_proxy_meta', {
                pureProxyAddress: trimmedPure,
                spawner: metaSpawner.trim(),
                proxyType: metaProxyType.trim(),
                spawnerIndex: parseInt(metaSpawnerIndex, 10) || 0,
                creationHeight: parseInt(metaCreationHeight, 10) || 0,
                creationExtrinsicIndex: parseInt(metaCreationExtIdx, 10) || 0,
            });
            setVerifyStatus(result.valid ? 'valid' : 'invalid');
            if (!result.valid) {
                setError(t('proxy.import.verifyFailed', { address: truncateMiddle(result.derivedAddress, 10, 8) }));
            }
        } catch (err) {
            debug('[ProxyImport]', 'verify_pure_proxy_meta failed', errDetail(err));
            setVerifyStatus('invalid');
            setError((err as Error).message);
        }
    };

    const handlePureImport = async () => {
        if (!hasEligibleController || verifyStatus !== 'valid') return;
        setLoading(true);
        try {
            const controllers = eligiblePureControllers.map((c) => ({
                controllerAddress: c.delegate,
                proxyType: c.proxyType,
                delay: c.delay,
            }));

            const hasAnyType = controllers.some((c) => c.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE);
            if (!hasAnyType) {
                setError(t('proxy.import.pureNoAnyError', { type: WALLET_MANAGED_PURE_PROXY_TYPE }));
                setLoading(false);
                return;
            }

            const newState = await sendMessage('import_pure_proxy', {
                pureProxyAddress: trimmedPure,
                controllers,
                meta: {
                    spawner: metaSpawner.trim(),
                    proxyType: metaProxyType.trim() || 'Any',
                    spawnerIndex: parseInt(metaSpawnerIndex, 10) || 0,
                    creationHeight: parseInt(metaCreationHeight, 10) || 0,
                    creationExtrinsicIndex: parseInt(metaCreationExtIdx, 10) || 0,
                },
                label: pureLabel.trim() || undefined,
            });
            walletState.value = newState;
            if (!isMounted()) return;
            selectedProxyDetailId.value = normalizedPure;
            swap('pure-proxy-details');
        } catch (err) {
            debug('[ProxyImport]', 'import_pure_proxy failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    // -- Render --
    return (
        <div class="screen-body">
            <Header title={t('proxy.import.screenTitle')} onBack={() => pop()} />
            <div class="screen-content">
                {!modeLocked && <SegmentedControl options={MODE_OPTIONS} value={mode} onChange={handleModeChange} />}

                {mode === 'proxy' ? renderProxyMode() : renderPureMode()}
            </div>

            {mode === 'proxy' && foundProxies.length > 0 && (
                <div class="screen-footer">
                    <Button
                        variant="primary"
                        fullWidth
                        disabled={selectedTypes.size === 0 || loading}
                        onClick={handleProxyImport}
                    >
                        {loading
                            ? t('proxy.import.importingButton')
                            : t('proxy.import.importButton', { count: selectedTypes.size })}
                    </Button>
                </div>
            )}

            {mode === 'pure' && foundControllers.length > 0 && hasEligibleController && (
                <div class="screen-footer">
                    <Button
                        variant="primary"
                        fullWidth
                        disabled={verifyStatus !== 'valid' || loading}
                        onClick={handlePureImport}
                    >
                        {loading
                            ? t('proxy.import.importingButton')
                            : t('proxy.import.addProxyButton', { count: eligiblePureControllers.length })}
                    </Button>
                </div>
            )}

            {mode === 'proxy' &&
                createPortal(
                    <BottomSheet
                        open={showDelegatePicker}
                        onClose={() => setShowDelegatePicker(false)}
                        title={t('proxy.import.selectDelegateTitle')}
                    >
                        <div class="u-flex-col u-gap-2">
                            {eligibleDelegates.map((acct) => (
                                <AccountListItem
                                    key={acct.address}
                                    account={acct}
                                    proxyRelationships={state?.proxyRelationships ?? []}
                                    onClick={() => {
                                        setSelectedDelegate(acct);
                                        setShowDelegatePicker(false);
                                        setFoundProxies([]);
                                        setSelectedTypes(new Set());
                                    }}
                                />
                            ))}
                        </div>
                    </BottomSheet>,
                    document.body,
                )}

            <AlertSheet
                open={!!notice}
                onClose={() => setNotice('')}
                tone="info"
                title={t('proxy.import.noResultsTitle')}
                description={notice}
                actions={[{ label: t('proxy.import.ok'), variant: 'secondary', onClick: () => setNotice('') }]}
            />
            <ErrorSheet error={error} onClose={() => setError('')} title={t('proxy.import.failedTitle')} />
        </div>
    );

    function renderProxyMode() {
        return (
            <>
                <div>
                    <label class="form-label">{t('proxy.import.realAddressLabel')}</label>
                    <div class="description-text">{t('proxy.import.realAddressDescription')}</div>
                    {validReal && !realSameAsDelegate ? (
                        <PickerDisplay surface="control">
                            <Identicon address={trimmedReal} size={28} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label truncate">
                                    {matchedRealAccount ? matchedRealAccount.label : truncateMiddle(trimmedReal, 10, 8)}
                                </div>
                                <TruncatedAddress address={trimmedReal} class="account-address" />
                            </div>
                            <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
                                {realBalance !== null ? (
                                    `${formatAmount(realBalance)} TAO`
                                ) : (
                                    <>
                                        <BalanceSpinner /> TAO
                                    </>
                                )}
                            </div>
                            <AddressPickerButton
                                onSelect={(addr) => setRealAddress(addr)}
                                filter={(a) => !isPureProxy(a)}
                            />
                            <button
                                type="button"
                                class="u-flex-center u-flex-shrink-0"
                                aria-label="Clear real account"
                                onClick={() => setRealAddress('')}
                            >
                                <CrossIcon size={16} />
                            </button>
                        </PickerDisplay>
                    ) : (
                        <>
                            <Input
                                placeholder={t('proxy.import.realAddressPlaceholder')}
                                value={realAddress}
                                onInput={(e) => setRealAddress((e.target as HTMLInputElement).value)}
                                inputClass="mono u-text-xs"
                                suffix={
                                    <AddressPickerButton
                                        onSelect={(addr) => setRealAddress(addr)}
                                        filter={(a) => !isPureProxy(a)}
                                    />
                                }
                            />
                            {trimmedReal.length > 0 && (
                                <div class="proxy-validation-hint">
                                    {realSameAsDelegate ? (
                                        <>
                                            <CrossIcon />
                                            <span class="u-color-danger">{t('proxy.import.realSameAsDelegate')}</span>
                                        </>
                                    ) : (
                                        <>
                                            <CrossIcon />
                                            <span class="u-color-danger">{t('proxy.import.invalidAddress')}</span>
                                        </>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </div>

                <div>
                    <label class="form-label">{t('proxy.import.delegateLabel')}</label>
                    <div class="description-text">{t('proxy.import.delegateDescription')}</div>
                    <PickerTrigger surface="control" type="button" onClick={() => setShowDelegatePicker(true)}>
                        {selectedDelegate ? (
                            <>
                                <Identicon address={selectedDelegate.address} size={28} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="account-label truncate">{selectedDelegate.label}</div>
                                    <TruncatedAddress address={selectedDelegate.address} class="account-address" />
                                </div>
                                <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center">
                                    {delegateBalance !== null ? (
                                        `${formatAmount(delegateBalance)} TAO`
                                    ) : (
                                        <>
                                            <BalanceSpinner /> TAO
                                        </>
                                    )}
                                </div>
                            </>
                        ) : (
                            <span class="u-flex-1 u-color-3 u-text-sm">{t('proxy.import.selectPlaceholder')}</span>
                        )}
                        <AccountsIcon size={16} color="var(--text-3)" class="u-flex-shrink-0" />
                    </PickerTrigger>
                </div>

                <Button
                    variant="secondary"
                    fullWidth
                    disabled={!validReal || !selectedDelegate || searching || !!realSameAsDelegate}
                    onClick={handleProxySearch}
                >
                    {searching ? t('proxy.import.searchingButton') : t('proxy.import.searchButton')}
                </Button>

                {foundProxies.length > 0 && (
                    <div class="u-flex-col u-gap-2">
                        <div class="detail-section-header">
                            {t('proxy.import.foundProxyRelationships', { count: foundProxies.length })}
                        </div>
                        {foundProxies.map((proxy) => {
                            const key = `${proxy.proxyType}:${proxy.delay}`;
                            const selected = selectedTypes.has(key);
                            const isDup = existingRels.some(
                                (r) =>
                                    r.kind === KIND.proxy &&
                                    r.delegateAddress === selectedDelegate?.address &&
                                    r.realAddress === trimmedReal &&
                                    r.proxyType === proxy.proxyType &&
                                    r.delay === proxy.delay,
                            );
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    disabled={isDup}
                                    aria-pressed={isDup ? undefined : selected}
                                    onClick={() => !isDup && toggleProxyType(key)}
                                    class={`proxy-import-type-row u-flex u-items-center u-justify-between u-gap-3 u-px-3 u-py-2 u-r-md u-w-full u-text-left u-color-1${selected ? ' proxy-import-type-row--selected' : ''}${isDup ? ' proxy-import-type-row--disabled' : ' u-cursor-pointer'}`}
                                >
                                    <div class="u-flex u-items-center u-gap-2 u-flex-1 u-min-w-0">
                                        <span class="account-label">
                                            {t('proxy.import.typeLabel', { type: proxy.proxyType })}
                                        </span>
                                        {proxy.delay > 0 && (
                                            <span class="u-text-xs u-color-3">
                                                {t('proxy.import.delayBlocksSuffix', { count: proxy.delay })}
                                            </span>
                                        )}
                                    </div>
                                    {isDup ? (
                                        <Badge variant="success">{t('proxy.import.importedBadge')}</Badge>
                                    ) : (
                                        <Checkbox checked={selected} color="var(--proxy)" />
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}
            </>
        );
    }

    function renderPureMode() {
        const pureIsWatchOnly = validPure && accounts.some((a) => a.address === normalizedPure && isWatchOnly(a));

        return (
            <>
                <div>
                    <label class="form-label">{t('proxy.import.pureAddressLabel')}</label>
                    <div class="description-text">{t('proxy.import.pureAddressDescription')}</div>
                    <AddressField
                        value={pureAddress}
                        onInput={setPureAddress}
                        pickerFilter={isWatchOnly}
                        onReset={() => {
                            setFoundControllers([]);
                            setMetaSpawner('');
                            setMetaProxyType('');
                            setMetaSpawnerIndex('0');
                            setMetaCreationHeight('');
                            setMetaCreationExtIdx('');
                            setVerifyStatus('idle');
                        }}
                        error={
                            alreadyImported
                                ? t('proxy.import.alreadyImported')
                                : conflictingAccount
                                  ? t('proxy.import.addressAlreadyInWallet', { label: conflictingAccount.label })
                                  : undefined
                        }
                        showBalance
                        badge={
                            pureIsWatchOnly ? <Badge variant="watch">{t('proxy.import.watchBadge')}</Badge> : undefined
                        }
                    >
                        {pureIsWatchOnly && (
                            <div class="u-text-xs u-color-info u-py-1">{t('proxy.import.watchUpgradeHint')}</div>
                        )}
                    </AddressField>
                </div>

                <Button
                    variant="secondary"
                    fullWidth
                    disabled={!validPure || searching || !!alreadyImported || !!conflictingAccount}
                    onClick={handlePureSearch}
                >
                    {searching ? t('proxy.import.searchingButton') : t('proxy.import.searchButton')}
                </Button>

                {foundControllers.length > 0 && (
                    <div class="u-flex-col u-gap-2">
                        <div class="detail-section-header">
                            {t('proxy.import.foundControllersHeader', { count: foundControllers.length })}
                        </div>
                        {foundControllers.map((ctrl) => {
                            const key = `${ctrl.delegate}:${ctrl.proxyType}:${ctrl.delay}`;
                            const walletAccount = accounts.find(
                                (a: VaultAccountPublicInfo) =>
                                    a.address === ctrl.delegate && hasCapability(a, 'can_be_pure_controller'),
                            );
                            const inWallet = !!walletAccount;
                            return (
                                <div key={key} class="controller-card">
                                    <div class="u-flex u-items-center u-gap-2 u-flex-1 u-min-w-0">
                                        <Identicon address={ctrl.delegate} size={24} />
                                        <div class="u-flex-1 u-min-w-0">
                                            <div class="account-label truncate">
                                                {walletAccount
                                                    ? walletAccount.label
                                                    : truncateMiddle(ctrl.delegate, 8, 6)}
                                            </div>
                                            <div class="u-text-xs u-color-3">
                                                {ctrl.proxyType}
                                                {ctrl.delay > 0
                                                    ? ` ${t('proxy.import.delayBlocksSuffix', { count: ctrl.delay })}`
                                                    : ''}
                                            </div>
                                        </div>
                                    </div>
                                    {inWallet ? (
                                        <Badge variant="success">{t('proxy.import.delegateInWalletBadge')}</Badge>
                                    ) : (
                                        <Badge variant="watch">{t('proxy.import.delegateExternalBadge')}</Badge>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}

                {foundControllers.length > 0 && hasEligibleController && (
                    <>
                        <div class="detail-section-header">{t('proxy.import.metadataTitle')}</div>

                        <AddressField
                            label={t('proxy.import.spawnerLabel')}
                            value={metaSpawner}
                            onInput={(v) => {
                                setMetaSpawner(v);
                                setVerifyStatus('idle');
                            }}
                        />

                        <Input
                            label={t('proxy.import.proxyTypeLabel')}
                            placeholder={t('proxy.import.proxyTypePlaceholder')}
                            value={metaProxyType}
                            onInput={(e) => {
                                setMetaProxyType((e.target as HTMLInputElement).value);
                                setVerifyStatus('idle');
                            }}
                        />

                        <Input
                            label={t('proxy.import.spawnerIndexLabel')}
                            inputMode="numeric"
                            value={metaSpawnerIndex}
                            onInput={(e: Event) => {
                                filterIntegerInput(e, setMetaSpawnerIndex);
                                setVerifyStatus('idle');
                            }}
                        />

                        <Input
                            label={t('proxy.import.creationHeightLabel')}
                            inputMode="numeric"
                            value={metaCreationHeight}
                            onInput={(e: Event) => {
                                filterIntegerInput(e, setMetaCreationHeight);
                                setVerifyStatus('idle');
                            }}
                        />

                        <Input
                            label={t('proxy.import.extrinsicIndexLabel')}
                            inputMode="numeric"
                            value={metaCreationExtIdx}
                            onInput={(e: Event) => {
                                filterIntegerInput(e, setMetaCreationExtIdx);
                                setVerifyStatus('idle');
                            }}
                        />

                        <Button
                            variant="secondary"
                            fullWidth
                            disabled={!canVerify || verifyStatus === 'checking'}
                            onClick={handleVerify}
                        >
                            {verifyStatus === 'checking' ? (
                                t('proxy.import.verifyingButton')
                            ) : verifyStatus === 'valid' ? (
                                <span class="u-flex u-items-center u-justify-center u-gap-2">
                                    <CheckIcon /> {t('proxy.import.verifiedLabel')}
                                </span>
                            ) : (
                                t('proxy.import.verifyButton')
                            )}
                        </Button>

                        <Input
                            label={t('proxy.import.labelFieldLabel')}
                            placeholder={t('proxy.import.labelPlaceholder')}
                            value={pureLabel}
                            onInput={(e) => setPureLabel((e.target as HTMLInputElement).value)}
                        />
                    </>
                )}
            </>
        );
    }
}
