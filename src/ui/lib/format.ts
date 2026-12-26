/**
 * Popup client utilities: format.
 */
import type { DecodedCallArg, DecodedCallInfo, LimitOrder } from '../../shared/messages';

import { formatExtrinsicIndexDecimal, isImmortalEra, raoToTaoString, truncateMiddle } from '../../shared/utils';
import {
    CALL_ARGS,
    isPriceLimit,
    isRaoField,
    isAddressField,
    humanizeArgName,
    classifyStakingCall,
    lendingAmountName,
    resolveAmountUnit,
    sellsWholePosition,
    TAO_INPUT_METHODS,
} from '../../shared/call-labels';
import { LENDING_AMOUNTS, LENDING_SECTION, type LendingAmountName } from '../../shared/lending';
import { ROOT_SUBNET, SUBTENSOR_MODULE_PALLET, TAO_SUPPLY_RAO } from '../../shared/constants';
import type { DecodedStakingInfo, LockedSale, PureProxyHoldings, SweptRest } from '../../shared/types';
import { debug, errDetail } from '../../shared/logger';
import { i18n } from '../../i18n/index';
import { formatLimitOrder } from './limit-order';

export { formatExtrinsicIndexDecimal, truncateMiddle };

const AMOUNT_DECIMALS = 9;
const SMALL_PRICE_THRESHOLD = 0.0001;
const SMALL_PRICE_SIGNIFICANT_DIGITS = 4;
const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'] as const;

/** Format a numeric amount to a fixed number of decimal places (default 9). */
export function formatAmount(value: number, decimals: number = AMOUNT_DECIMALS): string {
    if (value === 0) return '0';
    return value.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
        useGrouping: true,
    });
}

/** Format a nullable TAO/alpha amount. Returns null for null/undefined. */
export function formatTao(value: number | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    return formatAmount(value);
}

/**
 * Format a percent change with an explicit sign. Below the two-decimal floor the digits round
 * away, so the sign is the only thing left carrying the direction: -0.005 → "-<0.01%".
 */
export function formatSignedPercentChange(value: number): string {
    if (!Number.isFinite(value) || value === 0) return '0.00%';
    const prefix = value > 0 ? '+' : '-';
    return Math.abs(value) < 0.01 ? `${prefix}<0.01%` : `${prefix}${Math.abs(value).toFixed(2)}%`;
}

/** Magnitude tiers for abbreviated market figures: market cap, volume, TAO in pool. */
const TAO_ABBREVIATION_TIERS = [
    { threshold: 1_000_000_000_000, suffix: 'T' },
    { threshold: 1_000_000_000, suffix: 'B' },
    { threshold: 1_000_000, suffix: 'M' },
    { threshold: 1_000, suffix: 'K' },
] as const;
const ABBREVIATED_FRACTION_DIGITS = 2;

/**
 * Format a market figure with a magnitude suffix. The single source for market cap, volume and
 * TAO in pool, so the same subnet reads the same way in the list and on its own page.
 *
 * Below the smallest tier this defers to `formatTaoCompact`: in a wallet, rounding a small
 * balance away is worse than carrying an extra digit.
 */
export function formatTaoAbbreviated(value: number): string {
    const abs = Math.abs(value);
    for (const { threshold, suffix } of TAO_ABBREVIATION_TIERS) {
        if (abs >= threshold) {
            const scaled = (value / threshold).toLocaleString('en-US', {
                maximumFractionDigits: ABBREVIATED_FRACTION_DIGITS,
            });
            return `${scaled}${suffix}`;
        }
    }
    return formatTaoCompact(value);
}

