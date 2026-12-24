import { debug, errDetail } from './logger';
import type { DecodedCallInfo } from './messages';

export interface ProxyFilterCall {
    palletName: string;
    callName: string;
    condition?: ProxyFilterCondition;
}

export type ProxyFilterMode = 'AllowAll' | 'Allow';

export interface ProxyFilterInfo {
    proxyType: string;
    /** Locally derived runtime rules; absent data uses the safe intersection. */
    nestedProxyRules?: 'legacy' | 'release487';
    mode: ProxyFilterMode;
    calls: ProxyFilterCall[];
}

export interface CachedProxyFilterData {
    specVersion: number;
    types: Array<{ name: string; index: number; deprecated: boolean }>;
    filters: ProxyFilterInfo[];
}

/** Stable empty-filters sentinel for fail-open paths; preserves reference identity. */
export const EMPTY_PROXY_FILTERS: readonly ProxyFilterInfo[] = [];

/** Substrate protocol: Any proxy may execute any call when used on-chain. */
export const ANY_PROXY_TYPE = 'Any' as const;

export const PROXY_CONDITION_KIND = {
    paramLessThan: 'paramLessThan',
    nestedCallMustBe: 'nestedCallMustBe',
    unsupported: 'unsupported',
} as const;

export type ProxyFilterCondition =
    | { kind: typeof PROXY_CONDITION_KIND.paramLessThan; paramName: string; limitRao: string }
    | { kind: typeof PROXY_CONDITION_KIND.nestedCallMustBe; palletName: string; callName: string }
    | { kind: typeof PROXY_CONDITION_KIND.unsupported; raw: unknown };

export const PROXY_CONDITION_RUNTIME_KEY = {
    paramLessThan: 'paramLessThan',
    nestedCallMustBe: 'nestedCallMustBe',
} as const;

/** Runtime `FilterMode` enum variant keys as emitted by `toJSON()` (camelCased). */
export const PROXY_FILTER_MODE_KEY = {
    allowAll: 'allowAll',
    allow: 'allow',
} as const;

export interface ProxyFilterCallContext {
    args: Record<string, string>;
    nestedCall?: { palletName: string; callName: string };
    /** The calls a `utility` one runs: under its own origin, so under the same filter. */
    carriedCalls?: Array<{ palletName: string; callName: string; context: ProxyFilterCallContext }>;
}

export function hasProxyPermissionData(filters: readonly ProxyFilterInfo[], proxyTypeName: string): boolean {
    return filters.some((filter) => filter.proxyType === proxyTypeName);
}

export function evaluateProxyCondition(condition: ProxyFilterCondition, callContext?: ProxyFilterCallContext): boolean {
    switch (condition.kind) {
        case PROXY_CONDITION_KIND.paramLessThan: {
            if (!callContext) return false;
            const raw = callContext.args[condition.paramName];
            if (raw === undefined) return false;
            try {
                return BigInt(raw) < BigInt(condition.limitRao);
            } catch (err) {
                debug('[proxy-filter]', 'evaluate ParamLessThan failed', errDetail(err));
                return false;
            }
        }
        case PROXY_CONDITION_KIND.nestedCallMustBe: {
            if (!callContext?.nestedCall) return false;
            return (
                callContext.nestedCall.palletName === condition.palletName &&
                callContext.nestedCall.callName === condition.callName
            );
        }
        case PROXY_CONDITION_KIND.unsupported:
            return false;
    }
}

function callEntryMatches(
    entry: ProxyFilterCall,
    palletName: string,
    callName: string,
    callContext?: ProxyFilterCallContext,
): boolean {
    const nameMatches = entry.palletName === palletName && (entry.callName === callName || entry.callName === '*');
    if (!nameMatches) return false;
    if (!entry.condition) return true;
    return evaluateProxyCondition(entry.condition, callContext);
}

export function canProxyPerform(
    filters: readonly ProxyFilterInfo[],
    proxyTypeName: string,
    palletName: string,
    callName: string,
    callContext?: ProxyFilterCallContext,
): boolean {
    const filter = filters.find((f) => f.proxyType === proxyTypeName);
    if (!filter) return true;
    if (filter.mode === 'AllowAll') return true;
    // `Allow` mode: only listed calls are permitted; an empty list denies everything.
    return filter.calls.some((entry) => callEntryMatches(entry, palletName, callName, callContext));
}

