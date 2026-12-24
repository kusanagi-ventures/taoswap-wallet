import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { CALL_ARGS } from '../../shared/call-labels';
import type { ChainHandle, RawDecodedCall } from '../chain';
import { buildCall } from '../chain/call';
import { decodeCall, decodeCallRecursive } from '../chain/call-decoder';
import { parseMetadataHex } from '../chain/metadata';
import { buildTransactionDescription, initChainUtilsFromMetadata } from '../chain-utils';

const runtime = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-602.scale.gz', import.meta.url)))),
);
const chain = {
    getPalletIndex: (name: string) => runtime.unified.pallets.find((pallet) => pallet.name === name)?.index ?? -1,
    decodeCall: (hex: string) => decodeCall(runtime, hex),
    decodeCallRecursive: (hex: string) => decodeCallRecursive(runtime, hex),
} as ChainHandle;

const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const HOTKEY = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const SHORT = { netuid: 66, q: 3_214_526_339_043n, collateral: 64_192_931_325n, min_tao_out: 19_848_000_000n };
const SHORT_AMOUNTS = [
    { name: 'collateral', rao: '64192931325' },
    { name: 'q', rao: '3214526339043' },
    { name: 'min_tao_out', rao: '19848000000' },
];
const LONG = { netuid: 14, lifted_tao: 1n, collateral_alpha: 2n, hotkey: HOTKEY };

interface Call {
    type: string;
    value: { type: string; value: unknown };
}
const call = (pallet: string, method: string, args: unknown): Call => ({
    type: pallet,
    value: { type: method, value: args },
});
const lending = (method: string, args: unknown) => call('Lending', method, args);
const transfer = call('Balances', 'transfer_keep_alive', {
    dest: { type: 'Id', value: BOB },
    value: 900_000_000_000n,
});
const batch = (...calls: Call[]) => call('Utility', 'batch_all', { calls });
const proxied = (inner: Call, real: unknown = { type: 'Id', value: BOB }) =>
    call('Proxy', 'proxy', { real, force_proxy_type: undefined, call: inner });

const describeCall = ({ type, value }: Call) =>
    buildTransactionDescription(toHex(buildCall(runtime, type, value.type, value.value)), chain);

beforeAll(() => initChainUtilsFromMetadata(chain));

describe('whose funds a call moves', () => {
    const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const id = (value: string) => ({ type: 'Id', value });
    const announced = (inner: Call, delegate: unknown = id(ALICE)) =>
        call('Proxy', 'proxy_announced', { delegate, real: id(BOB), force_proxy_type: undefined, call: inner });

    it.each([undefined, { type: 'Staking', value: undefined }])(
        'names the account behind an announced proxy (forced: %o)',
        (force) => {
            const execution = announced(transfer);
            (execution.value.value as { force_proxy_type: unknown }).force_proxy_type = force;
            expect(describeCall(execution)).toMatchObject({ transfer: { recipientAddress: BOB }, realAddress: BOB });
            expect(describeCall(proxied(announced(transfer), id(HOTKEY)))).toMatchObject({ realAddress: BOB });
        },
    );

    it('names a batch and its payer however deep the proxies', () => {
        let nested = batch(lending('open_short', SHORT), transfer);
        for (const real of [BOB, HOTKEY, HOTKEY, HOTKEY, HOTKEY, HOTKEY]) nested = proxied(nested, id(real));
        expect(describeCall(nested)).toMatchObject({ batchLabel: 'Batch all', realAddress: BOB });
    });
});

