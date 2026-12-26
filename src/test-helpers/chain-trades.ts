/** What the staking pallet answered to trades of every size, from the cases that each Taoswap client runs, in rao. */
import shared from '../background/__fixtures__/swap_logic_vectors.json';
import type { Pool } from '../background/swap-pools';

const { tokens, trades } = shared.chain;
const rao = (units: number) => BigInt(Math.round(units * 1e9));
const netuidOf = (side: string) => (side === 'tao' ? 0 : tokens[side as keyof typeof tokens].netuid);

/** Free TAO is netuid 0 on either side. `limitRao` is the tightest limit the pallet fills the whole trade at. */
export const chainTrades = trades.map(({ sell, buy, amount_rao, output_rao, limit_rao }) => ({
    from: netuidOf(sell),
    to: netuidOf(buy),
    amountRao: String(amount_rao),
    outputRao: String(output_rao),
    limitRao: String(limit_rao),
}));

export function chainPool(netuid: number): Pool {
    const pool = tokens[`sn${netuid}` as keyof typeof tokens];
    return {
        taoRao: rao(pool.tao_in_pool),
        alphaRao: rao(pool.alpha_in_pool),
        taoWeight: pool.w_quote,
        feeRate: pool.fee_rate_u16,
        open: true,
    };
}
