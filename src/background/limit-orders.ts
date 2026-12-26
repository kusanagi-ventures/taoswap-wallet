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
import { getOrderValidatorName } from './validator-data';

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
/** Every field that it names, each of its type, and no other: what another adds could change what they mean. */
const holds =
    (fields: Record<string, Check>): Check =>
    (value) =>
        typeof value === 'object' &&
        value !== null &&
        Object.keys(value).every((name) => Object.hasOwn(fields, name)) &&
        Object.entries(fields).every(([name, isOfItsType]) => isOfItsType((value as Record<string, unknown>)[name]));
/** One of the choices, with what it holds. */
const isOneOf =
    (choices: Record<string, Check>): Check =>
    (value) => {
        const { type = '', value: held } = (value ?? {}) as Partial<Written>;
        return Object.hasOwn(choices, type) && choices[type](held);
    };
const isNothing: Check = (value) => value === undefined;

const FIRST_VERSION: Record<string, Check> = {
    signer: isText,
    hotkey: isText,
    netuid: isFigure,
    order_type: isOneOf({ LimitBuy: isNothing, TakeProfit: isNothing, StopLoss: isNothing }),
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
/** The orders that the wallet reads. One of another version, or with a field more, is left to the parts of its argument. */
const isKnownOrder = isOneOf({
    Authorized: holds({
        nonce: isAmount,
        terms: isOneOf({
            V1: holds(FIRST_VERSION),
            V2: holds({
                ...FIRST_VERSION,
                amount: isOneOf({ Fixed: isAmount, LinkedPercentage: holds({ provider: isText, pct: isFigure }) }),
                has_linked_order: isFlag,
            }),
        }),
    }),
});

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
    chain_id: bigint;
    partial_fills_enabled: boolean;
    has_linked_order?: boolean;
}

interface Written {
    type: string;
    value: unknown;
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
    if (!isKnownOrder(args.order)) return undefined;
    const { nonce, terms: version } = (args.order as { value: { nonce: bigint; terms: { value: Terms } } }).value;
    const terms = version.value;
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
        nonce: String(nonce),
        chainId: String(terms.chain_id),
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
    const validators = new Map(orders.map(({ hotkey, signer }) => [`${hotkey} ${signer}`, { hotkey, signer }]));
    const [subnets, ...named] = await Promise.all([
        inTime(getSubnetMetadataAll(rpcEndpoint)).catch(() => []),
        ...[...validators].map(async ([key, { hotkey, signer }]): Promise<[string, string]> => [
            key,
            await inTime(getOrderValidatorName(hotkey, signer, rpcEndpoint)).catch(() => ''),
        ]),
    ]);
    const names = new Map(named);
    return orders.map((order) => {
        const { netuid, hotkey, signer } = order;
        const subnetName = subnets.find((subnet) => subnet.netuid === netuid)?.name;
        const validatorName = names.get(`${hotkey} ${signer}`);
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