/** Tri-state outcome of checking whether a proxy type may execute a specific call. */
export const PROXY_CALL_CAPABILITY = {
    /** Filter data confirms the call is permitted. */
    allowed: 'allowed',
    /** Filter data confirms the call is not permitted. */
    denied: 'denied',
    /** No filter data available for this proxy type or call — capability is unknown. */
    unverified: 'unverified',
} as const;

export type ProxyCallCapability = (typeof PROXY_CALL_CAPABILITY)[keyof typeof PROXY_CALL_CAPABILITY];

/**
 * Proxy-pallet call names gated by the nested `do_proxy` rules, in the camelCase form
 * both the decoded call and the parsed filter data use. They are the camelCase spelling
 * of `CALLS.Proxy.*` (`src/background/chain/pallets.ts`); `src/shared/` cannot import
 * from `src/background/`, so they are restated here.
 */
const PROXY_PALLET_NAME = 'proxy';
const PROXY_ADD_PROXY_CALL = 'addProxy';
const PROXY_REMOVE_PROXY_CALL = 'removeProxy';
const PROXY_REMOVE_PROXIES_CALL = 'removeProxies';
const PROXY_KILL_PURE_CALL = 'killPure';
const PROXY_ANNOUNCE_CALL = 'announce';
/** Argument carrying the proxy type on `add_proxy` / `remove_proxy`, camelCased by the decoder. */
const PROXY_TYPE_ARG = 'proxyType';

/**
 * Proxy type names the runtime `is_superset` arms name explicitly (`common/src/proxy.rs`).
 * `ANY_PROXY_TYPE` is declared above; these are the only other variants the relation names.
 */
const NON_TRANSFER_PROXY_TYPE = 'NonTransfer';
const TRANSFER_PROXY_TYPE = 'Transfer';
const SMALL_TRANSFER_PROXY_TYPE = 'SmallTransfer';

/**
 * Common `NonTransfer` subsets across supported runtime rules. The runtime comment calls this list
 * deliberately explicit: a future proxy type that can move value must not become addable
 * through `NonTransfer` by default. Keep it in sync with the runtime, not with intuition.
 */
const NON_TRANSFER_SUBSET_TYPES: readonly string[] = [
    'Owner',
    'Senate',
    'NonFungible',
    'Triumvirate',
    'Governance',
    'Staking',
    'Registration',
    'RootWeights',
    'ChildKeys',
    'SwapHotkey',
    'RootClaim',
];

/**
 * Mirrors the selected runtime `ProxyType::is_superset` (`runtime/src/proxy_filters/mod.rs`).
 * Unknown runtime rules admit only relations shared by both supported versions. The arguments are proxy type names decoded from live runtime
 * metadata, so they name real variants — but a variant added by a runtime upgrade will not
 * appear in the hardcoded subset table below. Keeping the equality and `Any` arms first means
 * such a variant still resolves the way the chain resolves it, and every later arm names both
 * sides explicitly, so it denies a name it does not carry without needing a list of its own.
 */
export function isProxyTypeSuperset(
    proxyType: string,
    otherProxyType: string,
    rules?: ProxyFilterInfo['nestedProxyRules'],
): boolean {
    if (proxyType === otherProxyType) return true;
    if (proxyType === ANY_PROXY_TYPE) return true;
    if (otherProxyType === ANY_PROXY_TYPE) return false;
    if (proxyType === NON_TRANSFER_PROXY_TYPE) {
        if (NON_TRANSFER_SUBSET_TYPES.includes(otherProxyType)) return true;
        if (rules === 'legacy') return ['SudoUncheckedSetCode', 'SubnetLeaseBeneficiary'].includes(otherProxyType);
        return rules === 'release487' && ['Validate', 'Weights', 'Lock'].includes(otherProxyType);
    }
    if (rules === 'release487') {
        if (proxyType === 'Staking' && otherProxyType === 'RootClaim') return true;
        if (proxyType === 'Validate' && otherProxyType === 'Weights') return true;
    }
    return proxyType === TRANSFER_PROXY_TYPE && otherProxyType === SMALL_TRANSFER_PROXY_TYPE;
}

/**
 * Applies the nested rules `Pallet::do_proxy` adds through `origin.add_filter`
 * (`pallets/proxy/src/lib.rs`). The runtime proxy-filter API does not describe them, so a
 * delegate that passes the call allow-list can still have its dispatch rejected on chain.
 * Returns null when the call is not one of the gated ones.
 */
