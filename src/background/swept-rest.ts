/**
 * What `remove_stake` and `remove_stake_limit` sell besides their amount: a rest worth under a nominator's minimum, without
 * a limit (`clear_small_nomination_if_required`). A move, a swap and a transfer leave it where it is.
 */
import { deriveMultisigAddress } from '../domain/vault';
import { RAO_PER_TAO, ROOT_SUBNET } from '../shared/constants';
import { accountAddressesEqual } from '../shared/identity';
import type { StakeSale } from '../shared/messages';
import type { SweptRest } from '../shared/types';
import { fetchStakePositions } from './balance';
import { type ChainHandle, getChainHandle, type RawDecodedCall } from './chain';
import { CALLS, CONSTANTS, PALLETS, STORAGE } from './chain/pallets';
import { callsRunBy } from './chain-utils';
import { fetchStakeAvailability } from './lock-state';
import { fetchPools, type Pool, quoteSwap } from './swap-pools';
import { getHotkeyOwners } from './validator-data';

/** The factor's unit: `NominatorMinRequiredStake` counts millionths of the least stake. */
const MINIMUM_FACTOR_SCALE = 1_000_000n;

/** The part of a stake that the chain sells after a sale, zero when it stays. `priceAfter` is the price the sale leaves. */
export function sweptRest({
    stakeRao,
    soldRao,
    priceAfter,
    minimumRao,
    ownsValidator,
}: {
    stakeRao: bigint;
    soldRao: bigint;
    priceAfter: number;
    minimumRao: bigint;
    ownsValidator: boolean;
}): bigint {
    const rest = stakeRao - soldRao;
    const isSmall = Number(rest) < Math.floor(Number(minimumRao) / priceAfter);
    // The pool refuses to pay less than a rao, and the chain then leaves the rest.
    const sells = Number(rest) * priceAfter >= 1;
    return isSmall && sells && !ownsValidator ? rest : 0n;
}

type AccountSale = StakeSale & { account: string };

const PARTIAL_SALES: ReadonlySet<string> = new Set([
    CALLS.SubtensorModule.remove_stake,
    CALLS.SubtensorModule.remove_stake_limit,
]);

/** The operations of a multisig whose account this wallet derives; those named `_safe` have another. */
const MULTISIG_OPERATIONS: ReadonlySet<string> = new Set([CALLS.Multisig.as_multi, CALLS.Multisig.as_multi_threshold1]);

/** Whether a call surely leaves the stakes and the pool of a subnet as they are. */
function sparesSubnet({ palletName, args }: RawDecodedCall, netuid: number): boolean {
    if (palletName === PALLETS.Balances || palletName === PALLETS.System) return true;
    const named = [args.netuid, args.origin_netuid, args.destination_netuid].filter((value) => value !== undefined);
    return palletName === PALLETS.SubtensorModule && named.length > 0 && !named.includes(netuid);
}

/** The partial sales that `root` makes, each out of the stake of the account it acts for. One is left out when an
 *  earlier call may have changed that stake or its price: the figures of the chain are then not those it will find. */
function partialSalesIn(root: RawDecodedCall, address: string): AccountSale[] {
    if (root.palletName === PALLETS.Multisig && MULTISIG_OPERATIONS.has(root.methodName)) {
        const { other_signatories, threshold = 1 } = root.args as { other_signatories: string[]; threshold?: number };
        const multisig = deriveMultisigAddress([address, ...other_signatories], threshold);
        return (root.innerCalls ?? []).flatMap((inner) => partialSalesIn(inner, multisig));
    }
    const run = callsRunBy(root);
    return run.flatMap(({ call, realAddress }, i) => {
        if (call.palletName !== PALLETS.SubtensorModule || !PARTIAL_SALES.has(call.methodName)) return [];
        const { hotkey, netuid, amount_unstaked, limit_price } = call.args as {
            hotkey: string;
            netuid: number;
            amount_unstaked: bigint;
            limit_price?: bigint;
        };
        if (!run.slice(0, i).every((earlier) => sparesSubnet(earlier.call, netuid))) return [];
        return [
            {
                account: realAddress ?? address,
                hotkey,
                netuid,
                amountRao: String(amount_unstaked),
                limitPriceRao: String(limit_price ?? 0n),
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
async function readStakes(rpcEndpoint: string, account: string) {
    const [positions, availability] = await Promise.all([
        fetchStakePositions(account, rpcEndpoint),
        fetchStakeAvailability(rpcEndpoint, account, { requireRuntime: true }),
    ]);
    if (!positions) throw new Error('The stake positions could not be read.');
    const owners = await getHotkeyOwners(
        positions.map(({ hotkey }) => hotkey),
        rpcEndpoint,
    );
    return { positions, availability, owners };
}

function restOf(
    { account, hotkey, netuid, amountRao, limitPriceRao = '0' }: AccountSale,
    { positions, availability, owners }: Awaited<ReturnType<typeof readStakes>>,
    pools: Map<number, Pool>,
    minimumRao: bigint,
): SweptRest[] {
    const position = positions.find((held) => held.netuid === netuid && accountAddressesEqual(held.hotkey, hotkey));
    // An owner that could not be read is empty.
    const owner = position && owners[position.hotkey];
    if (!position || !owner) return [];

    const pool = pools.get(netuid);
    const priceAfter =
        netuid === ROOT_SUBNET.netuid
            ? 1
            : pool && quoteSwap(pool, { amountRao, direction: 'alpha_to_tao' }).priceAfter;
    // Past its limit the sale is refused, or filled in part.
    if (!priceAfter || Number(limitPriceRao) / RAO_PER_TAO > priceAfter) return [];

    const stakeRao = BigInt(position.alphaAmountRao);
    // The chain leaves a rest that a lock or a collateral of the subnet holds.
    if (BigInt(availability[netuid]?.availableRao ?? 0) < stakeRao) return [];

    const rest = sweptRest({
        stakeRao,
        soldRao: BigInt(amountRao),
        priceAfter,
        minimumRao,
        ownsValidator: accountAddressesEqual(owner, account),
    });
    return rest > 0n ? [{ netuid, amountRao: String(rest), minimumRao: String(minimumRao) }] : [];
}

/** What the partial sales of `address` leave for the chain to sell with them: those of a call, or the one a form builds. */
export async function readSweptRests(
    rpcEndpoint: string,
    address: string,
    signed: { callDataHex: string } | StakeSale,
): Promise<SweptRest[]> {
    const chain = await getChainHandle(rpcEndpoint);
    const sales =
        'callDataHex' in signed
            ? partialSalesIn(chain.decodeCallRecursive(signed.callDataHex), address)
            : [{ ...signed, account: address }];
    if (sales.length === 0) return [];

    const accounts = [...new Set(sales.map(({ account }) => account))];
    const [pools, minimumRao, stakes] = await Promise.all([
        fetchPools(rpcEndpoint),
        readNominatorMinimum(chain),
        Promise.all(accounts.map((account) => readStakes(rpcEndpoint, account))),
    ]);
    return sales.flatMap((sale) => restOf(sale, stakes[accounts.indexOf(sale.account)], pools, minimumRao));
}