describe('lending calls of a transaction', () => {
    it.each([
        ['open_short', SHORT, { callName: 'openShort', amounts: SHORT_AMOUNTS }],
        [
            'open_short_with_root_stake',
            { ...SHORT, hotkey: HOTKEY },
            { callName: 'openShortWithRootStake', amounts: SHORT_AMOUNTS, hotkeyAddress: HOTKEY },
        ],
        [
            'close_short',
            { netuid: 66, max_tao_in: 21_000_000_000n },
            { callName: 'closeShort', amounts: [{ name: 'max_tao_in', rao: '21000000000' }] },
        ],
        [
            'open_buy_long',
            { ...LONG, min_alpha_out: 3n },
            {
                callName: 'openBuyLong',
                amounts: [
                    { name: 'collateral_alpha', rao: '2' },
                    { name: 'lifted_tao', rao: '1' },
                    { name: 'min_alpha_out', rao: '3' },
                ],
                hotkeyAddress: HOTKEY,
            },
        ],
        ['close_buy_long', { netuid: 14 }, { callName: 'closeBuyLong', amounts: [] }],
        [
            'close_buy_long_v2',
            { netuid: 14, max_tao_in: 1_500_000_000n },
            { callName: 'closeBuyLongV2', amounts: [{ name: 'max_tao_in', rao: '1500000000' }] },
        ],
        [
            'open_long',
            LONG,
            {
                callName: 'openLong',
                amounts: [
                    { name: 'collateral_alpha', rao: '2' },
                    { name: 'lifted_tao', rao: '1' },
                ],
                hotkeyAddress: HOTKEY,
            },
        ],
        ['close_long', { netuid: 14 }, { callName: 'closeLong', amounts: [] }],
    ])('reads %s as the runtime encodes it', (method, args, expected) => {
        expect(describeCall(lending(method, args))).toEqual({
            transfer: null,
            staking: null,
            lending: [{ netuid: args.netuid, ...expected }],
            mevShield: false,
            batchLabel: null,
        });
    });

    it('names the account a proxy acts for, whose collateral it is', () => {
        const description = describeCall(proxied(lending('open_short', SHORT)));
        expect(description.lending).toEqual([
            { callName: 'openShort', netuid: 66, amounts: SHORT_AMOUNTS, realAddress: BOB },
        ]);
    });

    it('reads every lending call of a batch, each for its own account', () => {
        const description = describeCall(
            batch(transfer, proxied(lending('open_short', SHORT)), batch(lending('close_long', { netuid: 14 }))),
        );
        expect(description.batchLabel).toBe('Batch all');
        expect(description.lending.map(({ callName, realAddress }) => [callName, realAddress])).toEqual([
            ['openShort', BOB],
            ['closeLong', undefined],
        ]);
    });

    it('never reads one lending call out of a request whose batch goes unseen', () => {
        const hidden = batch(lending('open_short', SHORT), transfer);
        const announced = call('Proxy', 'proxy_announced', {
            delegate: { type: 'Id', value: HOTKEY },
            real: { type: 'Id', value: BOB },
            force_proxy_type: undefined,
            call: hidden,
        });
        const deep = proxied(proxied(proxied(proxied(hidden))));
        for (const request of [announced, deep]) {
            const { lending, batchLabel } = describeCall(request);
            expect(lending.length === 0 || batchLabel !== null).toBe(true);
        }
    });

    it('reads no lending call behind a real account it cannot name', () => {
        const real = { type: 'Address32', value: new Uint8Array(32).fill(7) };
        expect(describeCall(proxied(lending('open_short', SHORT), real)).lending).toEqual([]);
    });

    it("leaves root's setters to the generic card", () => {
        expect(describeCall(lending('set_is_shorting_enabled', { enabled: true })).lending).toEqual([]);
    });

    it.each<[string, string, Record<string, unknown>]>([
        ['an argument it does not know', 'open_short', { ...SHORT, max_rate: 1n }],
        ['an argument missing', 'open_short', { netuid: 66, q: 1n, collateral: 1n }],
        ['a renamed argument', 'open_short', { netuid: 66, q: 1n, collateral: 1n, min_out: 1n }],
        ['a bound that became optional', 'close_short', { netuid: 66, max_tao_in: undefined }],
        ['an amount that became a pair', 'open_short', { ...SHORT, q: [1n, 2n] }],
        ['a hotkey that became a MultiAddress', 'open_long', { ...LONG, hotkey: { type: 'Id', value: HOTKEY } }],
        ['a subnet that became a pair', 'close_long', { netuid: [14, 0] }],
    ])('leaves a call with %s to the generic card', (_case, methodName, args) => {
        const changed: RawDecodedCall = { palletName: 'Lending', methodName, args };
        const later = { ...chain, decodeCallRecursive: () => changed };
        expect(buildTransactionDescription('0x2300', later).lending).toEqual([]);
    });
});