function evaluateNestedProxyRule(
    proxyType: string,
    call: { palletName: string; callName: string },
    callContext?: ProxyFilterCallContext,
    rules?: ProxyFilterInfo['nestedProxyRules'],
): boolean | null {
    if (call.palletName !== PROXY_PALLET_NAME) return null;

    if (call.callName === PROXY_ADD_PROXY_CALL || call.callName === PROXY_REMOVE_PROXY_CALL) {
        const argProxyType = callContext?.args?.[PROXY_TYPE_ARG];
        // The chain compares against the argument; without it the wallet cannot tell, so it fails closed.
        if (!argProxyType) return false;
        return isProxyTypeSuperset(proxyType, argProxyType, rules);
    }

    if (call.callName === PROXY_ANNOUNCE_CALL && rules !== 'legacy') return proxyType === ANY_PROXY_TYPE;

    if (call.callName === PROXY_REMOVE_PROXIES_CALL || call.callName === PROXY_KILL_PURE_CALL) {
        // `def.proxy_type != T::ProxyType::default()` denies, and the default is `Any`.
        return proxyType === ANY_PROXY_TYPE;
    }

    return null;
}

/**
 * Single source of truth for proxy capability decisions. The nested `do_proxy` rules are
 * decided first and can yield `denied` with no filter data at all; otherwise `Any` is
 * allowed, and a missing filter entry or an unresolved call yields `unverified` so callers
 * can apply a consistent fail-open policy instead of duplicating that branch.
 */
export function evaluateProxyCallCapability(
    filters: readonly ProxyFilterInfo[],
    proxyType: string,
    call: { palletName: string; callName: string } | null | undefined,
    callContext?: ProxyFilterCallContext,
): ProxyCallCapability {
    // The nested `do_proxy` rules come first: they hold even when the runtime filter API
    // told us nothing, so deciding them after the unverified fail-open would let a
    // chain-rejected route through whenever filter data is missing.
    if (call) {
        const rules = filters.find((filter) => filter.proxyType === proxyType)?.nestedProxyRules;
        const nested = evaluateNestedProxyRule(proxyType, call, callContext, rules);
        if (nested === false) return PROXY_CALL_CAPABILITY.denied;
    }
    const carried = (callContext?.carriedCalls ?? []).map((inner) =>
        evaluateProxyCallCapability(filters, proxyType, inner, inner.context),
    );
    if (carried.includes(PROXY_CALL_CAPABILITY.denied)) return PROXY_CALL_CAPABILITY.denied;
    if (proxyType === ANY_PROXY_TYPE) return PROXY_CALL_CAPABILITY.allowed;
    if (!hasProxyPermissionData(filters, proxyType)) return PROXY_CALL_CAPABILITY.unverified;
    if (!call) return PROXY_CALL_CAPABILITY.unverified;
    return canProxyPerform(filters, proxyType, call.palletName, call.callName, callContext)
        ? PROXY_CALL_CAPABILITY.allowed
        : PROXY_CALL_CAPABILITY.denied;
}

export function createProxyCapabilityChecker(
    filters: readonly ProxyFilterInfo[],
    decodedCall: { palletName: string; callName: string | null } | null | undefined,
    conditionContext?: ProxyFilterCallContext,
): (proxyType: string) => boolean {
    const call =
        decodedCall && decodedCall.callName
            ? { palletName: decodedCall.palletName, callName: decodedCall.callName }
            : null;
    return (proxyType: string) =>
        evaluateProxyCallCapability(filters, proxyType, call, conditionContext) !== PROXY_CALL_CAPABILITY.denied;
}

/** What the filter reads of a call beside its name: its arguments and the calls it carries. */
export function proxyCallContext({
    section,
    args,
    innerCalls = [],
}: Pick<DecodedCallInfo, 'args'> & Partial<DecodedCallInfo>): ProxyFilterCallContext {
    const calls = innerCalls.map((inner) => ({
        palletName: inner.section,
        callName: inner.method,
        context: proxyCallContext(inner),
    }));
    return {
        args: Object.fromEntries(args.map(({ name, value }) => [name, value])),
        ...(calls[0] ? { nestedCall: { palletName: calls[0].palletName, callName: calls[0].callName } } : {}),
        ...(section === 'utility' ? { carriedCalls: calls } : {}),
    };
}

export function assertApprovalProxyForAllowed(
    checker: (proxyType: string) => boolean,
    proxyFor: { proxyType: string } | undefined,
): void {
    if (!proxyFor) return;
    if (!checker(proxyFor.proxyType)) {
        throw new Error(`Proxy type "${proxyFor.proxyType}" is not allowed for this call.`);
    }
}
