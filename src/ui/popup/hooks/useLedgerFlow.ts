/**
 * Popup React hook: useLedgerFlow.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
    fetchLedgerAccounts,
    getLedgerErrorCode,
    getLedgerCapabilities,
    isLedgerAppNotOpenError,
    isLedgerBusyError,
    isPolkadotAppOpen,
    listAuthorizedLedgerDevices,
    mapLedgerError,
    openLedgerAuthWindow,
} from '../../lib/ledger';
import type {
    LedgerAccountCandidate,
    LedgerCapabilities,
    LedgerConnectedDevice,
    PortfolioAccountEntry,
} from '../../../shared/types';
import { LEDGER_ERROR, type LedgerErrorCode } from '../../../shared/ledger-errors';
import { reduceLedgerIsAppOpenSuccess } from '../../../shared/ledger-is-app-open-flow';
import { computeKeyHint } from '../../../shared/ledger-utils';
import { sendMessage } from '../../lib/api';
import { catchDebug, debug, errDetail } from '../../../shared/logger';

const POLL_INTERVAL_MS = 1500;
const APP_PROBE_OK_COOLDOWN_MS = 1500;
const APP_PROBE_BUSY_COOLDOWN_MS = 4500;

function toSortedUniqueIndices(raw: string): number[] {
    const parsed = raw
        .split(/[,\s]+/)
        .map((chunk) => Number(chunk.trim()))
        .filter((value) => Number.isInteger(value) && value >= 0);
    return [...new Set(parsed)].sort((a, b) => a - b);
}

export function useLedgerFlow() {
    const isSidepanel = typeof document !== 'undefined' && document.documentElement.dataset.uiMode === 'sidepanel';
    const batchSize = isSidepanel ? 5 : 3;

    const [capabilities, setCapabilities] = useState<LedgerCapabilities | null>(null);
    const [devices, setDevices] = useState<LedgerConnectedDevice[]>([]);
    const [appOpen, setAppOpen] = useState(false);
    const [accounts, setAccounts] = useState<LedgerAccountCandidate[]>([]);
    const [selectedAddresses, setSelectedAddresses] = useState<Set<string>>(new Set());
    const [sequentialStart, setSequentialStart] = useState(0);
    const [sequentialCount, setSequentialCount] = useState(batchSize);
    const [byIndexInput, setByIndexInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [errorCode, setErrorCode] = useState<LedgerErrorCode | null>(null);
    const [accountLabels, setAccountLabels] = useState<Record<string, string>>({});
    const [deviceName, setDeviceName] = useState<string | undefined>(undefined);
    const [keyHint, setKeyHint] = useState<string | undefined>(undefined);
    const [balanceMap, setBalanceMap] = useState<Map<string, PortfolioAccountEntry>>(new Map());
    const [balancesLoading, setBalancesLoading] = useState(false);

    const devicePollInFlight = useRef(false);
    const appCheckInFlight = useRef(false);
    const mountedRef = useRef(true);
    const nextAppProbeAtRef = useRef(0);
    const actionEpochRef = useRef(0);
    const autoLoadFired = useRef(false);

    const resetError = useCallback(() => {
        setError('');
        setErrorCode(null);
    }, []);

    const applyLedgerError = useCallback((err: unknown): LedgerErrorCode | null => {
        const code = getLedgerErrorCode(err);
        setError(mapLedgerError(err));
        setErrorCode(code);

        switch (code) {
            case LEDGER_ERROR.APP_NOT_OPEN:
                setAppOpen(false);
                break;
            case LEDGER_ERROR.LOCKED:
                setAppOpen(false);
                break;
            case LEDGER_ERROR.DISCONNECTED:
                setDevices([]);
                setAppOpen(false);
                break;
            case LEDGER_ERROR.DEVICE_BUSY:
            case LEDGER_ERROR.TRANSPORT_LOCKED:
            case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
            case LEDGER_ERROR.USER_REJECTED:
            case LEDGER_ERROR.UNKNOWN:
            default:
                break;
        }

        return code;
    }, []);

    const refreshDevices = useCallback(async () => {
        if (devicePollInFlight.current) return;
        devicePollInFlight.current = true;
        try {
            const list = await listAuthorizedLedgerDevices();
            if (!mountedRef.current) return;
            setDevices(list);
            if (list.length === 0) {
                setError('');
                setErrorCode(null);
                setAppOpen(false);
                setAccounts([]);
                setSelectedAddresses(new Set());
                setSequentialStart(0);
            }
        } catch (err) {
            debug('[LedgerFlow]', 'listAuthorizedLedgerDevices failed', errDetail(err));
            if (!mountedRef.current) return;
            applyLedgerError(err);
        } finally {
            devicePollInFlight.current = false;
        }
    }, [applyLedgerError]);

    const authorizeDevice = useCallback(() => {
        resetError();
        void openLedgerAuthWindow();
    }, [resetError]);

    const checkAppOpen = useCallback(
        async (force = false) => {
            if (loading || appCheckInFlight.current || devices.length === 0) return;
            if (!force && Date.now() < nextAppProbeAtRef.current) return;
            appCheckInFlight.current = true;
            try {
                const result = await isPolkadotAppOpen();
                if (!mountedRef.current) return;
                const next = reduceLedgerIsAppOpenSuccess(result);
                setAppOpen(next.appOpen);
                if (next.appOpen) {
                    setError('');
                    setErrorCode(null);
                    nextAppProbeAtRef.current = Date.now() + APP_PROBE_OK_COOLDOWN_MS;
                } else {
                    setError(next.errorMessage);
                    setErrorCode(next.errorCode);
                }
            } catch (err) {
                debug('[LedgerFlow]', 'isPolkadotAppOpen failed', errDetail(err));
                if (!mountedRef.current) return;
                if (isLedgerBusyError(err)) {
                    nextAppProbeAtRef.current = Date.now() + APP_PROBE_BUSY_COOLDOWN_MS;
                    if (!force) {
                        // Keep previous app state and avoid noisy background errors.
                        return;
                    }
                }
                const code = applyLedgerError(err);
                if (code === LEDGER_ERROR.APP_NOT_OPEN || isLedgerAppNotOpenError(err)) {
                    setAppOpen(false);
                    return;
                }
            } finally {
                appCheckInFlight.current = false;
            }
        },
        [applyLedgerError, devices.length, loading],
    );

    const mergeAccounts = useCallback((incoming: LedgerAccountCandidate[]) => {
        setAccounts((prev) => {
            const byAddress = new Map(prev.map((item) => [item.address, item]));
            for (const item of incoming) {
                byAddress.set(item.address, item);
            }
            return Array.from(byAddress.values()).sort((a, b) => a.accountIndex - b.accountIndex);
        });
    }, []);

    const maybeSetKeyHint = useCallback((fetchedAccounts: LedgerAccountCandidate[]) => {
        if (fetchedAccounts.length === 0) return;
        setKeyHint((prev) => {
            if (prev) return prev;
            const minAccount = fetchedAccounts.reduce(
                (min, a) => (a.accountIndex < min.accountIndex ? a : min),
                fetchedAccounts[0],
            );
            return computeKeyHint(minAccount.publicKeyHex);
        });
    }, []);

    const loadMoreSequential = useCallback(async () => {
        if (devices.length === 0) {
            setError('Authorize Ledger device first.');
            setErrorCode(LEDGER_ERROR.DISCONNECTED);
            return;
        }
        if (!appOpen) {
            if (errorCode === LEDGER_ERROR.LOCKED) {
                setError(mapLedgerError({ code: LEDGER_ERROR.LOCKED }));
                setErrorCode(LEDGER_ERROR.LOCKED);
            } else {
                setError(mapLedgerError({ code: LEDGER_ERROR.APP_NOT_OPEN }));
                setErrorCode(LEDGER_ERROR.APP_NOT_OPEN);
            }
            return;
        }
        const requestEpoch = ++actionEpochRef.current;
        setLoading(true);
        resetError();
        try {
            const result = await fetchLedgerAccounts({
                mode: 'sequential',
                startAccountIndex: sequentialStart,
                count: sequentialCount,
                addressOffset: 0,
            });
            if (!mountedRef.current || requestEpoch !== actionEpochRef.current) return;
            setAppOpen(true);
            setError('');
            setErrorCode(null);
            if (result.deviceName) setDeviceName(result.deviceName);
            mergeAccounts(result.accounts);
            maybeSetKeyHint(result.accounts);
            setSequentialStart((prev) => prev + sequentialCount);
        } catch (err) {
            debug('[LedgerFlow]', 'fetchLedgerAccounts (sequential) failed', errDetail(err));
            if (!mountedRef.current || requestEpoch !== actionEpochRef.current) return;
            applyLedgerError(err);
        } finally {
            if (mountedRef.current && requestEpoch === actionEpochRef.current) {
                setLoading(false);
            }
        }
    }, [
        appOpen,
        applyLedgerError,
        devices.length,
        errorCode,
        maybeSetKeyHint,
        mergeAccounts,
        resetError,
        sequentialCount,
        sequentialStart,
    ]);

    const loadByIndex = useCallback(async () => {
        if (devices.length === 0) {
            setError('Authorize Ledger device first.');
            setErrorCode(LEDGER_ERROR.DISCONNECTED);
            return;
        }
        if (!appOpen) {
            if (errorCode === LEDGER_ERROR.LOCKED) {
                setError(mapLedgerError({ code: LEDGER_ERROR.LOCKED }));
                setErrorCode(LEDGER_ERROR.LOCKED);
            } else {
                setError(mapLedgerError({ code: LEDGER_ERROR.APP_NOT_OPEN }));
                setErrorCode(LEDGER_ERROR.APP_NOT_OPEN);
            }
            return;
        }
        const accountIndices = toSortedUniqueIndices(byIndexInput);
        if (accountIndices.length === 0) {
            setError('Enter at least one valid account index.');
            setErrorCode(null);
            return;
        }

        const requestEpoch = ++actionEpochRef.current;
        setLoading(true);
        resetError();
        try {
            const result = await fetchLedgerAccounts({
                mode: 'by_index',
                accountIndices,
                addressOffset: 0,
            });
            if (!mountedRef.current || requestEpoch !== actionEpochRef.current) return;
            setAppOpen(true);
            setError('');
            setErrorCode(null);
            if (result.deviceName) setDeviceName(result.deviceName);
            mergeAccounts(result.accounts);
            maybeSetKeyHint(result.accounts);
        } catch (err) {
            debug('[LedgerFlow]', 'fetchLedgerAccounts (by_index) failed', errDetail(err));
            if (!mountedRef.current || requestEpoch !== actionEpochRef.current) return;
            applyLedgerError(err);
        } finally {
            if (mountedRef.current && requestEpoch === actionEpochRef.current) {
                setLoading(false);
            }
        }
    }, [
        appOpen,
        applyLedgerError,
        byIndexInput,
        devices.length,
        errorCode,
        maybeSetKeyHint,
        mergeAccounts,
        resetError,
    ]);

    const toggleSelectedAddress = useCallback((address: string) => {
        setSelectedAddresses((prev) => {
            const next = new Set(prev);
            if (next.has(address)) next.delete(address);
            else next.add(address);
            return next;
        });
    }, []);

    const clearSelection = useCallback(() => {
        setSelectedAddresses(new Set());
    }, []);

    const renameAccount = useCallback((address: string, label: string) => {
        setAccountLabels((prev) => ({ ...prev, [address]: label }));
    }, []);

    const resetFlow = useCallback(() => {
        ++actionEpochRef.current;
        autoLoadFired.current = false;
        setAccounts([]);
        setSelectedAddresses(new Set());
        setSequentialStart(0);
        setByIndexInput('');
        setAccountLabels({});
        setDeviceName(undefined);
        setKeyHint(undefined);
        setBalanceMap(new Map());
        setError('');
        setErrorCode(null);
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        (async () => {
            try {
                const result = await getLedgerCapabilities();
                if (!mountedRef.current) return;
                setCapabilities(result);
                await refreshDevices();
            } catch (err) {
                debug('[LedgerFlow]', 'getLedgerCapabilities or initial refreshDevices failed', errDetail(err));
                if (!mountedRef.current) return;
                applyLedgerError(err);
            }
        })();

        return () => {
            mountedRef.current = false;
        };
    }, [applyLedgerError, refreshDevices]);

    useEffect(() => {
        const interval = setInterval(() => {
            if (loading) return;
            void refreshDevices();
        }, POLL_INTERVAL_MS);
        return () => clearInterval(interval);
    }, [loading, refreshDevices]);

    useEffect(() => {
        if (devices.length === 0 || loading) return;
        const interval = setInterval(() => {
            void checkAppOpen();
        }, POLL_INTERVAL_MS);
        return () => clearInterval(interval);
    }, [devices.length, loading, checkAppOpen]);

    useEffect(() => {
        if (appOpen && accounts.length === 0 && !loading && !autoLoadFired.current && devices.length > 0) {
            autoLoadFired.current = true;
            loadMoreSequential().catch(
                catchDebug('[LedgerFlow]', 'auto loadMoreSequential failed', () => {
                    autoLoadFired.current = false;
                }),
            );
        }
        if (!appOpen) {
            autoLoadFired.current = false;
        }
    }, [appOpen, accounts.length, loading, devices.length, loadMoreSequential]);

    const selectedAccounts = useMemo(
        () => accounts.filter((account) => selectedAddresses.has(account.address)),
        [accounts, selectedAddresses],
    );

    const accountsKey = useMemo(
        () =>
            accounts
                .map((a) => a.address)
                .sort()
                .join(','),
        [accounts],
    );

    useEffect(() => {
        if (accounts.length === 0) return;
        let cancelled = false;
        const addresses = accounts.map((a) => a.address);
        setBalancesLoading(true);
        sendMessage('get_portfolio_aggregate', { addresses })
            .then((result) => {
                if (cancelled) return;
                setBalanceMap((prev) => {
                    const next = new Map(prev);
                    for (const entry of result.accounts) {
                        next.set(entry.address, entry);
                    }
                    return next;
                });
            })
            .catch(catchDebug('[LedgerFlow]', 'get_portfolio_aggregate failed'))
            .finally(() => {
                if (!cancelled) setBalancesLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [accountsKey]);

    return {
        capabilities,
        devices,
        deviceName,
        keyHint,
        appOpen,
        accounts,
        selectedAccounts,
        selectedAddresses,
        sequentialCount,
        batchSize,
        byIndexInput,
        loading,
        error,
        errorCode,
        accountLabels,
        balanceMap,
        balancesLoading,
        setSequentialCount,
        setByIndexInput,
        resetError,
        refreshDevices,
        authorizeDevice,
        checkAppOpen,
        loadMoreSequential,
        loadByIndex,
        toggleSelectedAddress,
        clearSelection,
        renameAccount,
        resetFlow,
    };
}
