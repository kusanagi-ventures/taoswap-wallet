import { EXTERNAL_RELAY, MIN_RELAY_BALANCE_RAO, RELAY_EXCLUDED_KINDS } from '../shared/constants';
import { isFinney } from '../shared/staking-preferences';
import type { NetworkConfig, VaultAccountPublicInfo } from '../shared/types';
import type { StakingFeeContext, StakingMevRelayFlags, StakingRelayMode } from './staking-fee-lines';
import { parseFeeRao } from './staking-fee-lines';
import { resolveMevAvailability, mevUnavailableTooltip, type MevUnavailableReason } from './mev-policy';
import type { StakingRoute } from '../shared/staking-transaction-routes';
import { routeCanMovePrice, stakingExecutionSupportsPersonalRelay } from '../shared/staking-transaction-routes';

export type PersonalRelayUnavailableReason =
    'no_personal_address' | 'account_not_found' | 'excluded_kind' | 'signer_is_relay';

export type RelayUnavailableReason =
    MevUnavailableReason | 'no_relay_service' | 'non_finney_external' | 'via_proxy' | PersonalRelayUnavailableReason;

export interface RelayAvailabilityResult {
    available: boolean;
    reason?: RelayUnavailableReason;
}

export interface RelayPolicyContext {
    isFinney: boolean;
    viaProxy: boolean;
    proxyDelay?: number;
    relayMode: StakingRelayMode;
    personalRelayAddress?: string | null;
    accounts: VaultAccountPublicInfo[];
    signerAddress?: string;
}

export interface PersonalRelayValidation {
    valid: boolean;
    reason?: PersonalRelayUnavailableReason;
}

export function canUseExternalRelay(network: NetworkConfig): boolean {
    return EXTERNAL_RELAY !== null && isFinney(network);
}

export function validatePersonalRelay(params: {
    address: string | undefined;
    accounts: VaultAccountPublicInfo[];
    signerAddress: string | undefined;
}): PersonalRelayValidation {
    const { address, accounts, signerAddress } = params;

    if (!address) {
        return { valid: false, reason: 'no_personal_address' };
    }

    const relayAccount = accounts.find((a) => a.address === address);
    if (!relayAccount) {
        return { valid: false, reason: 'account_not_found' };
    }

    if (RELAY_EXCLUDED_KINDS.has(relayAccount.signer.kind)) {
        return { valid: false, reason: 'excluded_kind' };
    }

    if (signerAddress && address === signerAddress) {
        return { valid: false, reason: 'signer_is_relay' };
    }

    return { valid: true };
}

export function resolveMevWrapperPaymentAddress(
    executionSignerAddress: string,
    personalRelayActive: boolean,
    relayAddress: string | undefined,
): string {
    return personalRelayActive && relayAddress ? relayAddress : executionSignerAddress;
}

export function isRelayEffective(
    ctx: Pick<StakingFeeContext, 'mevShield' | 'relayEnabled' | 'viaProxy' | 'operation' | 'relayMode' | 'proxyDelay'>,
): boolean {
    return (
        ctx.mevShield &&
        ctx.relayEnabled &&
        (ctx.relayMode === 'personal' ? stakingExecutionSupportsPersonalRelay(ctx.operation, ctx) : !ctx.viaProxy)
    );
}

export function resolveStakingMevRelayFlags(ctx: StakingFeeContext): StakingMevRelayFlags {
    const effectiveRelay = isRelayEffective(ctx);
    const isPersonal = effectiveRelay && ctx.relayMode === 'personal';
    return {
        useRelay: effectiveRelay,
        relayAddress: isPersonal ? (ctx.personalRelayAddress ?? undefined) : undefined,
        compensateRelayFee: isPersonal ? !ctx.viaProxy && ctx.compensateRelayFee : undefined,
    };
}

