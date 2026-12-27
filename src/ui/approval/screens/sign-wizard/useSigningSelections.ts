import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ProxyRelationship, VaultAccountPublicInfo } from '../../../../shared/types';
import { KIND, isDeviceSigner, isLedger } from '../../../../shared/types';
import type {
    EligibleProxyRelationship,
    ProxySigningPlan,
    ProxyForPayload,
    PureProxyEntry,
} from '../../../../domain/proxy-signing-plan';
import { getActOnBehalfGroup, getExecuteViaDelegateGroup } from '../../../../domain/proxy-signing-plan';
import { sendMessage } from '../../../lib/api';
import { catchDebug } from '../../../../shared/logger';
import { raoToTaoString } from '../../../../shared/utils';
import type { MultisigSigningMode, WizardSelections } from './types';

function normalizeEligible(
    items: readonly (EligibleProxyRelationship | ProxyRelationship)[],
): EligibleProxyRelationship[] {
    if (items.length === 0) return [];
    if ('relationship' in items[0]) return items as EligibleProxyRelationship[];
    return (items as ProxyRelationship[]).map((r) => ({ relationship: r, canExecute: true }));
}

/** What was picked stays picked for as long as the plan, read again while the window is open, still offers it. */
function keepPick<T>(offered: readonly T[], idOf: (offer: T) => string, preset?: T): (picked: T | null) => T | null {
    return (picked) => offered.find((offer) => picked && idOf(offer) === idOf(picked)) ?? preset ?? null;
}

const executable = (offers: readonly EligibleProxyRelationship[]): ProxyRelationship[] =>
    offers.filter(({ canExecute }) => canExecute).map(({ relationship }) => relationship);
const relationshipId = ({ id }: ProxyRelationship) => id;
const pureProxyId = ({ relationshipId }: PureProxyEntry) => relationshipId;
const accountAddress = ({ address }: VaultAccountPublicInfo) => address;

function sortByAccountLabel(
    items: EligibleProxyRelationship[],
    accounts: readonly VaultAccountPublicInfo[],
    addressKey: 'delegateAddress' | 'realAddress',
): EligibleProxyRelationship[] {
    return [...items].sort((a, b) => {
        if (a.canExecute !== b.canExecute) return a.canExecute ? -1 : 1;
        const addrA = a.relationship[addressKey];
        const addrB = b.relationship[addressKey];
        const labelA = accounts.find((acc) => acc.address === addrA)?.label || addrA;
        const labelB = accounts.find((acc) => acc.address === addrB)?.label || addrB;
        return labelA.localeCompare(labelB);
    });
}