/** Format a TAO amount compactly: abbreviate large numbers, limit small decimals. */
function formatTaoCompact(value: number): string {
    if (value === 0) return '0';
    const abs = Math.abs(value);
    if (abs >= 1_000_000) {
        return (value / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
    }
    if (abs >= 1_000) {
        return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
    }
    if (abs >= 1) {
        return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
    }
    if (abs >= 0.0001) {
        return value.toLocaleString('en-US', { maximumFractionDigits: 6 });
    }
    return value.toLocaleString('en-US', { maximumFractionDigits: 9 });
}

/** Format a TAO-denominated price for compact market displays. */
export function formatTaoPriceCompact(value: number): string {
    if (!Number.isFinite(value)) return '0';
    if (value === 0) return '0';

    const abs = Math.abs(value);
    if (abs < SMALL_PRICE_THRESHOLD) {
        return formatTinyDecimal(value, SMALL_PRICE_SIGNIFICANT_DIGITS);
    }

    return formatTaoCompact(value);
}

function formatTinyDecimal(value: number, significantDigits: number): string {
    const sign = value < 0 ? '-' : '';
    const fixed = Math.abs(value).toFixed(18);
    const fractional = fixed.slice(2);
    const firstSignificantIndex = fractional.search(/[1-9]/);

    if (firstSignificantIndex < 0) return '0';

    const zeroCount = firstSignificantIndex;
    const significant =
        fractional.slice(firstSignificantIndex, firstSignificantIndex + significantDigits).replace(/0+$/, '') || '0';
    return `${sign}0.0${toSubscriptNumber(zeroCount)}${significant}`;
}

function toSubscriptNumber(value: number): string {
    return String(value)
        .split('')
        .map((digit) => SUBSCRIPT_DIGITS[Number(digit)])
        .join('');
}

function fiatFractionDigits(currencyCode: string): number {
    return (
        new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: currencyCode.toUpperCase(),
        }).resolvedOptions().maximumFractionDigits ?? 2
    );
}

export function formatFiat(
    tao: number | null | undefined,
    pricePerTao: number | null | undefined,
    currencyCode: string,
): string | null {
    if (tao == null || pricePerTao == null || pricePerTao === 0) return null;
    const value = tao * pricePerTao;
    const digits = fiatFractionDigits(currencyCode);
    return new Intl.NumberFormat('en-US', {
        style: 'decimal',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    }).format(value);
}

export function formatFiatZero(currencyCode: string): string {
    const digits = fiatFractionDigits(currencyCode);
    return new Intl.NumberFormat('en-US', {
        style: 'decimal',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    }).format(0);
}

export function formatFiatWithSymbol(
    tao: number | null | undefined,
    pricePerTao: number | null | undefined,
    currencyCode: string,
): string | null {
    if (tao == null || pricePerTao == null || pricePerTao === 0) return null;
    const value = tao * pricePerTao;
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currencyCode.toUpperCase(),
    }).format(value);
}

export function formatFiatWithSymbolZero(currencyCode: string): string {
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currencyCode.toUpperCase(),
    }).format(0);
}

/** Resolve an address to a wallet account label, falling back to truncated address. */
export function resolveAddressLabel(
    address: string,
    accounts: ReadonlyArray<{ address: string; label: string }>,
    headLen = 8,
    tailLen = 8,
): string {
    const acct = accounts.find((a) => a.address === address);
    return acct?.label || truncateMiddle(address, headLen, tailLen);
}

export function safeJson(value: unknown): string {
    try {
        return JSON.stringify(value, null, 2);
    } catch (err) {
        debug('[format]', 'stringify for safeJson failed', errDetail(err));
        return String(value);
    }
}

/* ── Call arg formatting ── */

/** Which branch of `utility.if_else` a decoded call is, the second running only when the first fails; null for any other call. */
export function innerCallRole({ section, method, innerCalls }: CallContext, index: number): string | null {
    if (section !== 'utility' || method !== 'ifElse' || innerCalls?.length !== 2) return null;
    return humanizeArgName(['main', 'fallback'][index]);
}

/** Every call nested in `root`, depth first, each with the branch it is of an `if_else`. */
export function nestedCalls(root: DecodedCallInfo): { call: DecodedCallInfo; role: string | null }[] {
    return (root.innerCalls ?? []).flatMap((call, i) => [{ call, role: innerCallRole(root, i) }, ...nestedCalls(call)]);
}

export const ARG_TRUNCATE = { head: 10, tail: 8 } as const;

export interface FormattedArg {
    label: string;
    value: string;
    rawValue: string;
    kind: 'address' | 'amount' | 'plain';
    /** Every part of it, whole, for a place that prints them one a line. */
    lines?: string[];
}

export interface CallContext {
    section: string;
    method: string;
    innerCalls?: readonly unknown[];
    limitOrder?: LimitOrder;
}

/** The amounts that one lending call uses otherwise than the others: a long closed at a loss buys nothing back. */
const LENDING_LABELS_BY_CALL: Readonly<Record<string, string>> = {
    'openShortWithRootStake.collateral': 'approval:sign.lendingRootCollateral',
    'closeBuyLongV2.max_tao_in': 'approval:sign.lendingBalanceAdds',
};

