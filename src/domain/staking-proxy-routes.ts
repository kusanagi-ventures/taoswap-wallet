import type { ProxyRelationship, PureProxyChainStatus, VaultAccountPublicInfo } from '../shared/types';
import { KIND, isMultisig, isPureProxy, isWatchOnly } from '../shared/types';
import { SUBTENSOR_MODULE_PALLET } from '../shared/constants';
import {
    ANY_PROXY_TYPE,
    EMPTY_PROXY_FILTERS,
    evaluateProxyCallCapability,
    PROXY_CALL_CAPABILITY,
    type CachedProxyFilterData,
    type ProxyCallCapability,
    type ProxyFilterInfo,
} from '../shared/proxy-filter';
import {
    getPotentialStakingChainCalls,
    getStakingRouteCapabilities,
    type StakingChainCall,
    type StakingRoute,
} from '../shared/staking-transaction-routes';
import { waitBlocksAfterAnnouncement } from '../shared/proxy-timelock';
import type { TranslatableString } from '../shared/translatable';
import { hasCapability } from './capabilities';
import { formatProxyBadge } from './proxy';
import { resolveProxyNetworkFeePayerAddress } from './proxy-network-fee-payer';

export type StakingProxyRouteKind = 'pure_controller' | 'real_delegate' | 'delegate_for_real';

export const STAKING_PROXY_ROUTE_ERRORS = {
    permissionsUnverified: 'common:execution.permissionsUnverified',
    cannotExecute: (proxyType: string, callName: string): TranslatableString => ({
        key: 'common:execution.cannotExecute',
        params: { proxyType, callName },
    }),
    cannotExecuteStaking: (proxyType: string): TranslatableString => ({
        key: 'common:execution.cannotExecuteStaking',
        params: { proxyType },
    }),
};

export interface StakingProxyRoute {
    id: string;
    relationshipId: string;
    kind: StakingProxyRouteKind;
    stakingAccountAddress: string;
    executionSignerAddress: string;
    stakingAccountLabel: string;
    executionSignerLabel: string;
    onBehalfOfAddress: string;
    onBehalfOfLabel: string;
    signingAsAddress: string;
    signingAsLabel: string;
    primaryAddress: string;
    primaryLabel: string;
    displayAddress: string;
    displayLabel: string;
    summaryLabel: string;
    proxyFor: { realAddress: string; proxyType: string; delay: number };
    proxyType: string;
    delay: number;
    realPaysFee: boolean;
    rank: number;
    canExecute?: boolean;
    disabledReason?: TranslatableString | undefined;
    badgeText: string;
    badgeVariant: 'proxy' | 'warning';
    tooltip: TranslatableString;
}

export interface StakingExecutionPlan {
    mode: 'direct' | 'optional_proxy' | 'forced_proxy' | 'unavailable';
    routes: StakingProxyRoute[];
    defaultRouteId?: string;
}

export type StakingExecutionKind = 'direct' | 'proxy' | 'act_on_behalf';

export interface StakingExecutionGroup {
    mode: StakingExecutionPlan['mode'];
    routes: StakingProxyRoute[];
    selectedRouteId?: string;
    defaultRouteId?: string;
    unavailableReason: string | null;
}

export interface DirectStakingExecution {
    available: boolean;
    unavailableReason: string | null;
}

export interface EffectiveStakingExecution {
    kind: StakingExecutionKind;
    stakingAccountAddress: string | null;
    executionSignerAddress: string | null;
    selectedExecutionRouteId?: string;
    feePayer: { address: string; label: string; description: string } | null;
}

export const STAKING_ACCOUNT_CANDIDATE_ERRORS = {
    pureProxyNotFound: 'common:execution.pureProxyNotFound',
    noPureProxyController: 'common:execution.noPureProxyController',
    noStakingSigner: 'common:execution.noStakingSigner',
    watchOnlyCannotStake: 'common:execution.watchOnlyCannotStake',
};

