/** A fee is quoted on a twin of the order: same bytes to pay for, none of its account, subnet or figures. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { fromHex, toHex } from '@polkadot-api/utils';
import { stringCamelCase } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import {
    STAKING_MOVE_METHODS,
    STAKING_REMOVAL_METHODS,
    STAKING_SWAP_METHODS,
    STAKING_TRANSFER_METHODS,
    TAO_INPUT_METHODS,
} from '../../../shared/call-labels';
import { LENDING_CALLS } from '../../../shared/lending';
import { buildCall } from '../call';
import { decodeCall } from '../call-decoder';
import { getFeeEstimate } from '../fee-estimate';
import { ORDERS, feeTwin } from '../fee-twin';
import { parseMetadataHex } from '../metadata';
import type { SignerPayloadJSON } from '../types';

const metadataHex = toHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-602.scale.gz', import.meta.url))),
);
const parsed = parseMetadataHex(metadataHex);

const account = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte));
const [HOTKEY, COLDKEY, RELAY, SENDER] = [0xe1, 0xc2, 0xb3, 0xa4].map(account);
const NOBODY = account(0);
const AMOUNT = 5_123_456_789n;

/** What each argument of an order holds, by its name in the metadata: the amount where none is given. */
const VALUES: Record<string, unknown> = {
    hotkey: HOTKEY,
    origin_hotkey: HOTKEY,
    destination_hotkey: account(0xd5),
    destination_coldkey: COLDKEY,
    netuid: 64,
    origin_netuid: 64,
    destination_netuid: 51,
    allow_partial: true,
    legs: [[64, 51, AMOUNT, AMOUNT]],
    order: {
        type: 'Authorized',
        value: {
            nonce: AMOUNT,
            terms: {
                type: 'V2',
                value: {
                    signer: SENDER,
                    hotkey: HOTKEY,
                    netuid: 64,
                    order_type: { type: 'StopLoss', value: undefined },
                    amount: { type: 'Fixed', value: AMOUNT },
                    limit_price: AMOUNT,
                    expiry: AMOUNT,
                    fee_rate: 3_000_000,
                    fee_recipient: COLDKEY,
                    relayer: [RELAY, COLDKEY],
                    max_slippage: 5_000_000,
                    chain_id: 964n,
                    partial_fills_enabled: true,
                    has_linked_order: true,
                },
            },
        },
    },
};
/** The same order, told by nothing but its form. */
const BLANK_ORDER = {
    type: 'Authorized',
    value: {
        nonce: 1n,
        terms: {
            type: 'V2',
            value: {
                signer: NOBODY,
                hotkey: NOBODY,
                netuid: 1,
                order_type: { type: 'StopLoss', value: undefined },
                amount: { type: 'Fixed', value: 1n },
                limit_price: 1n,
                expiry: 1n,
                fee_rate: 1,
                fee_recipient: NOBODY,
                relayer: [NOBODY, NOBODY],
                max_slippage: 1,
                chain_id: 1n,
                partial_fills_enabled: false,
                has_linked_order: false,
            },
        },
    },
};

/** The calls of a pallet in the recorded runtime, with the names of their arguments. */
function callsOf(pallet: string): [string, string[]][] {
    const calls = parsed.unified.pallets.find((p) => p.name === pallet)!.calls as unknown as { type: number };
    const variants = parsed.unified.lookup[calls.type].def.value as { name: string; fields: { name: string }[] }[];
    return variants.map(({ name, fields }) => [name, fields.map((field) => field.name)]);
}
const listed = Object.entries(ORDERS).flatMap(([pallet, calls]) =>
    Object.keys(calls).map((name) => `${pallet}.${name}`),
);
const recorded = Object.keys(ORDERS).flatMap((pallet) =>
    callsOf(pallet).map(([name, args]) => ({ name: `${pallet}.${name}`, args })),
);
/** The orders of a fund: their declared weight reads what its hotkey holds. */
const OF_A_FUND = ['stake_into_basket', 'claim_root_with_hotkey', 'redeem_basket', 'swap_basket', 'swap_basket_many'];

