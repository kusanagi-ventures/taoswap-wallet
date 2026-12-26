/**
 * What a limit order asks for, read in the scales of the runtime's `limit-orders` pallet: the owner of an order signs its
 * terms once, and others fill it later within them.
 */
import type { LimitOrderTerms } from '../shared/messages';
import type { LimitOrderFacts, StakePositionEntry } from '../shared/types';
import { APPROVAL_PREFLIGHT_TIMEOUT_MS, MAX_U64, RPC_TIMEOUT_MS } from '../shared/constants';
import { accountAddressesEqual } from '../shared/identity';
import { fetchStakePositions, invalidateStakePositions } from './balance';
import { CALLS, PALLETS } from './chain/pallets';
import type { RawDecodedCall } from './chain/types';
import { getSubnetMetadataAll } from './subnet-metadata';
import { withTimeout } from './utils';
import { getValidatorNames } from './validator-data';

const PARTS_PER_BILLION = 1_000_000_000n;
const HIGHEST_PRICE = BigInt(MAX_U64);
/** Of a hundred parts of a position, how many make a sale one of nearly all of it. */
const WHOLE_POSITION_PERCENT = 99n;

type Check = (value: unknown) => boolean;
const isText: Check = (value) => typeof value === 'string';
const isFigure: Check = (value) => typeof value === 'number';
const isAmount: Check = (value) => typeof value === 'bigint';
const isFlag: Check = (value) => typeof value === 'boolean';
const orAbsent =
    (check: Check): Check =>
    (value) =>
        value === undefined || check(value);

const FIRST_VERSION: Record<string, Check> = {
    signer: isText,
    hotkey: isText,
    netuid: isFigure,
    order_type: (value) => ['LimitBuy', 'TakeProfit', 'StopLoss'].includes((value as { type: string })?.type),
    amount: isAmount,
    limit_price: isAmount,
    expiry: isAmount,
    fee_rate: isFigure,
    fee_recipient: isText,
    relayer: orAbsent((value) => Array.isArray(value) && value.every(isText)),
    max_slippage: orAbsent(isFigure),
    chain_id: isAmount,
    partial_fills_enabled: isFlag,
};
const VERSIONS: Record<string, Record<string, Check>> = {
    V1: FIRST_VERSION,
    V2: {
        ...FIRST_VERSION,
        amount: (value) => ['Fixed', 'LinkedPercentage'].includes((value as { type: string })?.type),
        has_linked_order: isFlag,
    },
};

interface Terms {
    signer: string;
    hotkey: string;
    netuid: number;
    order_type: { type: LimitOrderTerms['type'] };
    amount:
        | bigint
        | { type: 'Fixed'; value: bigint }
        | { type: 'LinkedPercentage'; value: { provider: string; pct: number } };
    limit_price: bigint;
    expiry: bigint;
    fee_rate: number;
    fee_recipient: string;
    relayer?: string[];
    max_slippage?: number;
    partial_fills_enabled: boolean;
    has_linked_order?: boolean;
}

interface Written {
    type: string;
    value: unknown;
}

/** The terms of a version whose every field is known, undefined for any other: what it adds could change what they mean. */
function knownTerms({ type, value }: Partial<Written> = {}): Terms | undefined {
    const fields = VERSIONS[type ?? ''];
    if (!fields || typeof value !== 'object' || value === null) return undefined;
    const isKnown =
        Object.keys(value).every((name) => name in fields) &&
        Object.entries(fields).every(([name, isOfItsType]) => isOfItsType((value as Record<string, unknown>)[name]));
    return isKnown ? (value as Terms) : undefined;
}

/** The furthest from its limit that a slippage lets an order be filled at. */
function worstPrice({ order_type, limit_price, max_slippage }: Terms): string | null {
    if (max_slippage === undefined) return null;
    const slippage = (limit_price * BigInt(max_slippage)) / PARTS_PER_BILLION;
    if (order_type.type !== 'LimitBuy') return String(limit_price - slippage);
    return String(limit_price + slippage > HIGHEST_PRICE ? HIGHEST_PRICE : limit_price + slippage);
}