export type StakingAccountCandidate =
    | { account: VaultAccountPublicInfo; status: 'selectable' }
    | {
          account: VaultAccountPublicInfo;
          status: 'disabled';
          disabledReason: string;
          badgeVariant: 'warning';
          badgeText: string;
      }
    | {
          account: VaultAccountPublicInfo;
          status: 'multisig_redirect';
          multisigAddress: string;
          redirectKind: 'direct_multisig' | 'proxy_owned_by_multisig' | 'pure_proxy_owned_by_multisig';
      }
    | {
          account: VaultAccountPublicInfo;
          status: 'multisig_proxy_choice';
          multisigAddress: string;
          defaultProxyRouteId: string;
      };

export interface StakingExecutionModelInput extends StakingRoute {
    selectedAccountAddress?: string | null;
    selectedExecutionRouteId?: string;
}

export interface StakingExecutionModel {
    accountCandidates: StakingAccountCandidate[];
    selectedAccountAddress: string | null;
    directExecution: DirectStakingExecution;
    proxyExecution: StakingExecutionGroup;
    actOnBehalfExecution: StakingExecutionGroup;
    effectiveExecution: EffectiveStakingExecution;
    stakingAccountAddress: string | null;
    executionSignerAddress: string | null;
    proxyExecutionMode: StakingExecutionPlan['mode'];
    routes: StakingProxyRoute[];
    selectedRouteId?: string;
    defaultRouteId?: string;
    stakingUnavailableReason: string | null;
    feePayerAddress: string | null;
    feePayer: { address: string; label: string; description: string } | null;
}

function proxyTypeRank(proxyType: string): number {
    if (proxyType === 'Staking') return 0;
    if (proxyType === ANY_PROXY_TYPE) return 1;
    return 2;
}

function stakingRouteRank(proxyType: string, delay: number): number {
    const delayRank = delay === 0 ? 0 : 10;
    return delayRank + proxyTypeRank(proxyType);
}

function getSignerAccount(accounts: readonly VaultAccountPublicInfo[], address: string): VaultAccountPublicInfo | null {
    const account = accounts.find((candidate) => candidate.address === address);
    if (!account || isMultisig(account) || isWatchOnly(account) || !hasCapability(account, 'can_sign')) return null;
    return account;
}

function getAccount(accounts: readonly VaultAccountPublicInfo[], address: string): VaultAccountPublicInfo | null {
    return accounts.find((candidate) => candidate.address === address) ?? null;
}

function accountLabel(accounts: readonly VaultAccountPublicInfo[], address: string): string {
    return accounts.find((candidate) => candidate.address === address)?.label ?? address;
}

function isSignableDelegate(account: VaultAccountPublicInfo | null): account is VaultAccountPublicInfo {
    return Boolean(account && !isMultisig(account) && !isWatchOnly(account) && hasCapability(account, 'can_sign'));
}

function relationshipsForAccount(
    account: VaultAccountPublicInfo,
    relationships: readonly ProxyRelationship[],
): ProxyRelationship[] {
    const kind = isPureProxy(account) ? KIND.pure_proxy : KIND.proxy;
    return relationships.filter(
        (relationship) =>
            relationship.kind === kind &&
            relationship.realAddress === account.address &&
            relationship.realAddress !== relationship.delegateAddress,
    );
}

function sortRoutes(routes: StakingProxyRoute[]): StakingProxyRoute[] {
    return [...routes].sort(
        (a, b) => a.rank - b.rank || a.proxyType.localeCompare(b.proxyType) || a.id.localeCompare(b.id),
    );
}

function sortRoutesByPrimaryLabel(routes: readonly StakingProxyRoute[]): StakingProxyRoute[] {
    return [...routes].sort(
        (a, b) =>
            (a.canExecute !== false ? 0 : 1) - (b.canExecute !== false ? 0 : 1) ||
            a.primaryLabel.localeCompare(b.primaryLabel) ||
            a.rank - b.rank ||
            a.proxyType.localeCompare(b.proxyType) ||
            a.id.localeCompare(b.id),
    );
}