/** An amount of the lending call `method` as its signer reads it, in its own unit. */
export function formatLendingAmount(
    method: string,
    name: LendingAmountName,
    rao: bigint,
): { label: string; amount: string; unit: string } {
    const { label, unit } = LENDING_AMOUNTS[name];
    const unlimited = name === 'max_tao_in' && rao >= TAO_SUPPLY_RAO;
    return {
        label: i18n.t(LENDING_LABELS_BY_CALL[`${method}.${name}`] ?? label),
        amount: unlimited ? i18n.t('approval:sign.lendingNoLimit') : raoToTaoString(rao),
        unit: unlimited ? '' : unit,
    };
}

/** What destroying a Pure Proxy loses for good, in a sentence. */
export function formatDestroyedHoldings({ taoRao, stakes, lendingPositions }: PureProxyHoldings): string {
    const held = [
        ...(BigInt(taoRao) > 0n ? [`${raoToTaoString(BigInt(taoRao))} TAO`] : []),
        ...stakes.map(
            ({ netuid, amountRao }) =>
                `${raoToTaoString(BigInt(amountRao))} ${netuid === ROOT_SUBNET.netuid ? 'TAO' : 'Alpha'} (SN${netuid})`,
        ),
        ...(lendingPositions > 0
            ? [i18n.t('accounts:pureProxy.details.holdsLending', { count: lendingPositions })]
            : []),
    ];
    return i18n.t('accounts:pureProxy.details.destroyHasFundsDescription', { holdings: held.join(', ') });
}

/** What a lock holds of the stake a call sells, in a sentence for each subnet. */
export function formatLockedSales(sales: readonly LockedSale[]): string[] {
    return sales.map(({ netuid, isWhole }) =>
        i18n.t(`staking:confirm.${isWhole ? 'lockedSaleWhole' : 'lockedSalePart'}`, { netuid }),
    );
}

/** What the network sells along with each partial sale, in a sentence. Of several, each names its subnet. */
export function formatSweptRests(rests: readonly SweptRest[]): string[] {
    return rests.map(({ netuid, amountRao, minimumRao }) => {
        const amount = `${raoToTaoString(BigInt(amountRao))} ${netuid === ROOT_SUBNET.netuid ? 'TAO' : 'Alpha'}`;
        return i18n.t('staking:confirm.sweptRestWarning', {
            amount: rests.length > 1 ? `${amount}, SN${netuid}` : amount,
            minimum: `${raoToTaoString(BigInt(minimumRao))} TAO`,
        });
    });
}

/** A purchase accepts any price from a limit above every TAO there will be, a sale from none at all. */
function acceptsAnyPrice(callName: string, limitPriceRao: bigint): boolean {
    return TAO_INPUT_METHODS.has(callName) ? limitPriceRao >= TAO_SUPPLY_RAO : limitPriceRao === 0n;
}

/** The worst price a staking call accepts, in the unit it is quoted in, or that it accepts any. */
export function formatStakingLimit({
    callName,
    netuid,
    destinationNetuid,
    limitPriceRao,
}: Pick<DecodedStakingInfo, 'callName' | 'netuid' | 'destinationNetuid' | 'limitPriceRao'>): string {
    const rao = limitPriceRao == null ? null : BigInt(limitPriceRao);
    if (rao === null || acceptsAnyPrice(callName, rao)) return i18n.t('approval:sign.anyPrice');
    const args = [
        { name: 'netuid', value: String(netuid) },
        ...(destinationNetuid === undefined ? [] : [{ name: 'destination_netuid', value: String(destinationNetuid) }]),
    ];
    return `${raoToTaoString(rao)} ${resolveAmountUnit(SUBTENSOR_MODULE_PALLET, callName, args, 'limit_price')}`;
}

/** A staking call's whole position or absent limit in words, null for a figure that reads as it is. */
function stakingExtreme({ section, method }: CallContext, name: string, value: string): string | null {
    if (section !== SUBTENSOR_MODULE_PALLET) return null;
    const isLimit = isPriceLimit(name);
    if (isLimit && value === '') return i18n.t('approval:sign.anyPrice');
    if (classifyStakingCall(method) === 'other') return null;
    if (isLimit) return acceptsAnyPrice(method, BigInt(value)) ? i18n.t('approval:sign.anyPrice') : null;
    return sellsWholePosition(method, value) ? i18n.t('approval:sign.amountAll') : null;
}