/** The terms of the order that a call authorizes; undefined for any other call, and for an order written otherwise. */
export function limitOrderTerms({ palletName, methodName, args }: RawDecodedCall): LimitOrderTerms | undefined {
    if (palletName !== PALLETS.LimitOrders || methodName !== CALLS.LimitOrders.authorize_order) return undefined;
    const order = args.order as Partial<Written> | undefined;
    const terms = order?.type === 'Authorized' ? knownTerms((order.value as { terms?: Written })?.terms) : undefined;
    if (!terms) return undefined;
    const amount = typeof terms.amount === 'bigint' ? { type: 'Fixed' as const, value: terms.amount } : terms.amount;
    return {
        type: terms.order_type.type,
        signer: terms.signer,
        netuid: terms.netuid,
        hotkey: terms.hotkey,
        amount:
            amount.type === 'Fixed'
                ? { rao: String(amount.value) }
                : { ofOrder: amount.value.provider, ppb: amount.value.pct },
        limitPriceRao: String(terms.limit_price),
        worstPriceRao: worstPrice(terms),
        expiresAt: String(terms.expiry),
        feePpb: terms.fee_rate,
        feeRecipient: terms.fee_recipient,
        relayers: terms.relayer ?? null,
        allowsPartialFills: terms.partial_fills_enabled,
        feedsLinkedOrder: terms.has_linked_order ?? false,
    };
}

/** The Alpha that an order sells, undefined for a purchase and for a share of what another order brings. */
const soldRao = ({ type, amount }: LimitOrderTerms) =>
    type !== 'LimitBuy' && 'rao' in amount ? BigInt(amount.rao) : undefined;

/** The approval window opens once this is told, so nothing here waits long. */
const inTime = <T>(answer: Promise<T>) =>
    withTimeout(answer, APPROVAL_PREFLIGHT_TIMEOUT_MS, 'What the chain says of an order');

/** The stakes that no order has told yet: the next try finds there what a slow node ends by answering. */
const untold = new Map<string, { stakes: ReturnType<typeof fetchStakePositions>; until: number }>();

/** Every stake of an account, so that the node does not learn which one is for sale. */
async function readStakes(rpcEndpoint: string, account: string): Promise<StakePositionEntry[]> {
    const key = `${rpcEndpoint} ${account}`;
    let read = untold.get(key);
    if (!read || read.until < Date.now()) {
        // An order may have changed the positions kept in memory.
        invalidateStakePositions(account, rpcEndpoint);
        read = { stakes: fetchStakePositions(account, rpcEndpoint), until: Date.now() + RPC_TIMEOUT_MS };
        untold.set(key, read);
        read.stakes.catch(() => untold.delete(key));
    }
    const positions = await inTime(read.stakes);
    untold.delete(key);
    if (!positions) throw new Error('The stake positions could not be read.');
    return positions;
}

/** What the chain says of each order. It throws while a stake for sale is unread: the order may take all of it. */
export async function readOrderFacts(rpcEndpoint: string, orders: LimitOrderTerms[]): Promise<LimitOrderFacts[]> {
    if (orders.length === 0) return [];
    const sellers = [...new Set(orders.filter((order) => soldRao(order) !== undefined).map(({ signer }) => signer))];
    const stakes = new Map(
        await Promise.all(sellers.map(async (seller) => [seller, await readStakes(rpcEndpoint, seller)] as const)),
    );
    // Named among the validators of every stake, the one of an order does not tell the node which is for sale.
    const hotkeys = [...[...stakes.values()].flat(), ...orders].map(({ hotkey }) => hotkey);
    const [subnets, validators] = await Promise.allSettled([
        inTime(getSubnetMetadataAll(rpcEndpoint)),
        inTime(getValidatorNames([...new Set(hotkeys)], rpcEndpoint)),
    ]);
    return orders.map((order) => {
        const { netuid, hotkey, signer } = order;
        const subnetName =
            subnets.status === 'fulfilled' ? subnets.value.find((subnet) => subnet.netuid === netuid)?.name : undefined;
        const validatorName = validators.status === 'fulfilled' ? validators.value[hotkey] : undefined;
        const held = stakes
            .get(signer)
            ?.find((stake) => stake.netuid === netuid && accountAddressesEqual(stake.hotkey, hotkey));
        const sold = soldRao(order);
        return {
            ...(subnetName ? { subnetName } : {}),
            ...(validatorName ? { validatorName } : {}),
            sellsWholePosition:
                sold !== undefined && sold * 100n >= BigInt(held?.alphaAmountRao ?? 0) * WHOLE_POSITION_PERCENT,
        };
    });
}