function routeFromRelationship(params: {
    relationship: ProxyRelationship;
    kind: StakingProxyRouteKind;
    stakingAccountLabel: string;
    executionSignerLabel: string;
    displayAddress?: string;
    displayLabel?: string;
    summaryLabel?: string;
    primaryAddress?: string;
    primaryLabel?: string;
}): StakingProxyRoute {
    const { relationship, kind, stakingAccountLabel, executionSignerLabel } = params;
    const displayAddress = params.displayAddress ?? relationship.delegateAddress;
    const displayLabel = params.displayLabel ?? executionSignerLabel;
    const primaryAddress = params.primaryAddress ?? displayAddress;
    const primaryLabel = params.primaryLabel ?? displayLabel;
    return {
        id: relationship.id,
        relationshipId: relationship.id,
        kind,
        stakingAccountAddress: relationship.realAddress,
        executionSignerAddress: relationship.delegateAddress,
        stakingAccountLabel,
        executionSignerLabel,
        onBehalfOfAddress: relationship.realAddress,
        onBehalfOfLabel: stakingAccountLabel,
        signingAsAddress: relationship.delegateAddress,
        signingAsLabel: executionSignerLabel,
        primaryAddress,
        primaryLabel,
        displayAddress,
        displayLabel,
        summaryLabel: params.summaryLabel ?? executionSignerLabel,
        proxyFor: {
            realAddress: relationship.realAddress,
            proxyType: relationship.proxyType,
            delay: relationship.delay,
        },
        proxyType: relationship.proxyType,
        delay: relationship.delay,
        realPaysFee: relationship.realPaysFee,
        rank: stakingRouteRank(relationship.proxyType, relationship.delay),
        badgeText: formatProxyBadge(relationship.proxyType, relationship.delay),
        badgeVariant: 'proxy',
        tooltip:
            relationship.delay > 0
                ? {
                      key: 'common:proxy.delayTooltip',
                      params: {
                          delay: String(relationship.delay),
                          waitBlocks: String(waitBlocksAfterAnnouncement(relationship.delay)),
                      },
                  }
                : '',
    };
}

export function getStakingProxyRoutesForAccount(
    account: VaultAccountPublicInfo,
    accounts: readonly VaultAccountPublicInfo[],
    relationships: readonly ProxyRelationship[],
): StakingProxyRoute[] {
    return sortRoutes(
        relationshipsForAccount(account, relationships)
            .map((relationship) => {
                const signer = getSignerAccount(accounts, relationship.delegateAddress);
                if (!signer) return null;
                return routeFromRelationship({
                    relationship,
                    kind: isPureProxy(account) ? 'pure_controller' : 'real_delegate',
                    stakingAccountLabel: account.label,
                    executionSignerLabel: signer.label,
                });
            })
            .filter((route): route is StakingProxyRoute => route !== null),
    );
}

export function getDelegateStakingProxyRoutesForAccount(
    account: VaultAccountPublicInfo,
    accounts: readonly VaultAccountPublicInfo[],
    relationships: readonly ProxyRelationship[],
): StakingProxyRoute[] {
    if (!isSignableDelegate(account)) return [];
    return sortRoutes(
        relationships
            .filter(
                (relationship) =>
                    relationship.kind === KIND.proxy &&
                    relationship.delegateAddress === account.address &&
                    relationship.realAddress !== relationship.delegateAddress,
            )
            .map((relationship) =>
                routeFromRelationship({
                    relationship,
                    kind: 'delegate_for_real',
                    stakingAccountLabel: accountLabel(accounts, relationship.realAddress),
                    executionSignerLabel: account.label,
                    displayAddress: relationship.realAddress,
                    displayLabel: accountLabel(accounts, relationship.realAddress),
                    summaryLabel: accountLabel(accounts, relationship.realAddress),
                    primaryAddress: relationship.realAddress,
                    primaryLabel: accountLabel(accounts, relationship.realAddress),
                }),
            ),
    );
}

