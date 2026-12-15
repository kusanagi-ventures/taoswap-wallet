import { EXTERNAL_RELAY, FEE_RESERVE_FALLBACK_RAO } from '../shared/constants';
import { debug } from '../shared/logger';
import type { StakingRouteOperation } from '../shared/staking-transaction-routes';
import { resolveProxyNetworkFeePayerAddress } from './proxy-network-fee-payer';
import { resolveStakingMevRelayFlags, resolveWrapperFeePayerAddress } from './relay-policy';

export type StakingFeeOperation = StakingRouteOperation;
export type StakingRelayMode = 'external' | 'personal';

export interface StakingFeeContext {
    operation: StakingFeeOperation;
    innerFeeRao?: string | null;
    wrapperFeeRao?: string | null;
    mevShield: boolean;
    relayEnabled: boolean;
    relayMode: StakingRelayMode;
    compensateRelayFee: boolean;
    viaProxy: boolean;
    proxyDelay: number;
    realPaysFee: boolean;
    stakingAccountAddress: string;
    executionSignerAddress: string;
    personalRelayAddress?: string | null;
    alphaFeeAvailable?: boolean;
    confirmAmountRao?: string | null;
    priceImpact?: string | null;
    destPriceImpact?: string | null;
}

export type StakingFeeLineKind =
    | 'amount'
    | 'network_fee'
    | 'external_relay'
    | 'mev_shield'
    | 'relay_compensation'
    | 'price_impact'
    | 'dest_price_impact'
    | 'alpha_fee_note';

export interface StakingFeeLineDescriptor {
    kind: StakingFeeLineKind;
    amountRao?: string;
    paidByAddress?: string;
    excludeFromTotal?: boolean;
    displayValue?: string;
}

export interface StakingMevRelayFlags {
    useRelay: boolean;
    relayAddress?: string;
    compensateRelayFee?: boolean;
}

export interface StakeBuyFundingParams {
    ctx: StakingFeeContext;
    stakeAmountRao: bigint;
    balances: Record<string, bigint | null>;
}

export interface StakeBuyFundingResult {
    fundingOk: boolean;
    underfundedAddresses: string[];
    stakingAccountUnderfunded: boolean;
    feePayerInsufficient: boolean;
}

export function parseFeeRao(value: string | null | undefined): bigint | null {
    if (value == null || value === '') return null;
    if (!/^\d+$/.test(value)) {
        debug('[staking-fee-lines]', 'parseFeeRao: invalid fee string', { value });
        return null;
    }
    return BigInt(value);
}

function addToAllocation(allocation: Record<string, bigint>, address: string, amount: bigint): void {
    allocation[address] = (allocation[address] ?? 0n) + amount;
}

export function resolveInnerNetworkFeePayerAddress(ctx: StakingFeeContext): string {
    return resolveProxyNetworkFeePayerAddress({
        viaProxy: ctx.viaProxy,
        proxyDelay: ctx.proxyDelay,
        realPaysFee: ctx.realPaysFee,
        stakingAccountAddress: ctx.stakingAccountAddress,
        executionSignerAddress: ctx.executionSignerAddress,
    });
}

export function computeFeeReserveAllocation(ctx: StakingFeeContext): Record<string, bigint> {
    const allocation: Record<string, bigint> = {};
    const { useRelay, compensateRelayFee } = resolveStakingMevRelayFlags(ctx);

    const innerFee = parseFeeRao(ctx.innerFeeRao);
    if (innerFee != null && innerFee > 0n) {
        addToAllocation(allocation, resolveInnerNetworkFeePayerAddress(ctx), innerFee);
    }

    if (ctx.mevShield && useRelay && ctx.relayMode === 'external') {
        addToAllocation(allocation, ctx.executionSignerAddress, BigInt(EXTERNAL_RELAY?.feeRao ?? '0'));
    }

    const wrapperFee = parseFeeRao(ctx.wrapperFeeRao);
    if (wrapperFee != null && wrapperFee > 0n) {
        if (ctx.mevShield && !useRelay) {
            addToAllocation(allocation, ctx.executionSignerAddress, wrapperFee);
        } else if (ctx.mevShield && useRelay && ctx.relayMode === 'personal' && compensateRelayFee) {
            addToAllocation(allocation, ctx.executionSignerAddress, wrapperFee);
        }
    }

    return allocation;
}

export function computeUserChargedFeeRao(ctx: StakingFeeContext): bigint {
    return Object.values(computeFeeReserveAllocation(ctx)).reduce((sum, v) => sum + v, 0n);
}

function showMevShieldLine(ctx: StakingFeeContext): boolean {
    const wrapperFee = parseFeeRao(ctx.wrapperFeeRao);
    if (!ctx.mevShield || wrapperFee == null || wrapperFee <= 0n) return false;
    const { useRelay, compensateRelayFee } = resolveStakingMevRelayFlags(ctx);
    if (!useRelay) return true;
    if (ctx.relayMode === 'personal' && !compensateRelayFee) return true;
    return false;
}

function mevShieldExcludeFromTotal(ctx: StakingFeeContext): boolean {
    const { useRelay, compensateRelayFee } = resolveStakingMevRelayFlags(ctx);
    return useRelay && ctx.relayMode === 'personal' && !compensateRelayFee && Boolean(ctx.personalRelayAddress);
}