export function formatCallArgs(
    args: readonly DecodedCallArg[],
    accounts?: ReadonlyArray<{ address: string; label: string }>,
    callContext?: CallContext,
): FormattedArg[] {
    const result: FormattedArg[] = [];
    const listsNestedCalls = Boolean(callContext?.innerCalls?.length);
    for (const arg of args) {
        // The calls it holds are listed on their own once decoded, and an option it leaves out says nothing of them.
        if (listsNestedCalls && (CALL_ARGS.includes(arg.name) || arg.value === '')) continue;
        if (callContext?.limitOrder && arg.name === 'order') {
            result.push(...formatLimitOrder(callContext.limitOrder));
            continue;
        }
        const lendingAmount = lendingAmountName(callContext?.section, arg.name);
        if (callContext && lendingAmount && /^\d+$/.test(arg.value)) {
            const shown = formatLendingAmount(callContext.method, lendingAmount, BigInt(arg.value));
            result.push({
                label: shown.label,
                value: `${shown.amount} ${shown.unit}`.trim(),
                rawValue: arg.value,
                kind: 'amount',
            });
            continue;
        }
        const ofBasketSale = callContext?.section === SUBTENSOR_MODULE_PALLET && callContext.method === 'redeemBasket';
        if (ofBasketSale && arg.name === 'shares' && /^\d*$/.test(arg.value)) {
            result.push({
                label: humanizeArgName(arg.name),
                // The chain sells every share when none is counted.
                value: arg.value ? BigInt(arg.value).toLocaleString('en-US') : i18n.t('approval:sign.amountAll'),
                rawValue: arg.value,
                kind: 'amount',
            });
            continue;
        }
        const label =
            ofBasketSale && arg.name === 'minTaoOut'
                ? i18n.t(LENDING_AMOUNTS.min_tao_out.label)
                : humanizeArgName(arg.name);
        const isRao = callContext?.section !== LENDING_SECTION && isRaoField(arg.name) && /^\d*$/.test(arg.value);
        const inWords = isRao && callContext ? stakingExtreme(callContext, arg.name, arg.value) : null;
        if (isAddressField(arg.name)) {
            const displayValue = accounts
                ? resolveAddressLabel(arg.value, accounts)
                : truncateMiddle(arg.value, ARG_TRUNCATE.head, ARG_TRUNCATE.tail);
            result.push({ label, value: displayValue, rawValue: arg.value, kind: 'address' });
        } else if (isRao && (inWords || arg.value)) {
            const unit = callContext
                ? resolveAmountUnit(callContext.section, callContext.method, args, arg.name)
                : 'TAO';
            try {
                result.push({
                    label,
                    value: inWords ?? `${raoToTaoString(BigInt(arg.value))} ${unit}`,
                    rawValue: arg.value,
                    kind: 'amount',
                });
            } catch (err) {
                debug('[format]', 'format decoded rao argument failed', errDetail(err));
                result.push({
                    label,
                    value: truncateMiddle(arg.value, ARG_TRUNCATE.head, ARG_TRUNCATE.tail),
                    rawValue: arg.value,
                    kind: 'plain',
                });
            }
        } else {
            const value = truncateMiddle(arg.value, ARG_TRUNCATE.head, ARG_TRUNCATE.tail);
            const lines = arg.parts && value !== arg.value ? { lines: arg.parts } : {};
            result.push({ label, value, rawValue: arg.value, kind: 'plain', ...lines });
        }
    }
    return result;
}

/** Whether a call has arguments to print beside the calls it holds. */
export function hasOwnArgs(call: DecodedCallInfo): boolean {
    return formatCallArgs(call.args, undefined, call).length > 0;
}

/** Decode a Substrate era hex value into a human-readable lifetime description. */
export function decodeEra(eraHex: string): string {
    if (isImmortalEra(eraHex)) return i18n.t('approval:sign.detailsImmortal');
    const raw = eraHex.startsWith('0x') ? eraHex.slice(2) : eraHex;
    const first = parseInt(raw.slice(0, 2), 16);
    const second = parseInt(raw.slice(2, 4), 16);
    const encoded = first + (second << 8);
    const period = 2 << (encoded % (1 << 4));
    return i18n.t('approval:sign.detailsMortalEra', { blocks: period });
}

export function formatDecodedCall(info: DecodedCallInfo): Record<string, unknown> {
    return {
        pallet: info.section,
        method: info.method,
        args: Object.fromEntries(info.args.map((a) => [a.name, a.value])),
        ...(info.innerCalls?.length ? { innerCalls: info.innerCalls.map(formatDecodedCall) } : {}),
    };
}