export function buildStakingAccountCandidates(params: {
    accounts: readonly VaultAccountPublicInfo[];
    proxyRelationships: readonly ProxyRelationship[];
    pureProxyChainStatuses?: Record<string, PureProxyChainStatus>;
}): StakingAccountCandidate[] {
    const { accounts, proxyRelationships, pureProxyChainStatuses } = params;
    return [...accounts]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((account): StakingAccountCandidate => {
            const routes = getStakingProxyRoutesForAccount(account, accounts, proxyRelationships);

            if (isMultisig(account)) {
                if (routes.length > 0) {
                    return {
                        account,
                        status: 'multisig_proxy_choice',
                        multisigAddress: account.address,
                        defaultProxyRouteId: routes[0].id,
                    };
                }
                return {
                    account,
                    status: 'multisig_redirect',
                    multisigAddress: account.address,
                    redirectKind: 'direct_multisig',
                };
            }

            if (hasCapability(account, 'can_send_direct')) {
                return { account, status: 'selectable' };
            }

            if (isPureProxy(account) && pureProxyChainStatuses?.[account.address]?.status === 'not_found') {
                return {
                    account,
                    status: 'disabled',
                    disabledReason: STAKING_ACCOUNT_CANDIDATE_ERRORS.pureProxyNotFound,
                    badgeVariant: 'warning',
                    badgeText: 'Unavailable',
                };
            }

            const rels = relationshipsForAccount(account, proxyRelationships);
            const multisigRel = rels.find((relationship) => {
                const delegate = getAccount(accounts, relationship.delegateAddress);
                return delegate ? isMultisig(delegate) : false;
            });
            if (multisigRel) {
                return {
                    account,
                    status: 'multisig_redirect',
                    multisigAddress: multisigRel.delegateAddress,
                    redirectKind: isPureProxy(account) ? 'pure_proxy_owned_by_multisig' : 'proxy_owned_by_multisig',
                };
            }

            if (rels.some((relationship) => getSignerAccount(accounts, relationship.delegateAddress))) {
                return { account, status: 'selectable' };
            }

            if (isWatchOnly(account)) {
                return {
                    account,
                    status: 'disabled',
                    disabledReason: STAKING_ACCOUNT_CANDIDATE_ERRORS.watchOnlyCannotStake,
                    badgeVariant: 'warning',
                    badgeText: 'Unavailable',
                };
            }

            return {
                account,
                status: 'disabled',
                disabledReason: isPureProxy(account)
                    ? STAKING_ACCOUNT_CANDIDATE_ERRORS.noPureProxyController
                    : STAKING_ACCOUNT_CANDIDATE_ERRORS.noStakingSigner,
                badgeVariant: 'warning',
                badgeText: 'Unavailable',
            };
        });
}

export function getStakingExecutionPlanForAccount(
    account: VaultAccountPublicInfo,
    accounts: readonly VaultAccountPublicInfo[],
    relationships: readonly ProxyRelationship[],
): StakingExecutionPlan {
    const routes =
        isPureProxy(account) || isMultisig(account)
            ? getStakingProxyRoutesForAccount(account, accounts, relationships)
            : sortRoutes([
                  ...getStakingProxyRoutesForAccount(account, accounts, relationships),
                  ...getDelegateStakingProxyRoutesForAccount(account, accounts, relationships),
              ]);

    if (isMultisig(account)) {
        return {
            mode: routes.length > 0 ? 'forced_proxy' : 'unavailable',
            routes,
            defaultRouteId: routes.length === 1 ? routes[0].id : undefined,
        };
    }

    if (isPureProxy(account) || !hasCapability(account, 'can_send_direct')) {
        return {
            mode: routes.length > 0 ? 'forced_proxy' : 'unavailable',
            routes,
            defaultRouteId: routes.length === 1 ? routes[0].id : undefined,
        };
    }

    return {
        mode: routes.length > 0 ? 'optional_proxy' : 'direct',
        routes,
        defaultRouteId: routes.length === 1 ? routes[0].id : undefined,
    };
}

/**
 * Aggregates capability across the candidate staking calls: a route is `allowed`
 * if any call is permitted, `unverified` if none are permitted but at least one
 * lacks filter data, and `denied` only when every call is explicitly disallowed.
 */
function evaluateStakingRouteCapability(
    filters: readonly ProxyFilterInfo[],
    proxyType: string,
    calls: readonly StakingChainCall[],
): ProxyCallCapability {
    let sawUnverified = false;
    for (const callName of calls) {
        const capability = evaluateProxyCallCapability(filters, proxyType, {
            palletName: SUBTENSOR_MODULE_PALLET,
            callName,
        });
        if (capability === PROXY_CALL_CAPABILITY.allowed) return PROXY_CALL_CAPABILITY.allowed;
        if (capability === PROXY_CALL_CAPABILITY.unverified) sawUnverified = true;
    }
    return sawUnverified ? PROXY_CALL_CAPABILITY.unverified : PROXY_CALL_CAPABILITY.denied;
}

