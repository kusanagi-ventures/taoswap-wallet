/**
 * The payload a fee is quoted on. A fee reads the weight and the length of a call, never whose it is or for how much, so
 * an order is quoted on a twin: the same calls in as many bytes, with no account, subnet, amount or limit of its own.
 */
import { toHex } from '@polkadot-api/utils';
import { debug, errDetail } from '../../shared/logger';
import { encodeCall } from './call';
import { BATCH_METHODS, decodeCall } from './call-decoder';
import { ZERO_ACCOUNT } from './consts';
import type { ParsedMetadata } from './metadata';
import { CALLS, PALLETS } from './pallets';
import type { SignerPayloadJSON } from './types';
import { isProxyWrapperCall } from './wrapper-calls';

/** What trades, by pallet: a stake that moves, or a call that bounds a price. `keeps` names the argument a declared weight
 *  reads: the subnets and the dividends of a fund weigh in its fee. */
export const ORDERS: Readonly<Record<string, Readonly<Record<string, { keeps?: string }>>>> = {
    [PALLETS.SubtensorModule]: {
        add_stake: {},
        add_stake_limit: {},
        add_stake_burn: {},
        add_stake_and_lock: {},
        remove_stake: {},
        remove_stake_limit: {},
        remove_stake_full_limit: {},
        unstake_all: {},
        unstake_all_alpha: {},
        move_stake: {},
        move_stake_limit: {},
        swap_stake: {},
        swap_stake_limit: {},
        transfer_stake: {},
        transfer_stake_and_hotkey: {},
        stake_into_basket: { keeps: 'hotkey' },
        claim_root_with_hotkey: { keeps: 'hotkey' },
        redeem_basket: { keeps: 'hotkey' },
        swap_basket: { keeps: 'hotkey' },
        swap_basket_many: { keeps: 'hotkey' },
        add_collateral: {},
        register_limit: {},
        mint_gamma: {},
        mint_gamma_with_stake: {},
    },
    [PALLETS.Lending]: {
        open_short: {},
        open_short_with_root_stake: {},
        close_short: {},
        open_long: {},
        close_long: {},
        open_buy_long: {},
        close_buy_long: {},
        close_buy_long_v2: {},
    },
    [PALLETS.LimitOrders]: { [CALLS.LimitOrders.authorize_order]: {} },
};

/** The calls that dispatch another one at once, beside the proxies: they weigh by its weight and its length alone. */
const CARRIERS = new Set([
    `${PALLETS.Multisig}.${CALLS.Multisig.as_multi_threshold1}`,
    `${PALLETS.Multisig}.as_multi_threshold_1_safe`,
    `${PALLETS.Utility}.as_derivative`,
    `${PALLETS.Utility}.as_protected_derivative`,
    `${PALLETS.Utility}.as_safe_derivative`,
]);

interface Call {
    type: string;
    value: { type: string; value: Record<string, unknown> };
}

/** A value blank in as many bytes, a variant under its own name. An amount reads 1, since the chain prices the sale of no
 *  share of a basket at next to nothing, and so does a subnet; root stays 0: a sale declares another weight there. */
function blank(value: unknown): unknown {
    if (typeof value === 'string') return value.startsWith('0x') ? `0x${'0'.repeat(value.length - 2)}` : ZERO_ACCOUNT;
    if (typeof value === 'bigint') return 1n;
    if (typeof value === 'boolean') return false;
    if (typeof value === 'number') return Math.min(value, 1);
    if (value instanceof Uint8Array) return new Uint8Array(value.length);
    if (Array.isArray(value)) return value.map(blank);
    return value && blankAll(value as Record<string, unknown>, 'type');
}

function blankAll(fields: Record<string, unknown>, kept?: string): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(fields).map(([name, value]) => [name, name === kept ? value : blank(value)]),
    );
}

/** The least number whose compact form takes as many bytes as this one's. */
function sameWidth(value: bigint): bigint {
    if (value < 1n << 30n) return value < 1n << 6n ? 0n : value < 1n << 14n ? 1n << 6n : 1n << 14n;
    const bytes = BigInt(Math.ceil(value.toString(16).length / 2));
    return bytes > 4n ? 1n << (8n * (bytes - 1n)) : 1n << 30n;
}

/** The twin of a call, null for one that is no order nor carries any. */
function twinOf({ type: pallet, value: { type: method, value: args } }: Call): Call | null {
    const twin = (value: Record<string, unknown>): Call => ({ type: pallet, value: { type: method, value } });
    const order = ORDERS[pallet]?.[method];
    if (order) return twin(blankAll(args, order.keeps));
    if (pallet === PALLETS.Utility && BATCH_METHODS.has(method)) {
        const calls = args.calls as Call[];
        const twins = calls.map(twinOf);
        return twins.some((call) => call !== null) ? twin({ calls: twins.map((call, i) => call ?? calls[i]) }) : null;
    }
    if (isProxyWrapperCall(pallet, method) || CARRIERS.has(`${pallet}.${method}`)) {
        const { call: carried, ...route } = args;
        const call = twinOf(carried as Call);
        return call && twin({ ...blankAll(route), call });
    }
    // What a batch pays the relay that carries its order.
    if (pallet === PALLETS.Balances && method === CALLS.Balances.transfer_keep_alive) {
        return twin({ dest: blank(args.dest), value: sameWidth(args.value as bigint) });
    }
    return null;
}

/** `payload` as the node reads it for a fee: its twin for an order, itself for any other call. */
export function feeTwin(parsed: ParsedMetadata, payload: SignerPayloadJSON): SignerPayloadJSON {
    try {
        const { palletName, methodName, args } = decodeCall(parsed, payload.method);
        const twin = twinOf({ type: palletName, value: { type: methodName, value: args } });
        if (!twin) return payload;
        const method = toHex(encodeCall(parsed, twin.type, twin.value.type, twin.value.value));
        // A call followed by stray bytes, or an argument this runtime encodes otherwise: another length, another fee.
        if (method.length !== payload.method.length) throw new Error('the twin has another length');
        const nonce = `0x${sameWidth(BigInt(payload.nonce)).toString(16).padStart(8, '0')}`;
        return { ...payload, address: ZERO_ACCOUNT, nonce, method };
    } catch (err) {
        debug('[chain]', 'fee quoted on the call itself, which has no twin', errDetail(err));
        return payload;
    }
}