export function resolveWrapperFeePayerAddress(ctx: StakingFeeContext): string | null {
    if (!ctx.mevShield) return null;
    const { useRelay, relayAddress } = resolveStakingMevRelayFlags(ctx);
    if (useRelay && ctx.relayMode === 'external') return null;
    if (useRelay && relayAddress) return relayAddress;
    return ctx.executionSignerAddress;
}

export function computeRelayBalanceThresholdRao(ctx: StakingFeeContext): bigint {
    const { useRelay, compensateRelayFee } = resolveStakingMevRelayFlags(ctx);
    if (!useRelay || ctx.relayMode !== 'personal' || !ctx.personalRelayAddress) {
        return 0n;
    }
    if (compensateRelayFee) {
        return BigInt(MIN_RELAY_BALANCE_RAO);
    }
    const wrapperFee = parseFeeRao(ctx.wrapperFeeRao) ?? 0n;
    const minRelay = BigInt(MIN_RELAY_BALANCE_RAO);
    return wrapperFee > minRelay ? wrapperFee : minRelay;
}

export interface StakingMevRelayFields {
    mevShield: boolean;
    useRelay: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
}

export function normalizeStakingMevRelayFields(
    fields: {
        mevShield?: boolean;
        useRelay?: boolean;
        relayAddress?: string;
        compensateRelayFee?: boolean;
    },
    route: StakingRoute,
): StakingMevRelayFields {
    const requestedMev = Boolean(fields.mevShield);
    const effectiveMev = requestedMev && routeCanMovePrice(route);
    const requestedRelay = Boolean(fields.useRelay);
    const effectiveRelay = effectiveMev && requestedRelay;

    return {
        mevShield: effectiveMev,
        useRelay: effectiveRelay,
        relayAddress: effectiveRelay ? fields.relayAddress : undefined,
        compensateRelayFee: effectiveRelay ? fields.compensateRelayFee : undefined,
    };
}

export function relayUnavailableTooltip(reason: RelayUnavailableReason): string {
    switch (reason) {
        case 'no_relay_service':
            return 'common:relay.noRelayService';
        case 'non_finney_external':
            return 'common:relay.nonFinneyExternal';
        case 'via_proxy':
            return 'common:relay.viaProxy';
        case 'no_personal_address':
            return 'common:relay.noPersonalAddress';
        case 'account_not_found':
            return 'common:relay.accountNotFound';
        case 'excluded_kind':
            return 'common:relay.excludedKind';
        case 'signer_is_relay':
            return 'common:relay.signerIsRelay';
        default:
            return mevUnavailableTooltip(reason);
    }
}

export function resolveRelayServiceAvailability(
    route: StakingRoute,
    ctx: Pick<RelayPolicyContext, 'viaProxy' | 'proxyDelay'>,
): RelayAvailabilityResult {
    const mev = resolveMevAvailability(route);
    if (!mev.available) return { available: false, reason: mev.reason };
    if (!stakingExecutionSupportsPersonalRelay(route.operation, ctx)) {
        return { available: false, reason: 'via_proxy' };
    }
    return { available: true };
}

export function resolveRelayAvailability(
    route: StakingRoute,
    ctx: RelayPolicyContext,
    mode: StakingRelayMode,
): RelayAvailabilityResult {
    const serviceCheck = resolveRelayServiceAvailability(route, ctx);
    if (!serviceCheck.available) return serviceCheck;

    if (mode === 'external') {
        if (!EXTERNAL_RELAY) return { available: false, reason: 'no_relay_service' };
        if (ctx.viaProxy) return { available: false, reason: 'via_proxy' };
        if (!ctx.isFinney) {
            return { available: false, reason: 'non_finney_external' };
        }
        return { available: true };
    }

    const validation = validatePersonalRelay({
        address: ctx.personalRelayAddress ?? undefined,
        accounts: ctx.accounts,
        signerAddress: ctx.signerAddress,
    });
    if (!validation.valid) {
        return { available: false, reason: validation.reason };
    }

    return { available: true };
}