export function applyStakingProxyRouteEligibility(
    routes: readonly StakingProxyRoute[],
    proxyFilter: CachedProxyFilterData | undefined,
    callNames: StakingChainCall | readonly StakingChainCall[] | null,
): StakingProxyRoute[] {
    const calls = callNames === null ? [] : Array.isArray(callNames) ? callNames : [callNames];
    const filters = proxyFilter?.filters ?? EMPTY_PROXY_FILTERS;
    return routes.map((route) => {
        if (calls.length === 0) {
            return { ...route, canExecute: true, disabledReason: undefined };
        }
        const capability = evaluateStakingRouteCapability(filters, route.proxyType, calls);
        if (capability === PROXY_CALL_CAPABILITY.denied) {
            const reason =
                calls.length === 1
                    ? STAKING_PROXY_ROUTE_ERRORS.cannotExecute(route.proxyType, calls[0])
                    : STAKING_PROXY_ROUTE_ERRORS.cannotExecuteStaking(route.proxyType);
            return {
                ...route,
                canExecute: false,
                badgeVariant: 'warning',
                tooltip: reason,
                disabledReason: reason,
            };
        }
        // Fail-open: an unverified route stays usable with a cautionary tooltip; the
        // network remains the final authority and will reject a disallowed call.
        const tooltip =
            capability === PROXY_CALL_CAPABILITY.unverified
                ? STAKING_PROXY_ROUTE_ERRORS.permissionsUnverified
                : route.proxyType === ANY_PROXY_TYPE
                  ? 'common:execution.anyProxyBroadAccessWarning'
                  : route.tooltip;
        return {
            ...route,
            canExecute: true,
            badgeVariant: 'proxy',
            tooltip,
            disabledReason: undefined,
        };
    });
}

export function findStakingProxyRouteById(
    routeId: string,
    accounts: readonly VaultAccountPublicInfo[],
    relationships: readonly ProxyRelationship[],
    context?: { stakingAccountAddress?: string; executionSignerAddress?: string },
): StakingProxyRoute | null {
    const relationship = relationships.find((candidate) => candidate.id === routeId);
    if (!relationship) return null;
    if (relationship.realAddress === relationship.delegateAddress) return null;
    if (context?.stakingAccountAddress && relationship.realAddress !== context.stakingAccountAddress) return null;
    if (context?.executionSignerAddress && relationship.delegateAddress !== context.executionSignerAddress) return null;
    const delegate = getAccount(accounts, relationship.delegateAddress);
    if (!isSignableDelegate(delegate)) return null;
    const realAccount = getAccount(accounts, relationship.realAddress);
    const kind: StakingProxyRouteKind =
        relationship.kind === KIND.pure_proxy
            ? 'pure_controller'
            : realAccount && realAccount.address === context?.stakingAccountAddress
              ? 'real_delegate'
              : 'delegate_for_real';
    const stakingAccountLabel = realAccount?.label ?? relationship.realAddress;
    const displayAddress = kind === 'delegate_for_real' ? relationship.realAddress : relationship.delegateAddress;
    const displayLabel = kind === 'delegate_for_real' ? stakingAccountLabel : delegate.label;
    return routeFromRelationship({
        relationship,
        kind,
        stakingAccountLabel,
        executionSignerLabel: delegate.label,
        displayAddress,
        displayLabel,
        summaryLabel: displayLabel,
        primaryAddress: displayAddress,
        primaryLabel: displayLabel,
    });
}

function feePayerForRoute(
    route: StakingProxyRoute | undefined,
    selectedAccount: VaultAccountPublicInfo | null,
    accounts: readonly VaultAccountPublicInfo[],
): { address: string; label: string; description: string } | null {
    let address: string | undefined;
    let paysReal = true;
    if (route) {
        address = resolveProxyNetworkFeePayerAddress({
            viaProxy: true,
            proxyDelay: route.delay,
            realPaysFee: route.realPaysFee,
            stakingAccountAddress: route.stakingAccountAddress,
            executionSignerAddress: route.executionSignerAddress,
        });
        paysReal = address === route.stakingAccountAddress;
    } else {
        address = selectedAccount?.address;
    }
    if (!address) return null;
    return {
        address,
        label: accountLabel(accounts, address),
        description: paysReal ? 'common:fee.realPaysFee' : 'common:fee.delegatePaysFee',
    };
}

