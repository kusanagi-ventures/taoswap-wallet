import {
    buildStakingFeeLineDescriptors,
    type StakingFeeContext,
    type StakingFeeLineDescriptor,
} from '../../../../domain/staking-fee-lines';
import { resolveStakingMevRelayFlags } from '../../../../domain/relay-policy';
import { i18n } from '../../../../i18n';
import { getPriceImpactTone } from '../../../../shared/price-impact';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import type { FeeLineItem } from '../../../components/FeeBreakdown';
import { COPY, COPY_ROWS } from './stakeConstants';

function accountLabel(accounts: readonly VaultAccountPublicInfo[], address: string): string {
    return accounts.find((a) => a.address === address)?.label ?? address;
}

function networkFeeDescription(ctx: StakingFeeContext): string {
    return ctx.viaProxy && ctx.proxyDelay > 0
        ? i18n.t('fee.announceNetworkFee', { ns: 'common' })
        : i18n.t('fee.networkFee', { ns: 'common' });
}

function mevShieldDescription(ctx: StakingFeeContext): string {
    const { useRelay } = resolveStakingMevRelayFlags(ctx);
    if (useRelay && ctx.relayMode === 'personal') {
        return i18n.t('fee.relayWrapper', { ns: 'common' });
    }
    return i18n.t('fee.mevShieldWrapper', { ns: 'common' });
}

function descriptorToFeeLine(
    descriptor: StakingFeeLineDescriptor,
    ctx: StakingFeeContext,
    accounts: readonly VaultAccountPublicInfo[],
): FeeLineItem {
    const paidBy = descriptor.paidByAddress
        ? {
              address: descriptor.paidByAddress,
              label: accountLabel(accounts, descriptor.paidByAddress),
              description: (() => {
                  switch (descriptor.kind) {
                      case 'network_fee':
                          return networkFeeDescription(ctx);
                      case 'external_relay':
                          return i18n.t('fee.externalRelayService', { ns: 'common' });
                      case 'mev_shield':
                          return mevShieldDescription(ctx);
                      case 'relay_compensation':
                          return i18n.t('fee.relayCompensation', { ns: 'common' });
                      case 'amount':
                          return undefined;
                      default:
                          return undefined;
                  }
              })(),
          }
        : undefined;

    switch (descriptor.kind) {
        case 'amount':
            return {
                label: COPY.amountLabel,
                amountRao: descriptor.amountRao,
                type: 'transfer',
                paidBy,
            };
        case 'network_fee':
            return {
                label: COPY.feeLabel,
                amountRao: descriptor.amountRao,
                type: 'fee',
                paidBy,
            };
        case 'external_relay':
            return {
                label: COPY.mevRelayServiceFee,
                amountRao: descriptor.amountRao,
                type: 'fee',
                paidBy,
            };
        case 'mev_shield':
            return {
                label: COPY.mevShieldFee,
                amountRao: descriptor.amountRao,
                type: 'fee',
                paidBy,
                excludeFromTotal: descriptor.excludeFromTotal,
            };
        case 'relay_compensation':
            return {
                label: COPY.relayFeeLabel,
                amountRao: descriptor.amountRao,
                type: 'transfer',
                paidBy,
            };
        case 'price_impact':
            return {
                label:
                    ctx.operation === 'swap' && ctx.destPriceImpact
                        ? COPY_ROWS.sourcePriceImpact
                        : COPY_ROWS.priceImpact,
                displayValue: descriptor.displayValue,
                tone: descriptor.displayValue ? getPriceImpactTone(descriptor.displayValue) : undefined,
                type: 'info',
            };
        case 'dest_price_impact':
            return {
                label: COPY_ROWS.destPriceImpact,
                displayValue: descriptor.displayValue,
                tone: descriptor.displayValue ? getPriceImpactTone(descriptor.displayValue) : undefined,
                type: 'info',
            };
        case 'alpha_fee_note':
            return { label: COPY.alphaFeeNote, type: 'info', tooltip: COPY.alphaFeeNoteTooltip };
        default: {
            const unhandled: never = descriptor.kind;
            throw new Error(`Unhandled staking fee line kind: ${unhandled}`);
        }
    }
}

export function mapStakingFeeLines(ctx: StakingFeeContext, accounts: readonly VaultAccountPublicInfo[]): FeeLineItem[] {
    return buildStakingFeeLineDescriptors(ctx).map((descriptor) => descriptorToFeeLine(descriptor, ctx, accounts));
}

export function mapStakingConfirmFeeBreakdownLines(
    ctx: StakingFeeContext,
    accounts: readonly VaultAccountPublicInfo[],
): FeeLineItem[] {
    return buildStakingFeeLineDescriptors(ctx)
        .filter((descriptor) => descriptor.kind !== 'amount')
        .map((descriptor) => descriptorToFeeLine(descriptor, ctx, accounts));
}
