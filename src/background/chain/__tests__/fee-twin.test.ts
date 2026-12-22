/** A fee is quoted on a twin of the order: same bytes to pay for, none of its account, subnet or figures. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { fromHex, toHex } from '@polkadot-api/utils';
import { stringCamelCase } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { LENDING_CALLS } from '../../../shared/lending';
import { buildCall } from '../call';
import { decodeCall } from '../call-decoder';
import { getFeeEstimate } from '../fee-estimate';
import { ORDERS, feeTwin } from '../fee-twin';
import { parseMetadataHex } from '../metadata';
import type { SignerPayloadJSON } from '../types';

const metadataHex = toHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-600.scale.gz', import.meta.url))),
);
const parsed = parseMetadataHex(metadataHex);

const account = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte));
const [HOTKEY, COLDKEY, RELAY, SENDER] = [0xe1, 0xc2, 0xb3, 0xa4].map(account);
const NOBODY = account(0);
const AMOUNT = 5_123_456_789n;

/** What each argument of an order holds, by its name in the metadata. */
const VALUES: Record<string, unknown> = {
    hotkey: HOTKEY,
    origin_hotkey: HOTKEY,
    destination_hotkey: account(0xd5),
    destination_coldkey: COLDKEY,
    netuid: 64,
    origin_netuid: 64,
    destination_netuid: 51,
    allow_partial: true,
};
const inRuntime = Object.entries(ORDERS).flatMap(([pallet, calls]) =>
    Object.keys(calls).flatMap((method) => {
        const calls = parsed.unified.pallets.find((p) => p.name === pallet)!.calls as unknown as { type: number };
        const variants = parsed.unified.lookup[calls.type].def.value as {
            name: string;
            fields: { name: string }[];
        }[];
        const fields = variants.find((v) => v.name === method)?.fields;
        if (!fields) return [];
        return [
            [
                pallet,
                method,
                Object.fromEntries(fields.map(({ name }) => [name, name in VALUES ? VALUES[name] : AMOUNT])),
            ] as const,
        ];
    }),
);

const payloadOf = (method: Uint8Array, nonce = 5_000): SignerPayloadJSON => ({
    address: SENDER,
    method: toHex(method),
    nonce: `0x${nonce.toString(16).padStart(8, '0')}`,
    era: '0xa500',
    blockHash: `0x${'21'.repeat(32)}`,
    blockNumber: '0xa',
    genesisHash: `0x${'22'.repeat(32)}`,
    specVersion: '0x00000258',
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
    it.each(inRuntime)('quotes %s.%s without its accounts, amounts and subnets', (pallet, method, args) => {
        const keeps = ORDERS[pallet][method].keeps;
        const twin = expectTwin(
            buildCall(parsed, pallet, method, args),
            keeps ? [toHex(decodeAddress(args[keeps] as string)).slice(2)] : [],
        );
        expect([twin.palletName, twin.methodName]).toEqual([pallet, method]);
        for (const [name, value] of Object.entries(twin.args)) {
            if (name === keeps) expect(value).toBe(args[name]);
            else if (name.endsWith('netuid')) expect(value).toBe(1);
            else expect([NOBODY, 0n, false]).toContainEqual(value);
        }
    });

    it('knows every short and long the signing screen explains', () => {
        const lending = Object.keys(ORDERS.Lending).map((name) => stringCamelCase(name));
        expect(Object.keys(LENDING_CALLS).filter((name) => !lending.includes(name))).toEqual([]);
    });

    it('keeps a full sale without a limit as short as it is, and root apart from the subnets', () => {
        const sale = (netuid: number, limit_price?: bigint) =>
            buildCall(parsed, 'SubtensorModule', 'remove_stake_full_limit', { hotkey: HOTKEY, netuid, limit_price });
        expect(expectTwin(sale(64)).args).toEqual({ hotkey: NOBODY, netuid: 1, limit_price: undefined });
        expect(expectTwin(sale(64, AMOUNT)).args).toEqual({ hotkey: NOBODY, netuid: 1, limit_price: 0n });
        expect(expectTwin(sale(0)).args).toEqual({ hotkey: NOBODY, netuid: 0, limit_price: undefined });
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
            expect(second.value.value.amount_staked).toBe(0n);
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

    it('leaves any other call, or a batch that holds one, as it stands', () => {
        const remark = buildCall(parsed, 'System', 'remark', { remark: new Uint8Array([1, 2, 3]) });
        const order = buildCall(parsed, 'Lending', 'close_buy_long', { netuid: 64 });
        const mixed = buildCall(parsed, 'Utility', 'batch_all', { calls: [order, remark] });
        const empty = buildCall(parsed, 'Utility', 'batch_all', { calls: [] });
        for (const call of [remark, mixed, empty, new Uint8Array([0xff, 0xff, 1])]) {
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