export function buildStakingFeeLineDescriptors(ctx: StakingFeeContext): StakingFeeLineDescriptor[] {
    const lines: StakingFeeLineDescriptor[] = [];
    const { useRelay, compensateRelayFee } = resolveStakingMevRelayFlags(ctx);

    if (ctx.operation === 'stake' && ctx.confirmAmountRao) {
        lines.push({
            kind: 'amount',
            amountRao: ctx.confirmAmountRao,
            paidByAddress: ctx.stakingAccountAddress,
        });
    }

    const innerFee = parseFeeRao(ctx.innerFeeRao);
    if (innerFee != null && innerFee > 0n) {
        lines.push({
            kind: 'network_fee',
            amountRao: ctx.innerFeeRao!,
            paidByAddress: resolveInnerNetworkFeePayerAddress(ctx),
        });
    }

    if (ctx.mevShield && useRelay && ctx.relayMode === 'external') {
        lines.push({
            kind: 'external_relay',
            amountRao: EXTERNAL_RELAY?.feeRao ?? '0',
            paidByAddress: ctx.executionSignerAddress,
        });
    }

    if (showMevShieldLine(ctx)) {
        const wrapperPayer = resolveWrapperFeePayerAddress(ctx);
        if (wrapperPayer) {
            lines.push({
                kind: 'mev_shield',
                amountRao: ctx.wrapperFeeRao!,
                paidByAddress: wrapperPayer,
                excludeFromTotal: mevShieldExcludeFromTotal(ctx),
            });
        }
    }

    const wrapperFee = parseFeeRao(ctx.wrapperFeeRao);
    if (
        ctx.mevShield &&
        useRelay &&
        ctx.relayMode === 'personal' &&
        compensateRelayFee &&
        wrapperFee != null &&
        wrapperFee > 0n
    ) {
        lines.push({
            kind: 'relay_compensation',
            amountRao: ctx.wrapperFeeRao!,
            paidByAddress: ctx.executionSignerAddress,
        });
    }

    if (ctx.priceImpact) {
        lines.push({
            kind: 'price_impact',
            displayValue: ctx.priceImpact,
        });
    }

    if (ctx.destPriceImpact) {
        lines.push({
            kind: 'dest_price_impact',
            displayValue: ctx.destPriceImpact,
        });
    }

    if (ctx.alphaFeeAvailable) {
        lines.push({ kind: 'alpha_fee_note' });
    }

    return lines;
}

export function evaluateStakeBuyFunding(params: StakeBuyFundingParams): StakeBuyFundingResult {
    const { ctx, stakeAmountRao, balances } = params;

    if (stakeAmountRao <= 0n) {
        return {
            fundingOk: true,
            underfundedAddresses: [],
            stakingAccountUnderfunded: false,
            feePayerInsufficient: false,
        };
    }

    if (parseFeeRao(ctx.innerFeeRao) == null) {
        const fallbackReserve = BigInt(FEE_RESERVE_FALLBACK_RAO);
        const stakingBalance = balances[ctx.stakingAccountAddress];
        const stakingAccountUnderfunded = stakingBalance == null || stakingBalance < stakeAmountRao + fallbackReserve;

        const innerPayer = resolveInnerNetworkFeePayerAddress(ctx);
        const underfundedAddresses: string[] = [];
        if (stakingAccountUnderfunded) {
            underfundedAddresses.push(ctx.stakingAccountAddress);
        }

        let feePayerInsufficient = false;
        if (innerPayer !== ctx.stakingAccountAddress) {
            const payerBalance = balances[innerPayer];
            const payerUnderfunded = payerBalance == null || payerBalance < fallbackReserve;
            if (payerUnderfunded) {
                underfundedAddresses.push(innerPayer);
                if (!stakingAccountUnderfunded) {
                    feePayerInsufficient = true;
                }
            }
        }

        return {
            fundingOk: underfundedAddresses.length === 0,
            underfundedAddresses,
            stakingAccountUnderfunded,
            feePayerInsufficient,
        };
    }

    let allocation = computeFeeReserveAllocation(ctx);
    if (Object.keys(allocation).length === 0) {
        allocation = { [ctx.stakingAccountAddress]: BigInt(FEE_RESERVE_FALLBACK_RAO) };
    }

    const required: Record<string, bigint> = {};
    required[ctx.stakingAccountAddress] = stakeAmountRao + (allocation[ctx.stakingAccountAddress] ?? 0n);
    for (const [address, amount] of Object.entries(allocation)) {
        if (address === ctx.stakingAccountAddress) continue;
        required[address] = amount;
    }

    const underfundedAddresses = Object.keys(required).filter((address) => {
        const balance = balances[address];
        return balance == null || balance < required[address]!;
    });

    const fundingOk = underfundedAddresses.length === 0;
    const stakingAccountUnderfunded = underfundedAddresses.includes(ctx.stakingAccountAddress);

    return {
        fundingOk,
        underfundedAddresses,
        stakingAccountUnderfunded,
        feePayerInsufficient: !fundingOk && !stakingAccountUnderfunded,
    };
}
