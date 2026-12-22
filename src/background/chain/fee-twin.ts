/**
 * The payload a fee is quoted on. A fee reads the weight and the length of a call, never whose it is or for how much, so
 * an order is quoted on a twin: the same calls in as many bytes, with no account, subnet, amount or limit of its own.
 */
import { toHex } from '@polkadot-api/utils';
import { debug, errDetail } from '../../shared/logger';
import { buildCall } from './call';
import { decodeCall } from './call-decoder';
import { ZERO_ACCOUNT } from './consts';
import type { ParsedMetadata } from './metadata';
import { CALLS, PALLETS } from './pallets';
import type { SignerPayloadJSON } from './types';
import { isProxyWrapperCall } from './wrapper-calls';

/** The orders, by pallet. `keeps` names the argument a declared weight reads: what a fund holds weighs in its price. */
export const ORDERS: Readonly<Record<string, Readonly<Record<string, { keeps?: string }>>>> = {
    [PALLETS.SubtensorModule]: {
        add_stake: {},
        add_stake_limit: {},
        remove_stake: {},
        remove_stake_limit: {},
        remove_stake_full_limit: {},
        move_stake: {},
        move_stake_limit: {},
        swap_stake: {},
        swap_stake_limit: {},
        transfer_stake: {},
        transfer_stake_and_hotkey: {},
        stake_into_basket: { keeps: 'hotkey' },
        claim_root_with_hotkey: { keeps: 'hotkey' },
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
};

const BATCHES = new Set(['batch', 'batch_all', 'force_batch']);

interface Call {
    type: string;
    value: { type: string; value: Record<string, unknown> };
}

/** An argument of an order, blank in as many bytes: an account, a fixed-size amount, a flag, a subnet or no option.
 *  Root stays root, since a sale declares another weight there. */
function blank(value: unknown): unknown {
    if (typeof value === 'string') return ZERO_ACCOUNT;
    if (typeof value === 'bigint') return 0n;
    if (typeof value === 'boolean') return false;
    return typeof value === 'number' ? Math.min(value, 1) : value;
}

const nobody = (address: unknown): unknown =>
    (address as { type: string }).type === 'Id' ? { type: 'Id', value: ZERO_ACCOUNT } : address;

/** The least number whose compact form takes as many bytes as this one's. */
function sameWidth(value: bigint): bigint {
    if (value < 1n << 30n) return value < 1n << 6n ? 0n : value < 1n << 14n ? 1n << 6n : 1n << 14n;
    const bytes = BigInt(Math.ceil(value.toString(16).length / 2));
    return bytes > 4n ? 1n << (8n * (bytes - 1n)) : 1n << 30n;
}

/** The twin of a call, null for one that is no order nor carries only orders. */
function twinOf({ type: pallet, value: { type: method, value: args } }: Call): Call | null {
    const twin = (value: Record<string, unknown>): Call => ({ type: pallet, value: { type: method, value } });
    const order = ORDERS[pallet]?.[method];
    if (order) {
        return twin(
            Object.fromEntries(
                Object.entries(args).map(([name, value]) => [name, name === order.keeps ? value : blank(value)]),
            ),
        );
    }
    if (pallet === PALLETS.Utility && BATCHES.has(method)) {
        const calls = (args.calls as Call[]).map(twinOf);
        return calls.length > 0 && calls.every((call) => call !== null) ? twin({ calls }) : null;
    }
    if (isProxyWrapperCall(pallet, method)) {
        const call = twinOf(args.call as Call);
        if (!call) return null;
        const delegate = 'delegate' in args ? { delegate: nobody(args.delegate) } : {};
        return twin({ ...args, ...delegate, real: nobody(args.real), call });
    }
    // What a batch pays the relay that carries its order.
    if (pallet === PALLETS.Balances && method === CALLS.Balances.transfer_keep_alive) {
        return twin({ dest: nobody(args.dest), value: sameWidth(args.value as bigint) });
    }
    return null;
}

/** `payload` as the node reads it for a fee: its twin for an order, itself for any other call. */
export function feeTwin(parsed: ParsedMetadata, payload: SignerPayloadJSON): SignerPayloadJSON {
    let twin: Call | null;
    try {
        const { palletName, methodName, args } = decodeCall(parsed, payload.method);
        twin = twinOf({ type: palletName, value: { type: methodName, value: args } });
    } catch (err) {
        debug('[chain]', 'fee quoted on a call this runtime cannot decode', errDetail(err));
        return payload;
    }
    if (!twin) return payload;
    return {
        ...payload,
        address: ZERO_ACCOUNT,
        nonce: `0x${sameWidth(BigInt(payload.nonce)).toString(16).padStart(8, '0')}`,
        method: toHex(buildCall(parsed, twin.type, twin.value.type, twin.value.value)),
    };
}
