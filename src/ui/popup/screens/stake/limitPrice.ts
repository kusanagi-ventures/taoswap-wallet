/**
 * The price limits an order signs. The runtime holds one against the price the order leaves behind it, never against the
 * one it paid, so the tolerance is counted from there: what is left of it covers the trades that land before.
 */
import { RAO_PER_TAO, ROOT_SUBNET } from '../../../../shared/constants';
import type { SimulateSwapResult } from '../../../../shared/messages';
import type { StakingOperation } from './stakeSides';

/** The subnets whose pools an order goes through: the one it sells to, the one it buys from. Root has none. */
export interface OrderPools {
    sold: number | null;
    bought: number | null;
}

export function orderPools(
    operation: StakingOperation,
    selectedNetuid: number | null,
    destNetuid: number | null,
): OrderPools {
    const pool = (netuid: number | null) => (netuid === ROOT_SUBNET.netuid ? null : netuid);
    if (operation === 'stake') return { sold: null, bought: pool(selectedNetuid) };
    if (operation === 'unstake') return { sold: pool(selectedNetuid), bought: null };
    if (selectedNetuid === destNetuid) return { sold: null, bought: null };
    return { sold: pool(selectedNetuid), bought: pool(destNetuid) };
}

/** The most TAO per alpha a purchase may leave behind. Rounded up: one rao under, the purchase alone would pass it. */
export function calcLimitPriceStake(price: number, slippagePercent: number): string {
    return price > 0 ? Math.ceil(price * (1 + slippagePercent / 100) * RAO_PER_TAO).toString() : '0';
}

/** The least TAO per alpha a sale may leave behind. */
export function calcLimitPriceUnstake(price: number, slippagePercent: number): string {
    return price > 0 ? Math.floor(price * (1 - slippagePercent / 100) * RAO_PER_TAO).toString() : '0';
}

type QuotedPool = Pick<SimulateSwapResult, 'price' | 'taoReserveRao' | 'alphaReserveRao'>;

/** The pool as a quoted swap leaves it to the next call of a batch, the fee of a sale having gone through it too. */
export function poolLeftBy(quote: SimulateSwapResult, sells: boolean): QuotedPool {
    const [tao, alpha] = [BigInt(quote.taoAmountRao), BigInt(quote.alphaAmountRao)];
    return {
        price: quote.priceAfter ?? quote.price,
        taoReserveRao: String(BigInt(quote.taoReserveRao) + (sells ? -tao : tao)),
        alphaReserveRao: String(BigInt(quote.alphaReserveRao) + (sells ? alpha : -alpha)),
    };
}

/**
 * The least alpha a swap between two subnets may buy per alpha sold. The runtime takes no limit over the ratio of the two
 * prices, and bounds the swap by a closed form on the reserves alone, without the fee nor the weights of the pools.
 */
export function calcLimitPriceSwap(
    from: QuotedPool,
    to: QuotedPool,
    sourceAlphaRao: string,
    slippagePercent: number,
): string {
    const [fromTao, fromAlpha] = [Number(from.taoReserveRao), Number(from.alphaReserveRao)];
    const [toTao, toAlpha] = [Number(to.taoReserveRao), Number(to.alphaReserveRao)];
    const bound = (toAlpha * fromTao) / (toTao * fromAlpha + Number(sourceAlphaRao) * (fromTao + toTao));
    return calcLimitPriceUnstake(Math.min(from.price / to.price, bound), slippagePercent);
}

/** The limit when nothing says where the order leaves the price: the tolerance from the price it finds. */
export function spotLimitPrice(
    { sold, bought }: OrderPools,
    alphaPrices: Record<string, number>,
    slippagePercent: number,
): string {
    const soldPrice = alphaPrices[String(sold)] ?? 0;
    const boughtPrice = alphaPrices[String(bought)] ?? 0;
    if (sold === null) return calcLimitPriceStake(boughtPrice, slippagePercent);
    if (bought === null) return calcLimitPriceUnstake(soldPrice, slippagePercent);
    return boughtPrice > 0 ? calcLimitPriceUnstake(soldPrice / boughtPrice, slippagePercent) : '0';
}
