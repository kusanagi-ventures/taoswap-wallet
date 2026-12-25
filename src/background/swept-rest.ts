/**
 * What `remove_stake` and `remove_stake_limit` sell besides their amount: a rest worth under a nominator's minimum, without
 * a limit (`clear_small_nomination_if_required`). A move, a swap and a transfer leave it where it is.
 * And what a lock holds of the stake that a call sells.
 */
import { POOL_FEE_SCALE, RAO_PER_TAO, ROOT_SUBNET } from '../shared/constants';
import { accountAddressesEqual } from '../shared/identity';
import type { StakeSale } from '../shared/messages';
import type { LockedSale, SweptRest } from '../shared/types';
import { fetchStakePositions, invalidateStakePositions } from './balance';
import { type ChainHandle, getChainHandle, type RawDecodedCall } from './chain';
import { CALLS, CONSTANTS, PALLETS, STORAGE } from './chain/pallets';
import { callsRunBy, multisigAccountOf } from './chain-utils';
import { fetchStakeAvailability } from './lock-state';
import { fetchPools, type Pool, quoteSwap } from './swap-pools';

/** The factor's unit: `NominatorMinRequiredStake` counts millionths of the least stake. */
const MINIMUM_FACTOR_SCALE = 1_000_000n;

/** The part of a stake that the chain sells after a sale, zero when it stays. `priceAfter` is the price the sale leaves. */
export function sweptRest({
    stakeRao,
    soldRao,
    priceAfter,
    feeRate,
    minimumRao,
    ownsValidator,
}: {
    stakeRao: bigint;
    soldRao: bigint;
    priceAfter: number;
    feeRate: number;
    minimumRao: bigint;
    ownsValidator: boolean;
}): bigint {
    const rest = stakeRao - soldRao;
    const isSmall = Number(rest) < Math.floor(Number(minimumRao) / priceAfter);
    const fee = (rest * BigInt(feeRate)) / POOL_FEE_SCALE;
    // The fee is sold too, for the block's author. The pool pays no less than a rao: short of it, the chain leaves the rest.
    const sells = Number(fee > 0n ? fee : rest) * priceAfter >= 1;
    return isSmall && sells && !ownsValidator ? rest : 0n;
}

/** A sale out of the stake of `account`, whole when it has no amount. */
type AccountSale = Omit<StakeSale, 'amountRao'> & { account: string; amountRao?: string };

/** Unsure when an earlier call that is no sale may have changed its stake or its price. */
type CarriedSale = AccountSale & { isUnsure: boolean };

const SALES: ReadonlySet<string> = new Set([
    CALLS.SubtensorModule.remove_stake,
    CALLS.SubtensorModule.remove_stake_limit,
    CALLS.SubtensorModule.remove_stake_full_limit,
]);

function isSale({ palletName, methodName }: RawDecodedCall): boolean {
    return palletName === PALLETS.SubtensorModule && SALES.has(methodName);
}

/** Whether a call surely leaves the stakes and the pool of a subnet as they are. */
function sparesSubnet({ palletName, args }: RawDecodedCall, netuid: number): boolean {
    if (palletName === PALLETS.Balances || palletName === PALLETS.System) return true;
    const named = [args.netuid, args.origin_netuid, args.destination_netuid].filter((value) => value !== undefined);
    return palletName === PALLETS.SubtensorModule && named.length > 0 && !named.includes(netuid);
}

/** The sales that `root` makes, in order, each out of the stake of the account it acts for. */
function salesIn(root: RawDecodedCall, address: string): CarriedSale[] {
    const multisig = multisigAccountOf(root, address);
    if (multisig) return (root.innerCalls ?? []).flatMap((inner) => salesIn(inner, multisig));
    const run = callsRunBy(root);
    return run.flatMap(({ call, realAddress }, i) => {
        if (!isSale(call)) return [];
        const { hotkey, netuid, amount_unstaked, limit_price } = call.args as {
            hotkey: string;
            netuid: number;
            amount_unstaked?: bigint;
            limit_price?: bigint;
        };
        const isUnsure = run
            .slice(0, i)
            .some((earlier) => !isSale(earlier.call) && !sparesSubnet(earlier.call, netuid));
        return [
            {
                isUnsure,
                account: realAddress ?? address,
                hotkey,
                netuid,
                amountRao: amount_unstaked?.toString(),
                limitPriceRao: limit_price?.toString(),
            },
        ];
    });
}

/** The least TAO that the chain lets a nominator leave staked. */
async function readNominatorMinimum(chain: ChainHandle): Promise<bigint> {
    const leastStake = chain.getConstant(PALLETS.SubtensorModule, CONSTANTS.SubtensorModule.InitialMinStake) as bigint;
    const factor = (await chain.getStorage(
        PALLETS.SubtensorModule,
        STORAGE.SubtensorModule.NominatorMinRequiredStake,
    )) as bigint;
    return (leastStake * factor) / MINIMUM_FACTOR_SCALE;
}

/** Every stake of an account, so that the node does not learn which one is sold before MEV Shield hides the order. */
async function readStakes(chain: ChainHandle, rpcEndpoint: string, account: string) {
    // An order may have changed the positions kept in memory.
    invalidateStakePositions(account, rpcEndpoint);
    const [positions, availability] = await Promise.all([
        fetchStakePositions(account, rpcEndpoint),
        fetchStakeAvailability(rpcEndpoint, account, { requireRuntime: true }),
    ]);
    if (!positions) throw new Error('The stake positions could not be read.');
    const hotkeys = [...new Set(positions.map(({ hotkey }) => hotkey))];
    const owners = (await chain.batchGetStorage(
        PALLETS.SubtensorModule,
        STORAGE.SubtensorModule.Owner,
        hotkeys.map((hotkey) => [hotkey]),
    )) as (string | undefined)[];
    return { positions, availability, owners: new Map(hotkeys.map((hotkey, i) => [hotkey, owners[i]])) };
}