const payloadOf = (method: Uint8Array, nonce = 5_000): SignerPayloadJSON => ({
    address: SENDER,
    method: toHex(method),
    nonce: `0x${nonce.toString(16).padStart(8, '0')}`,
    era: '0xa500',
    blockHash: `0x${'21'.repeat(32)}`,
    blockNumber: '0xa',
    genesisHash: `0x${'22'.repeat(32)}`,
    specVersion: '0x0000025a',
    transactionVersion: '0x00000003',
    tip: '0x0000000000000000',
    signedExtensions: [],
    version: 4,
    mode: 1,
    metadataHash: `0x${'23'.repeat(32)}`,
});
const u64 = (value: bigint) => toHex(new Uint8Array(new BigUint64Array([value]).buffer)).slice(2);
const secrets = [HOTKEY, COLDKEY, RELAY, SENDER, account(0xd5)]
    .map((a) => toHex(decodeAddress(a)).slice(2))
    .concat(u64(AMOUNT));

function expectTwin(call: Uint8Array, kept: string[] = []) {
    const real = payloadOf(call);
    const twin = feeTwin(parsed, real);
    expect(twin.method).toHaveLength(real.method.length);
    if (kept.length === 0) expect(twin.method).not.toBe(real.method);
    expect(twin.address).toBe(NOBODY);
    for (const secret of secrets) if (!kept.includes(secret)) expect(twin.method).not.toContain(secret);
    return decodeCall(parsed, twin.method);
}