function emptyGroup(mode: StakingExecutionPlan['mode'] = 'unavailable'): StakingExecutionGroup {
    return {
        mode,
        routes: [],
        unavailableReason: null,
    };
}

export function buildStakingExecutionModel(params: {
    input: StakingExecutionModelInput;
    accounts: readonly VaultAccountPublicInfo[];
    proxyRelationships: readonly ProxyRelationship[];
    pureProxyChainStatuses?: Record<string, PureProxyChainStatus>;
    proxyFilter?: CachedProxyFilterData;
}): StakingExecutionModel {
    const { input, accounts, proxyRelationships, pureProxyChainStatuses, proxyFilter } = params;
    const accountCandidates = buildStakingAccountCandidates({ accounts, proxyRelationships, pureProxyChainStatuses });
    const selectedAccount = accounts.find((account) => account.address === input.selectedAccountAddress) ?? null;
    if (!selectedAccount) {
        const directExecution = { available: false, unavailableReason: null };
        const effectiveExecution = {
            kind: 'direct' as const,
            stakingAccountAddress: null,
            executionSignerAddress: null,
            feePayer: null,
        };
        return {
            accountCandidates,
            selectedAccountAddress: null,
            directExecution,
            proxyExecution: emptyGroup(),
            actOnBehalfExecution: emptyGroup(),
            effectiveExecution,
            stakingAccountAddress: null,
            executionSignerAddress: null,
            proxyExecutionMode: 'unavailable',
            routes: [],
            stakingUnavailableReason: null,
            feePayerAddress: null,
            feePayer: null,
        };
    }

    const routeCapabilities = getStakingRouteCapabilities(input);
    const callNames = routeCapabilities.chainCall ?? getPotentialStakingChainCalls(input);
    const proxyPlan =
        isPureProxy(selectedAccount) ||
        isMultisig(selectedAccount) ||
        !hasCapability(selectedAccount, 'can_send_direct')
            ? getStakingExecutionPlanForAccount(selectedAccount, accounts, proxyRelationships)
            : {
                  mode: 'optional_proxy' as const,
                  routes: getStakingProxyRoutesForAccount(selectedAccount, accounts, proxyRelationships),
                  defaultRouteId: undefined,
              };
    const actOnBehalfPlan =
        !isPureProxy(selectedAccount) && !isMultisig(selectedAccount)
            ? {
                  mode: 'optional_proxy' as const,
                  routes: getDelegateStakingProxyRoutesForAccount(selectedAccount, accounts, proxyRelationships),
                  defaultRouteId: undefined,
              }
            : { mode: 'direct' as const, routes: [], defaultRouteId: undefined };
    const proxyRoutes = sortRoutesByPrimaryLabel(
        applyStakingProxyRouteEligibility(proxyPlan.routes, proxyFilter, callNames),
    );
    const actOnBehalfRoutes = sortRoutesByPrimaryLabel(
        applyStakingProxyRouteEligibility(actOnBehalfPlan.routes, proxyFilter, callNames),
    );
    const routes = sortRoutesByPrimaryLabel([...proxyRoutes, ...actOnBehalfRoutes]);
    const proxyEnabledRoutes = proxyRoutes.filter((route) => route.canExecute);
    const actOnBehalfEnabledRoutes = actOnBehalfRoutes.filter((route) => route.canExecute);
    const enabledRoutes = [...proxyEnabledRoutes, ...actOnBehalfEnabledRoutes];
    const proxyDefaultRouteId =
        proxyPlan.defaultRouteId && proxyEnabledRoutes.some((route) => route.id === proxyPlan.defaultRouteId)
            ? proxyPlan.defaultRouteId
            : proxyEnabledRoutes.length === 1
              ? proxyEnabledRoutes[0].id
              : undefined;
    const selectedRouteFromInput = input.selectedExecutionRouteId
        ? enabledRoutes.find((route) => route.id === input.selectedExecutionRouteId)
        : undefined;
    const selectedRoute =
        selectedRouteFromInput ??
        (proxyPlan.mode === 'forced_proxy' && proxyDefaultRouteId
            ? proxyEnabledRoutes.find((route) => route.id === proxyDefaultRouteId)
            : undefined);
    const selectedRouteId = selectedRoute?.id;
    const proxySelectedRoute =
        selectedRoute?.kind === 'real_delegate' || selectedRoute?.kind === 'pure_controller'
            ? selectedRoute
            : undefined;
    const actOnBehalfSelectedRoute = selectedRoute?.kind === 'delegate_for_real' ? selectedRoute : undefined;

    const proxyRequired = proxyPlan.mode === 'forced_proxy';
    const stakingUnavailableReason =
        proxyRequired && proxyRoutes.length > 0 && proxyEnabledRoutes.length === 0
            ? 'common:execution.noSupportedProxyRoute'
            : proxyPlan.mode === 'unavailable'
              ? isPureProxy(selectedAccount)
                  ? pureProxyChainStatuses?.[selectedAccount.address]?.status === 'not_found'
                      ? STAKING_ACCOUNT_CANDIDATE_ERRORS.pureProxyNotFound
                      : STAKING_ACCOUNT_CANDIDATE_ERRORS.noPureProxyController
                  : isMultisig(selectedAccount)
                    ? null
                    : !hasCapability(selectedAccount, 'can_send_direct')
                      ? STAKING_ACCOUNT_CANDIDATE_ERRORS.noStakingSigner
                      : null
              : null;

    const stakingAccountAddress = selectedRoute?.stakingAccountAddress ?? selectedAccount.address;
    const executionSignerAddress = selectedRoute?.executionSignerAddress ?? selectedAccount.address;
    const feePayer = feePayerForRoute(selectedRoute, selectedAccount, accounts);
    const feePayerAddress = feePayer?.address ?? null;
    const directExecution: DirectStakingExecution = {
        available: hasCapability(selectedAccount, 'can_send_direct'),
        unavailableReason: hasCapability(selectedAccount, 'can_send_direct')
            ? null
            : isPureProxy(selectedAccount)
              ? STAKING_ACCOUNT_CANDIDATE_ERRORS.noPureProxyController
              : isWatchOnly(selectedAccount)
                ? STAKING_ACCOUNT_CANDIDATE_ERRORS.watchOnlyCannotStake
                : STAKING_ACCOUNT_CANDIDATE_ERRORS.noStakingSigner,
    };
    const proxyExecution: StakingExecutionGroup = {
        mode: proxyPlan.mode,
        routes: proxyRoutes,
        selectedRouteId: proxySelectedRoute?.id,
        defaultRouteId: proxyDefaultRouteId,
        unavailableReason: proxyPlan.mode === 'unavailable' ? stakingUnavailableReason : null,
    };
    const actOnBehalfExecution: StakingExecutionGroup = {
        mode: actOnBehalfRoutes.length > 0 ? 'optional_proxy' : 'direct',
        routes: actOnBehalfRoutes,
        selectedRouteId: actOnBehalfSelectedRoute?.id,
        unavailableReason: null,
    };
    const effectiveExecution: EffectiveStakingExecution = {
        kind: actOnBehalfSelectedRoute ? 'act_on_behalf' : proxySelectedRoute ? 'proxy' : 'direct',
        stakingAccountAddress,
        executionSignerAddress,
        selectedExecutionRouteId: selectedRoute?.id,
        feePayer,
    };

    return {
        accountCandidates,
        selectedAccountAddress: selectedAccount.address,
        directExecution,
        proxyExecution,
        actOnBehalfExecution,
        effectiveExecution,
        stakingAccountAddress,
        executionSignerAddress,
        proxyExecutionMode: proxyPlan.mode,
        routes,
        selectedRouteId,
        defaultRouteId: proxyDefaultRouteId,
        stakingUnavailableReason,
        feePayerAddress,
        feePayer,
    };
}