export function useSigningSelections(proxyPlan: ProxySigningPlan | null, accounts: VaultAccountPublicInfo[]) {
    // --- Pure proxy ---
    const eligiblePureProxies: PureProxyEntry[] =
        proxyPlan?.kind === KIND.pure
            ? proxyPlan.eligiblePureProxies
            : proxyPlan?.kind === 'pure_via_multisig'
              ? proxyPlan.eligiblePureProxies
              : [];
    const [selectedPureProxy, setSelectedPureProxy] = useState<PureProxyEntry | null>(null);

    // --- Multisig ---
    const isMultisigPlan = proxyPlan?.kind === KIND.multisig || proxyPlan?.kind === 'pure_via_multisig';
    const multisigEligibleSignatories: VaultAccountPublicInfo[] = isMultisigPlan ? proxyPlan!.eligibleSignatories : [];
    const [selectedSignatory, setSelectedSignatory] = useState<VaultAccountPublicInfo | null>(null);

    // MultisigSigningMode replaces 3 booleans (fix QA-3)
    const [multisigSigningMode, _setMultisigSigningMode] = useState<MultisigSigningMode>('signatory');
    const [selectedMultisigProxy, setSelectedMultisigProxy] = useState<ProxyRelationship | null>(null);

    const multisigPureProxies: PureProxyEntry[] = proxyPlan?.kind === KIND.multisig ? proxyPlan.pureProxies : [];
    const [selectedMultisigPureProxy, setSelectedMultisigPureProxy] = useState<PureProxyEntry | null>(null);

    const multisigOwnDelegates = sortByAccountLabel(
        normalizeEligible(proxyPlan?.kind === KIND.multisig ? proxyPlan.ownDelegates : []),
        accounts,
        'delegateAddress',
    );
    const bestOwnDelegate = proxyPlan?.kind === KIND.multisig ? proxyPlan.bestOwnDelegate : null;
    const [selectedMultisigDelegate, setSelectedMultisigDelegate] = useState<ProxyRelationship | null>(null);

    const multisigProxies = sortByAccountLabel(
        normalizeEligible(proxyPlan?.kind === KIND.multisig ? proxyPlan.proxies : []),
        accounts,
        'realAddress',
    );

    function setMultisigSigningMode(mode: MultisigSigningMode) {
        _setMultisigSigningMode(mode);
        if (mode !== 'proxy') setSelectedMultisigProxy(null);
        if (mode !== 'pure_proxy') setSelectedMultisigPureProxy(null);
        if (mode !== 'delegate') setSelectedMultisigDelegate(null);

        // Preselect defaults when activating a mode
        if (mode === 'proxy' && multisigProxies.length > 0) {
            const firstCapable = multisigProxies.find((r) => r.canExecute);
            setSelectedMultisigProxy(firstCapable?.relationship ?? null);
        }
        if (mode === 'pure_proxy' && multisigPureProxies.length > 0) {
            setSelectedMultisigPureProxy(multisigPureProxies[0]);
        }
        if (mode === 'delegate' && multisigOwnDelegates.length > 0) {
            const best = bestOwnDelegate
                ? multisigOwnDelegates.find(
                      (r) =>
                          r.canExecute &&
                          r.relationship.delegateAddress === bestOwnDelegate.delegateAddress &&
                          r.relationship.proxyType === bestOwnDelegate.proxyFor.proxyType,
                  )
                : undefined;
            const fallback = multisigOwnDelegates.find((r) => r.canExecute);
            setSelectedMultisigDelegate(best?.relationship ?? fallback?.relationship ?? null);
        }
    }

    // --- Real with delegates ---
    const executeViaDelegateGroup = useMemo(() => getExecuteViaDelegateGroup(proxyPlan), [proxyPlan]);
    const actOnBehalfGroup = useMemo(() => getActOnBehalfGroup(proxyPlan), [proxyPlan]);

    const realDelegates = sortByAccountLabel(
        normalizeEligible(executeViaDelegateGroup.allDelegates),
        accounts,
        'delegateAddress',
    );
    const multisigDelegates = executeViaDelegateGroup.multisigDelegates;
    const [realDelegateEnabled, setRealDelegateEnabled] = useState(false);
    const [selectedRealDelegate, setSelectedRealDelegate] = useState<ProxyRelationship | null>(null);
    const [selectedMultisigDelegateSignatory, setSelectedMultisigDelegateSignatory] =
        useState<VaultAccountPublicInfo | null>(null);

    const selectedMultisigDelegateEntry = useMemo(() => {
        if (!realDelegateEnabled || !selectedRealDelegate) return null;
        return multisigDelegates.find((d) => d.multisigAddress === selectedRealDelegate.delegateAddress) ?? null;
    }, [realDelegateEnabled, selectedRealDelegate, multisigDelegates]);

    // --- Delegate for reals ---
    const proxiedAccounts = sortByAccountLabel(
        normalizeEligible(actOnBehalfGroup.proxiedAccounts),
        accounts,
        'realAddress',
    );
    const proxiedAccountIds = proxiedAccounts.map((r) => r.relationship.id).join(',');
    const [delegateForRealEnabled, setDelegateForRealEnabled] = useState(false);
    const [selectedProxiedAccount, setSelectedProxiedAccount] = useState<ProxyRelationship | null>(null);

    // --- Stable dep hacks ---
    const pureEligibleIds = eligiblePureProxies.map((p) => p.relationshipId).join();
    const signatoryIds = multisigEligibleSignatories.map((s) => s.address).join();
    const realDelegateIds = realDelegates.map((r) => r.relationship.id).join();
    const multisigOfferIds = [
        ...executable([...multisigProxies, ...multisigOwnDelegates]).map(relationshipId),
        ...multisigPureProxies.map(pureProxyId),
    ].join();

    // --- Default value effects ---
    useEffect(() => {
        if (proxyPlan?.kind !== KIND.pure && proxyPlan?.kind !== 'pure_via_multisig') return;
        setSelectedPureProxy(keepPick(eligiblePureProxies, pureProxyId, eligiblePureProxies[0]));
    }, [proxyPlan?.kind, pureEligibleIds]);

    useEffect(() => {
        if (!isMultisigPlan) return;
        if (multisigEligibleSignatories.length > 0) {
            setSelectedSignatory(keepPick(multisigEligibleSignatories, accountAddress, multisigEligibleSignatories[0]));
        }
    }, [isMultisigPlan, signatoryIds]);

    useEffect(() => {
        if (realDelegates.length === 0 && multisigDelegates.length === 0) return;
        const bestDelegate = executeViaDelegateGroup.bestDelegate;
        const offered = executable(realDelegates);
        const best =
            bestDelegate &&
            offered.find(
                (r) =>
                    r.delegateAddress === bestDelegate.delegateAddress &&
                    r.proxyType === bestDelegate.proxyFor.proxyType &&
                    r.delay === bestDelegate.delay,
            );
        setSelectedRealDelegate(keepPick(offered, relationshipId, best ?? offered[0]));
    }, [realDelegateIds, executeViaDelegateGroup.bestDelegate, multisigDelegates.length]);

    useEffect(() => {
        if (realDelegates.length === 0 && multisigDelegates.length === 0) {
            setRealDelegateEnabled(false);
            setSelectedRealDelegate(null);
        }
    }, [realDelegates.length, multisigDelegates.length]);

    useEffect(() => {
        if (!selectedMultisigDelegateEntry) {
            setSelectedMultisigDelegateSignatory(null);
            return;
        }
        const eligible = selectedMultisigDelegateEntry.eligibleSignatories;
        setSelectedMultisigDelegateSignatory(
            keepPick(eligible, accountAddress, eligible.length === 1 ? eligible[0] : undefined),
        );
    }, [selectedMultisigDelegateEntry]);

    useEffect(() => {
        if (proxiedAccounts.length === 0) return;
        const bestProxied = actOnBehalfGroup.bestProxied;
        if (!bestProxied) return;
        const offered = executable(proxiedAccounts);
        const best = offered.find(
            (r) =>
                r.realAddress === bestProxied.realAddress &&
                r.proxyType === bestProxied.proxyType &&
                r.delay === bestProxied.delay,
        );
        setSelectedProxiedAccount(keepPick(offered, relationshipId, best ?? offered[0]));
    }, [proxiedAccountIds, actOnBehalfGroup.bestProxied]);

    useEffect(() => {
        if (proxiedAccounts.length === 0) {
            setDelegateForRealEnabled(false);
            setSelectedProxiedAccount(null);
        }
    }, [proxiedAccounts.length]);

    useEffect(() => {
        if (proxyPlan?.kind !== KIND.multisig) {
            _setMultisigSigningMode('signatory');
            setSelectedMultisigProxy(null);
            setSelectedMultisigPureProxy(null);
            setSelectedMultisigDelegate(null);
        }
    }, [proxyPlan?.kind]);

    useEffect(() => {
        const keep = <T>(
            offers: readonly T[],
            idOf: (offer: T) => string,
            set: (update: (picked: T | null) => T | null) => void,
        ) => (offers.length > 0 ? set(keepPick(offers, idOf, offers[0])) : _setMultisigSigningMode('signatory'));
        if (multisigSigningMode === 'proxy')
            keep(executable(multisigProxies), relationshipId, setSelectedMultisigProxy);
        if (multisigSigningMode === 'delegate')
            keep(executable(multisigOwnDelegates), relationshipId, setSelectedMultisigDelegate);
        if (multisigSigningMode === 'pure_proxy') keep(multisigPureProxies, pureProxyId, setSelectedMultisigPureProxy);
    }, [multisigSigningMode, multisigOfferIds]);

    // --- Balance fetching ---
    const [signatoryBalances, setSignatoryBalances] = useState<Map<string, string | null>>(new Map());
    useEffect(() => {
        if (!isMultisigPlan || multisigEligibleSignatories.length === 0) return;
        const addresses = multisigEligibleSignatories.map((s) => s.address);
        sendMessage('get_account_balances', { addresses })
            .then((result) => {
                const map = new Map<string, string | null>();
                for (const [addr, rao] of Object.entries(result)) {
                    map.set(addr, rao);
                }
                setSignatoryBalances(map);
            })
            .catch(catchDebug('[SigningSelections]', 'get_account_balances (multisig signatories) failed'));
    }, [isMultisigPlan, signatoryIds]);

    const [controllerBalanceRao, setControllerBalanceRao] = useState<string | null>(null);
    useEffect(() => {
        if (!proxyPlan || proxyPlan.kind !== KIND.pure) {
            setControllerBalanceRao(null);
            return;
        }
        const addr = proxyPlan.controllerAddress;
        sendMessage('get_account_balances', { addresses: [addr] })
            .then((r) => setControllerBalanceRao(r[addr] ?? null))
            .catch(
                catchDebug('[SigningSelections]', 'get_account_balances (controller) failed', () =>
                    setControllerBalanceRao(null),
                ),
            );
    }, [proxyPlan?.kind === KIND.pure ? (proxyPlan as { controllerAddress: string }).controllerAddress : null]);

    const multisigAddress = isMultisigPlan
        ? (proxyPlan as { multisigAddress: string }).multisigAddress
        : (selectedMultisigDelegateEntry?.multisigAddress ?? null);
    const [multisigBalanceRao, setMultisigBalanceRao] = useState<string | null>(null);
    useEffect(() => {
        if (!multisigAddress) {
            setMultisigBalanceRao(null);
            return;
        }
        sendMessage('get_account_balances', { addresses: [multisigAddress] })
            .then((r) => setMultisigBalanceRao(r[multisigAddress] ?? null))
            .catch(
                catchDebug('[SigningSelections]', 'get_account_balances (multisig) failed', () =>
                    setMultisigBalanceRao(null),
                ),
            );
    }, [multisigAddress]);

    useEffect(() => {
        if (!selectedMultisigDelegateEntry || selectedMultisigDelegateEntry.eligibleSignatories.length === 0) return;
        const addresses = selectedMultisigDelegateEntry.eligibleSignatories.map((s) => s.address);
        sendMessage('get_account_balances', { addresses })
            .then((result) => {
                setSignatoryBalances((prev) => {
                    const next = new Map(prev);
                    for (const [addr, rao] of Object.entries(result)) {
                        next.set(addr, rao);
                    }
                    return next;
                });
            })
            .catch(catchDebug('[SigningSelections]', 'get_account_balances (delegate signatories) failed'));
    }, [selectedMultisigDelegateEntry]);

    // --- Derived: device signing + Ledger-only error classification (delegate / multisig paths) ---
    const { effectiveIsDevice, ledgerErrorClassification } = useMemo(() => {
        if (proxyPlan?.kind === KIND.multisig && multisigSigningMode === 'delegate' && selectedMultisigDelegate) {
            const delegateAcct = accounts.find((a) => a.address === selectedMultisigDelegate.delegateAddress);
            return {
                effectiveIsDevice: delegateAcct ? isDeviceSigner(delegateAcct) : false,
                ledgerErrorClassification: delegateAcct ? isLedger(delegateAcct) : false,
            };
        }
        if (isMultisigPlan && multisigSigningMode !== 'delegate' && selectedSignatory) {
            return {
                effectiveIsDevice: isDeviceSigner(selectedSignatory),
                ledgerErrorClassification: isLedger(selectedSignatory),
            };
        }
        if (proxyPlan?.kind === KIND.pure) {
            const controllerAddr = selectedPureProxy?.controllerAddress ?? proxyPlan.controllerAddress;
            const controllerAcct = accounts.find((a) => a.address === controllerAddr);
            return {
                effectiveIsDevice: controllerAcct ? isDeviceSigner(controllerAcct) : false,
                ledgerErrorClassification: controllerAcct ? isLedger(controllerAcct) : false,
            };
        }
        if (
            (proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
            realDelegateEnabled &&
            selectedMultisigDelegateEntry &&
            selectedMultisigDelegateSignatory
        ) {
            return {
                effectiveIsDevice: isDeviceSigner(selectedMultisigDelegateSignatory),
                ledgerErrorClassification: isLedger(selectedMultisigDelegateSignatory),
            };
        }
        if (
            (proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
            realDelegateEnabled &&
            selectedRealDelegate
        ) {
            const delegateAcct = accounts.find((a) => a.address === selectedRealDelegate.delegateAddress);
            return {
                effectiveIsDevice: delegateAcct ? isDeviceSigner(delegateAcct) : false,
                ledgerErrorClassification: delegateAcct ? isLedger(delegateAcct) : false,
            };
        }
        return { effectiveIsDevice: null, ledgerErrorClassification: null };
    }, [
        proxyPlan,
        multisigSigningMode,
        selectedSignatory,
        selectedMultisigDelegate,
        selectedPureProxy,
        realDelegateEnabled,
        selectedRealDelegate,
        selectedMultisigDelegateEntry,
        selectedMultisigDelegateSignatory,
        accounts,
    ]);

    // --- Derived: userProxyFor ---
    const userProxyFor = useMemo((): ProxyForPayload | null => {
        if (!proxyPlan) return null;
        if (proxyPlan.kind === KIND.pure) {
            const p = selectedPureProxy ?? { proxyFor: proxyPlan.proxyFor, delay: proxyPlan.proxyDelay };
            return p.delay > 0 ? p.proxyFor : null;
        }
        if (proxyPlan.kind === 'pure_via_multisig') {
            const p = selectedPureProxy ?? { proxyFor: proxyPlan.proxyFor, delay: proxyPlan.proxyFor.delay };
            return p.delay > 0 ? p.proxyFor : null;
        }
        if (
            proxyPlan.kind === KIND.multisig &&
            multisigSigningMode === 'pure_proxy' &&
            selectedMultisigPureProxy &&
            selectedMultisigPureProxy.delay > 0
        ) {
            return selectedMultisigPureProxy.proxyFor;
        }
        if (
            proxyPlan.kind === KIND.multisig &&
            multisigSigningMode === 'delegate' &&
            selectedMultisigDelegate &&
            selectedMultisigDelegate.delay > 0
        ) {
            return {
                realAddress: selectedMultisigDelegate.realAddress,
                proxyType: selectedMultisigDelegate.proxyType,
                delay: selectedMultisigDelegate.delay,
            };
        }
        if (
            proxyPlan.kind === KIND.multisig &&
            multisigSigningMode === 'proxy' &&
            selectedMultisigProxy &&
            selectedMultisigProxy.delay > 0
        ) {
            return {
                realAddress: selectedMultisigProxy.realAddress,
                proxyType: selectedMultisigProxy.proxyType,
                delay: selectedMultisigProxy.delay,
            };
        }
        if (
            (proxyPlan?.kind === 'real_with_delegates' || proxyPlan?.kind === 'regular_proxy_options') &&
            realDelegateEnabled &&
            selectedRealDelegate
        ) {
            if (selectedRealDelegate.delay > 0) {
                return {
                    realAddress: selectedRealDelegate.realAddress,
                    proxyType: selectedRealDelegate.proxyType,
                    delay: selectedRealDelegate.delay,
                };
            }
            return null;
        }
        if (
            (proxyPlan?.kind === 'delegate_for_reals' || proxyPlan?.kind === 'regular_proxy_options') &&
            delegateForRealEnabled &&
            selectedProxiedAccount
        ) {
            if (selectedProxiedAccount.delay > 0) {
                return {
                    realAddress: selectedProxiedAccount.realAddress,
                    proxyType: selectedProxiedAccount.proxyType,
                    delay: selectedProxiedAccount.delay,
                };
            }
            return null;
        }
        return null;
    }, [
        proxyPlan,
        selectedPureProxy,
        multisigSigningMode,
        selectedMultisigProxy,
        selectedMultisigPureProxy,
        selectedMultisigDelegate,
        realDelegateEnabled,
        selectedRealDelegate,
        delegateForRealEnabled,
        selectedProxiedAccount,
    ]);

    const selections: WizardSelections = {
        selectedPureProxy,
        selectedSignatory,
        multisigSigningMode,
        selectedMultisigProxy,
        selectedMultisigPureProxy,
        selectedMultisigDelegate,
        realDelegateEnabled,
        selectedRealDelegate,
        selectedMultisigDelegateEntry,
        selectedMultisigDelegateSignatory,
        delegateForRealEnabled,
        selectedProxiedAccount,
    };

    function updateSelection<K extends keyof WizardSelections>(key: K, value: WizardSelections[K]) {
        if (key === 'realDelegateEnabled' && value === true) {
            setDelegateForRealEnabled(false);
        }
        if (key === 'delegateForRealEnabled' && value === true) {
            setRealDelegateEnabled(false);
        }
        const setters: Record<string, (v: any) => void> = {
            selectedPureProxy: setSelectedPureProxy,
            selectedSignatory: setSelectedSignatory,
            selectedMultisigProxy: setSelectedMultisigProxy,
            selectedMultisigPureProxy: setSelectedMultisigPureProxy,
            selectedMultisigDelegate: setSelectedMultisigDelegate,
            realDelegateEnabled: setRealDelegateEnabled,
            selectedRealDelegate: setSelectedRealDelegate,
            selectedMultisigDelegateSignatory: setSelectedMultisigDelegateSignatory,
            delegateForRealEnabled: setDelegateForRealEnabled,
            selectedProxiedAccount: setSelectedProxiedAccount,
        };
        setters[key]?.(value);
    }

    return {
        selections,
        updateSelection,
        setMultisigSigningMode,
        effectiveIsDevice,
        ledgerErrorClassification,
        userProxyFor,
        eligiblePureProxies,
        multisigEligibleSignatories,
        multisigPureProxies,
        multisigOwnDelegates,
        multisigProxies,
        realDelegates,
        proxiedAccounts,
        isMultisigPlan,
        signatoryBalances,
        controllerBalanceRao,
        multisigBalanceRao,
    };
}

export function formatSignatoryBalance(
    address: string,
    signatoryBalances: Map<string, string | null>,
    multisigSigningMode: MultisigSigningMode,
    estimatedFee: string | null,
    multisigDepositRao: string | null,
): { text: string | null; insufficient: boolean } {
    const rao = signatoryBalances.get(address);
    if (rao === undefined) return { text: null, insufficient: false };
    if (rao === null) return { text: '—', insufficient: false };
    const raoBig = BigInt(rao);
    const text = raoToTaoString(raoBig) + ' TAO';
    if (multisigSigningMode === 'delegate') return { text, insufficient: false };
    const insufficient =
        estimatedFee !== null && raoBig < BigInt(estimatedFee) + (multisigDepositRao ? BigInt(multisigDepositRao) : 0n);
    return { text, insufficient };
}