type Stakes = Awaited<ReturnType<typeof readStakes>>;

/** What a sale takes out of its stake, `restRao` of it because the chain sells the rest. */
type Outcome = AccountSale & { goneRao: bigint; restRao: bigint };

const goneIn = (outcomes: Outcome[]) => outcomes.reduce((sum, { goneRao }) => sum + goneRao, 0n);

/** How a sale ends after the `earlier` ones of its subnet, null when that cannot be told. */
function outcomeOf(
    sale: AccountSale,
    earlier: Outcome[],
    { positions, availability, owners }: Stakes,
    pool: Pool | undefined,
    minimumRao: bigint,
): Outcome | null {
    const { account, hotkey, netuid, amountRao, limitPriceRao } = sale;
    const position = positions.find((held) => held.netuid === netuid && accountAddressesEqual(held.hotkey, hotkey));
    if (!position) return null;

    const ofAccount = earlier.filter((other) => accountAddressesEqual(other.account, account));
    const ofStake = ofAccount.filter((other) => accountAddressesEqual(other.hotkey, hotkey));
    const stakeRao = BigInt(position.alphaAmountRao) - goneIn(ofStake);
    const availableRao = BigInt(availability[netuid]?.availableRao ?? 0) - goneIn(ofAccount);
    const askedRao = amountRao === undefined ? stakeRao : BigInt(amountRao);
    // Asked for more than the stake, `remove_stake` sells it whole and `remove_stake_limit` is refused.
    const soldRao = limitPriceRao === undefined && askedRao > stakeRao ? stakeRao : askedRao;
    if (soldRao > stakeRao || soldRao > availableRao) return null;

    const intoPool = { amountRao: String(goneIn(earlier) + soldRao), direction: 'alpha_to_tao' as const };
    const priceAfter = netuid === ROOT_SUBNET.netuid ? 1 : pool && quoteSwap(pool, intoPool).priceAfter;
    // Past its limit the sale is refused, or filled in part.
    if (!priceAfter || Number(limitPriceRao ?? 0) / RAO_PER_TAO > priceAfter) return null;

    const ownsValidator = accountAddressesEqual(owners.get(position.hotkey) ?? '', account);
    // The chain leaves a rest that a lock or a collateral of the subnet holds.
    const isHeld = availableRao < stakeRao;
    const feeRate = pool?.feeRate ?? 0;
    const restRao = isHeld ? 0n : sweptRest({ stakeRao, soldRao, priceAfter, feeRate, minimumRao, ownsValidator });
    return { ...sale, goneRao: soldRao + restRao, restRao };
}

/** What the partial sales of `address` leave for the chain to sell with them: those of a call, or the one a form builds. */
export async function readSweptRests(
    rpcEndpoint: string,
    address: string,
    signed: { callDataHex: string } | StakeSale,
): Promise<SweptRest[]> {
    const chain = await getChainHandle(rpcEndpoint);
    const sales: AccountSale[] =
        'callDataHex' in signed
            ? salesIn(chain.decodeCallRecursive(signed.callDataHex), address).filter(({ isUnsure }) => !isUnsure)
            : [{ ...signed, account: address }];
    if (sales.every(({ amountRao }) => amountRao === undefined)) return [];

    const accounts = [...new Set(sales.map(({ account }) => account))];
    const [pools, minimumRao, stakes] = await Promise.all([
        fetchPools(rpcEndpoint),
        readNominatorMinimum(chain),
        Promise.all(accounts.map((account) => readStakes(chain, rpcEndpoint, account))),
    ]);

    const outcomes: (Outcome | null)[] = [];
    for (const sale of sales) {
        const earlier = outcomes.filter((_, i) => sales[i].netuid === sale.netuid);
        const held = stakes[accounts.indexOf(sale.account)];
        // Once the end of a sale cannot be told, neither can that of the next on its subnet.
        const isTold = earlier.every((outcome) => outcome !== null);
        outcomes.push(isTold ? outcomeOf(sale, earlier, held, pools.get(sale.netuid), minimumRao) : null);
    }
    return outcomes.flatMap((outcome) =>
        outcome?.restRao
            ? [{ netuid: outcome.netuid, amountRao: String(outcome.restRao), minimumRao: String(minimumRao) }]
            : [],
    );
}

/** The subnets where `callDataHex`, signed by `address`, sells stake that a lock holds. */
export async function readLockedSales(
    rpcEndpoint: string,
    address: string,
    callDataHex: string,
): Promise<LockedSale[]> {
    const chain = await getChainHandle(rpcEndpoint);
    const sales = salesIn(chain.decodeCallRecursive(callDataHex), address);
    const accounts = [...new Set(sales.map(({ account }) => account))];
    const stakes = await Promise.all(
        accounts.map((account) => fetchStakeAvailability(rpcEndpoint, account, { requireRuntime: true })),
    );
    return accounts.flatMap((account, i) => {
        const ofAccount = sales.filter((sale) => sale.account === account);
        return [...new Set(ofAccount.map(({ netuid }) => netuid))].flatMap((netuid) => {
            const { lockedRao = '0', availableRao = '0' } = stakes[i][netuid] ?? {};
            if (BigInt(lockedRao) === 0n) return [];
            // An earlier call may bring stake that no lock holds.
            const isSure = ofAccount.every((sale) => sale.netuid !== netuid || !sale.isUnsure);
            return [{ netuid, isWhole: isSure && BigInt(availableRao) === 0n }];
        });
    });
}