describe('payments of a transaction', () => {
    const allowDeath = call('Balances', 'transfer_allow_death', { dest: { type: 'Id', value: HOTKEY }, value: 9n });
    const shielded = call('MevShield', 'submit_encrypted', { ciphertext: new Uint8Array(4) });
    const PAID = { recipientAddress: BOB, amountRao: '900000000000' };

    it('lets no payment of a batch speak for the others', () => {
        expect(describeCall(batch(transfer, allowDeath))).toMatchObject({ transfer: null, batchLabel: 'Batch all' });
        expect(describeCall(batch(transfer))).toMatchObject({ transfer: PAID, batchLabel: 'Batch all' });
        expect(describeCall(batch(batch(transfer, allowDeath)))).toMatchObject({ transfer: null });
        expect(describeCall(proxied(batch(transfer, allowDeath)))).toMatchObject({ transfer: null });
    });

    it('says whose funds a proxy moves', () => {
        const by = (address: string) => ({ type: 'Id', value: address });
        expect(describeCall(transfer).realAddress).toBeUndefined();
        expect(describeCall(proxied(transfer))).toMatchObject({ transfer: PAID, realAddress: BOB });
        expect(describeCall(batch(proxied(transfer, by(HOTKEY))))).toMatchObject({ realAddress: HOTKEY });
        expect(describeCall(proxied(proxied(transfer, by(HOTKEY)))).realAddress).toBe(HOTKEY);
        expect(describeCall(proxied(allowDeath, by(HOTKEY))).realAddress).toBe(HOTKEY);
    });

    it('calls shielded only what the runtime takes out of a block', () => {
        expect(describeCall(shielded).mevShield).toBe(true);
        expect(describeCall(proxied(shielded)).mevShield).toBe(true);
        expect(describeCall(batch(shielded)).mevShield).toBe(false);
        expect(describeCall(batch(shielded, transfer)).mevShield).toBe(false);
    });

    it('decodes every nested call, however deep and on both sides of a choice', () => {
        const names = (decoded: RawDecodedCall): string[] => [
            decoded.methodName,
            ...(decoded.innerCalls ?? []).flatMap(names),
        ];
        const decode = ({ type, value }: Call) =>
            names(chain.decodeCallRecursive(toHex(buildCall(runtime, type, value.type, value.value))));
        const deep = Array.from({ length: 9 }).reduce<Call>((inner) => batch(inner), transfer);
        expect(decode(deep)).toEqual([...Array(9).fill('batch_all'), 'transfer_keep_alive']);
        const either = call('Utility', 'if_else', { main: transfer, fallback: allowDeath });
        expect(decode(either)).toEqual(['if_else', 'transfer_keep_alive', 'transfer_allow_death']);
        const others = { other_signatories: [HOTKEY], call: transfer };
        const max_weight = { ref_time: 1n, proof_size: 1n };
        for (const carrier of [
            call('Multisig', 'as_multi_safe', { threshold: 2, ...others, maybe_timepoint: undefined, max_weight }),
            call('Multisig', 'as_multi_threshold_1_safe', others),
            call('Utility', 'as_safe_derivative', { index: 0, call: transfer }),
        ])
            expect(decode(carrier)).toEqual([carrier.value.type, 'transfer_keep_alive']);
    });

    it('reads a call without arguments, which decodes to nothing', () => {
        const remove = toHex(buildCall(runtime, 'Proxy', 'remove_proxies', undefined as never));
        expect(chain.decodeCallRecursive(remove)).toEqual({
            palletName: 'Proxy',
            methodName: 'remove_proxies',
            args: {},
        });
    });

    it('knows by its name every argument of the runtime that holds a call, and no other', () => {
        type Field = { name: string; typeName: string };
        const { pallets, lookup } = runtime.unified;
        const fields = pallets.flatMap(({ calls }) => {
            const type = (calls as unknown as { type: number } | undefined)?.type;
            const variants = type === undefined ? [] : (lookup[type].def.value as unknown as { fields: Field[] }[]);
            return variants.flatMap((variant) => variant.fields);
        });
        const holdACall = fields.filter(({ typeName }) => typeName.includes('RuntimeCall'));
        expect(holdACall.length).toBeGreaterThan(20);
        expect(fields.filter(({ name }) => CALL_ARGS.includes(name))).toEqual(holdACall);
    });
});