describe('feeTwin', () => {
    it.each(recorded.filter(({ name }) => listed.includes(name)))(
        'quotes $name without its accounts, amounts and subnets',
        ({ name, args }) => {
            const [pallet, method] = name.split('.');
            const order = Object.fromEntries(args.map((arg) => [arg, arg in VALUES ? VALUES[arg] : AMOUNT]));
            const ofAFund = OF_A_FUND.includes(method);
            const twin = expectTwin(
                buildCall(parsed, pallet, method, order),
                ofAFund ? [toHex(decodeAddress(HOTKEY)).slice(2)] : [],
            );
            expect([twin.palletName, twin.methodName]).toEqual([pallet, method]);
            for (const [arg, value] of Object.entries(twin.args)) {
                if (arg === 'hotkey' && ofAFund) expect(value).toBe(HOTKEY);
                else if (arg === 'legs') expect(value).toEqual([[1, 1, 1n, 1n]]);
                else if (arg === 'order') expect(value).toEqual(BLANK_ORDER);
                else if (arg.endsWith('netuid')) expect(value).toBe(1);
                else expect([NOBODY, 1n, false]).toContainEqual(value);
            }
        },
    );

    it('names calls of the runtime', () => {
        const names = recorded.map(({ name }) => name);
        expect(listed.filter((name) => !names.includes(name))).toEqual([]);
    });

    it('knows every call that bounds a price, and every order that the signing screen explains', () => {
        const bounded = recorded.filter(
            ({ name, args }) =>
                !name.includes('.set_') && args.some((arg) => /^(limit|limit_price|(min|max)_\w+_(in|out))$/.test(arg)),
        );
        const staking = [
            TAO_INPUT_METHODS,
            STAKING_REMOVAL_METHODS,
            STAKING_SWAP_METHODS,
            STAKING_MOVE_METHODS,
            STAKING_TRANSFER_METHODS,
        ].flatMap((methods) => [...methods]);
        const camel = (name: string) => stringCamelCase(name.split('.').pop()!);
        const orders = listed.map(camel);
        const explained = [...staking, ...Object.keys(LENDING_CALLS), 'authorizeOrder'];
        const known = [...bounded.map(({ name }) => camel(name)), ...explained];
        expect(bounded.length).toBeGreaterThan(12);
        expect(known.filter((name) => !orders.includes(name))).toEqual([]);
    });

    it('keeps a full sale without a limit as short as it is, and root apart from the subnets', () => {
        const sale = (netuid: number, limit_price?: bigint) =>
            buildCall(parsed, 'SubtensorModule', 'remove_stake_full_limit', { hotkey: HOTKEY, netuid, limit_price });
        expect(expectTwin(sale(64)).args).toEqual({ hotkey: NOBODY, netuid: 1, limit_price: undefined });
        expect(expectTwin(sale(64, AMOUNT)).args).toEqual({ hotkey: NOBODY, netuid: 1, limit_price: 1n });
        expect(expectTwin(sale(0)).args).toEqual({ hotkey: NOBODY, netuid: 0, limit_price: undefined });
    });

    it('says nothing of a sale of basket shares but whether it takes them all, a missing minimum included', () => {
        const fund = [toHex(decodeAddress(HOTKEY)).slice(2)];
        const twin = (shares: bigint | undefined, min_tao_out: bigint) => {
            const sale = { hotkey: HOTKEY, shares, min_tao_out };
            return expectTwin(buildCall(parsed, 'SubtensorModule', 'redeem_basket', sale), fund).args;
        };
        const part = { hotkey: HOTKEY, shares: 1n, min_tao_out: 1n };
        for (const minimum of [AMOUNT, 0n]) {
            expect(twin(AMOUNT, minimum)).toEqual(part);
            expect(twin(undefined, minimum)).toEqual({ ...part, shares: undefined });
        }
    });

    it('goes through a batch with the refund of a relay, and through a proxy', () => {
        const order = buildCall(parsed, 'SubtensorModule', 'add_stake_limit', {
            hotkey: HOTKEY,
            netuid: 64,
            amount_staked: AMOUNT,
            limit_price: AMOUNT,
            allow_partial: true,
        });
        const refund = (value: bigint) =>
            buildCall(parsed, 'Balances', 'transfer_keep_alive', { dest: { Id: RELAY }, value });
        // The refund is a compact number: its twin holds the least that takes as many bytes.
        for (const [value, least] of [
            [63n, 0n],
            [64n, 64n],
            [16_383n, 64n],
            [16_384n, 16_384n],
            [1_234_567n, 16_384n],
            [(1n << 30n) - 1n, 16_384n],
            [1n << 30n, 1n << 30n],
            [1n << 32n, 1n << 32n],
            [AMOUNT, 1n << 32n],
        ] as const) {
            const batch = buildCall(parsed, 'Utility', 'batch_all', { calls: [refund(value), order] });
            const [first, second] = expectTwin(batch).args.calls as { value: { value: Record<string, unknown> } }[];
            expect(first.value.value).toEqual({ dest: { type: 'Id', value: NOBODY }, value: least });
            expect(second.value.value.amount_staked).toBe(1n);
        }

        const proxied = buildCall(parsed, 'Proxy', 'proxy', {
            real: { Id: COLDKEY },
            force_proxy_type: 'Staking',
            call: order,
        });
        const twin = expectTwin(proxied).args;
        expect([twin.real, twin.force_proxy_type]).toEqual([
            { type: 'Id', value: NOBODY },
            { type: 'Staking', value: undefined },
        ]);
        const announced = buildCall(parsed, 'Proxy', 'proxy_announced', {
            delegate: { Id: SENDER },
            real: { Id: COLDKEY },
            force_proxy_type: undefined,
            call: buildCall(parsed, 'Utility', 'batch_all', { calls: [proxied, order] }),
        });
        expect(expectTwin(announced).args.delegate).toEqual({ type: 'Id', value: NOBODY });
    });

    it('goes through a multisig of one, a derived account and a proxy named by its raw bytes', () => {
        const order = buildCall(parsed, 'Lending', 'close_buy_long', { netuid: 64 });
        const twin = { type: 'Lending', value: { type: 'close_buy_long', value: { netuid: 1 } } };
        const multisig = { other_signatories: [HOTKEY, COLDKEY], call: order };
        for (const method of ['as_multi_threshold_1', 'as_multi_threshold_1_safe'])
            expect(expectTwin(buildCall(parsed, 'Multisig', method, multisig)).args).toEqual({
                other_signatories: [NOBODY, NOBODY],
                call: twin,
            });
        for (const method of ['as_derivative', 'as_protected_derivative', 'as_safe_derivative'])
            expect(expectTwin(buildCall(parsed, 'Utility', method, { index: 3, call: order })).args).toEqual({
                index: 1,
                call: twin,
            });
        const real = { type: 'Address32', value: toHex(decodeAddress(COLDKEY)) };
        const proxied = buildCall(parsed, 'Proxy', 'proxy', { real, force_proxy_type: undefined, call: order });
        expect(expectTwin(proxied).args.real).toEqual({ type: 'Address32', value: `0x${'00'.repeat(32)}` });
    });

    it('says no more of the nonce than the bytes it takes', () => {
        const order = buildCall(parsed, 'Lending', 'close_buy_long', { netuid: 64 });
        for (const [nonce, least] of [
            [0, 0],
            [63, 0],
            [64, 64],
            [16_383, 64],
            [16_384, 16_384],
        ])
            expect(Number(feeTwin(parsed, payloadOf(order, nonce)).nonce)).toBe(least);
    });

    it('hides the orders of a batch that holds another call, which stays as it is', () => {
        const remark = buildCall(parsed, 'System', 'remark', { remark: new Uint8Array([1, 2, 3]) });
        const order = buildCall(parsed, 'SubtensorModule', 'add_stake', {
            hotkey: HOTKEY,
            netuid: 64,
            amount_staked: AMOUNT,
        });
        const [first, second] = expectTwin(buildCall(parsed, 'Utility', 'batch', { calls: [remark, order] })).args
            .calls as { type: string; value: { type: string; value: Record<string, unknown> } }[];
        expect([first.type, first.value.type]).toEqual(['System', 'remark']);
        expect(second.value.value).toEqual({ hotkey: NOBODY, netuid: 1, amount_staked: 1n });
    });

    it('quotes an order followed by stray bytes as it stands, for the node to refuse', () => {
        const order = buildCall(parsed, 'Lending', 'close_buy_long', { netuid: 64 });
        const payload = payloadOf(new Uint8Array([...order, 0, 0]));
        expect(feeTwin(parsed, payload)).toBe(payload);
    });

    it('stays blank after an upgrade that names an argument otherwise', () => {
        const decoded = codec.dec(fromHex(metadataHex));
        const { lookup, pallets } = decoded.metadata.value as Extract<typeof decoded.metadata, { tag: 'v15' }>['value'];
        const { def } = lookup[pallets.find(({ name }) => name === 'SubtensorModule')!.calls!];
        const orders = def.tag === 'variant' ? def.value : [];
        const { fields } = orders.find(({ name }) => name === 'add_stake_limit')!;
        fields.find(({ name }) => name === 'limit_price')!.name = 'worst_price';
        const former = parseMetadataHex(toHex(codec.enc(decoded)));

        // Amounts that no other case builds, since a call is refused once it was read otherwise.
        const args = [HOTKEY, 64, AMOUNT + 1n, AMOUNT + 2n, true];
        const quoted = feeTwin(former, payloadOf(buildCall(former, 'SubtensorModule', 'add_stake_limit', args)));
        const next = [HOTKEY, 64, AMOUNT + 3n, AMOUNT + 4n, true];
        expect(feeTwin(parsed, payloadOf(buildCall(parsed, 'SubtensorModule', 'add_stake_limit', next)))).toEqual(
            quoted,
        );
        for (const secret of secrets) expect(quoted.method).not.toContain(secret);
    });

    it('leaves any other call, and a batch without an order, as they stand', () => {
        const remark = buildCall(parsed, 'System', 'remark', { remark: new Uint8Array([1, 2, 3]) });
        const remarks = buildCall(parsed, 'Utility', 'batch_all', { calls: [remark, remark] });
        const empty = buildCall(parsed, 'Utility', 'batch_all', { calls: [] });
        for (const call of [remark, remarks, empty, new Uint8Array([0xff, 0xff, 1])]) {
            const payload = payloadOf(call);
            expect(feeTwin(parsed, payload)).toBe(payload);
        }
    });

    it('is what the node reads for a fee, as long as the order itself', async () => {
        const order = buildCall(parsed, 'SubtensorModule', 'swap_stake_limit', {
            hotkey: HOTKEY,
            origin_netuid: 64,
            destination_netuid: 51,
            alpha_amount: AMOUNT,
            limit_price: AMOUNT,
            allow_partial: false,
        });
        const request = vi.fn(async (_method: string, [hex]: [string]) => ({
            class: 'normal',
            partialFee: String(fromHex(hex).length),
        }));
        const fee = await getFeeEstimate({ request } as unknown as SubstrateClient, parsed, payloadOf(order));
        const sent = request.mock.calls[0][1][0];
        const decoded = getExtrinsicDecoder(fromHex(metadataHex))(fromHex(sent));
        expect(toHex(decoded.callData)).toBe(feeTwin(parsed, payloadOf(order)).method);
        for (const secret of secrets) expect(sent).not.toContain(secret);
        // The signer, the signature and the extensions of a two-byte nonce, whatever the call.
        const bare = buildCall(parsed, 'System', 'remark', { remark: new Uint8Array(order.length - 3) });
        expect(await getFeeEstimate({ request } as unknown as SubstrateClient, parsed, payloadOf(bare))).toBe(fee);
    });
});
