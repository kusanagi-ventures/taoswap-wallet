/** Every part of a call's arguments, whole and under its name, as read from the bytes that are signed. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { describe, expect, it } from 'vitest';
import type { ChainHandle } from '../chain';
import { buildCall } from '../chain/call';
import { decodeCallRecursive } from '../chain/call-decoder';
import { parseMetadataHex } from '../chain/metadata';
import { decodeAnnouncementDescription, decodeCallInfo } from '../controller/extrinsic';

const runtime = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-602.scale.gz', import.meta.url)))),
);
const chain = { decodeCallRecursive: (hex: string) => decodeCallRecursive(runtime, hex) } as ChainHandle;

const US = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const VALIDATOR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const FIRST = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const SECOND = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
const MAX_U64 = 2n ** 64n - 1n;

const read = (pallet: string, method: string, args: object) =>
    decodeCallInfo(chain, toHex(buildCall(runtime, pallet, method, args))).info!.args;

describe('the parts of an argument', () => {
    const parts = (pallet: string, method: string, args: object) =>
        Object.fromEntries(read(pallet, method, args).map(({ name, parts }) => [name, parts]));

    it('are the children of a validator, each with the share it takes', () => {
        const children = [
            [MAX_U64 / 2n, FIRST],
            [MAX_U64 / 100n, SECOND],
            [1n, US],
        ];
        expect(parts('SubtensorModule', 'set_children', { hotkey: VALIDATOR, netuid: 7, children })).toEqual({
            hotkey: undefined,
            netuid: undefined,
            children: [`50%: ${FIRST}`, `1%: ${SECOND}`, `<0.0001%: ${US}`],
        });
    });

    it('are one line for each account, and one for a list of figures', () => {
        const signatories = [FIRST, SECOND];
        const call = { type: 'System', value: { type: 'remark', value: { remark: new Uint8Array([1]) } } };
        const multisig = read('Multisig', 'as_multi_threshold_1', { other_signatories: signatories, call });
        expect(multisig.map(({ name, parts }) => [name, parts])).toEqual([
            ['otherSignatories', signatories],
            ['call', undefined],
        ]);
        expect(parts('SubtensorModule', 'claim_root', { subnets: [1, 2, 3] })).toEqual({ subnets: ['1, 2, 3'] });
    });

    it('are five figures a line, so that a long list of them is counted too', () => {
        const uids = Array.from({ length: 256 }, (_, i) => i);
        const { dests } = parts('SubtensorModule', 'set_weights', {
            netuid: 1,
            dests: uids,
            weights: uids,
            version_key: 0n,
        });
        expect(dests).toHaveLength(52);
        expect(dests?.slice(0, 2)).toEqual(['0, 1, 2, 3, 4', '5, 6, 7, 8, 9']);
        expect(dests?.at(-1)).toBe('255');
    });

    it('are counted in a list of lists as well, and in one of long items', () => {
        const odd = (value: unknown) => {
            const raw = { palletName: 'SubtensorModule', methodName: 'batch_reveal_weights', args: { value } };
            const answers = { decodeCallRecursive: () => raw } as unknown as ChainHandle;
            return decodeCallInfo(answers, '0x00').info!.args[0].parts;
        };
        const uids = Array.from({ length: 7 }, (_, i) => i);
        expect(odd([uids, [8, 9]])).toEqual(['1: 0, 1, 2, 3, 4', '1: 5, 6', '8, 9']);
        const long = Object.fromEntries(uids.slice(0, 6).map((i) => [`field_${i}`, i]));
        expect(odd([long])).toEqual(uids.slice(0, 6).map((i) => `1.field_${i}: ${i}`));
        expect(odd([{ to: 'a', of: 1 }])).toEqual(['to: a, of: 1']);
        expect(odd([{ to: 'a', of: undefined }, undefined])).toEqual(['to: a, of: None', 'None']);
        expect(odd({ to: undefined, of: undefined })).toEqual(['to: None', 'of: None']);
    });

    it('name a choice with what it holds, and tell an empty list from one left out', () => {
        const odd = (order: object) => {
            const raw = { palletName: 'LimitOrders', methodName: 'authorize_order', args: { order } };
            const answers = { decodeCallRecursive: () => raw } as unknown as ChainHandle;
            return decodeCallInfo(answers, '0x00').info!.args[0].parts;
        };
        const to = { type: 'Id', value: FIRST };
        expect(odd({ amount: { type: 'Percentage', value: 5 }, relayer: [], to })).toEqual([
            'amount: Percentage(5)',
            'relayer: []',
            `to: ${FIRST}`,
        ]);
        expect(odd({ amount: { type: 'Fixed', value: 5n }, relayer: undefined, to })).toEqual([
            'amount: Fixed(5)',
            'relayer: None',
            `to: ${FIRST}`,
        ]);
    });

    it('stay out of what the vault keeps of an announcement', () => {
        const children = toHex(
            buildCall(runtime, 'SubtensorModule', 'set_children', {
                hotkey: VALIDATOR,
                netuid: 7,
                children: [[1n, FIRST]],
            }),
        );
        const { decodedArgs } = decodeAnnouncementDescription(chain, children);
        expect(decodedArgs?.map((arg) => Object.keys(arg))).toEqual(Array(3).fill(['name', 'value']));
    });

    it('name each field, however deep, and say when an option holds nothing', () => {
        const provider = `0x${'45'.repeat(32)}`;
        const terms = {
            signer: US,
            hotkey: VALIDATOR,
            netuid: 74,
            order_type: { type: 'StopLoss', value: undefined },
            amount: { type: 'LinkedPercentage', value: { provider, pct: 999_999_000 } },
            limit_price: 5_805_901n,
            expiry: 1_813_694_516_675n,
            fee_rate: 0,
            fee_recipient: US,
            relayer: [FIRST, SECOND],
            max_slippage: undefined,
            chain_id: 964n,
            partial_fills_enabled: false,
            has_linked_order: false,
        };
        const order = { type: 'Authorized', value: { nonce: 3n, terms: { type: 'V2', value: terms } } };
        expect(parts('LimitOrders', 'cancel_order', { order }).order).toEqual([
            'Authorized',
            'nonce: 3',
            'terms: V2',
            `terms.signer: ${US}`,
            `terms.hotkey: ${VALIDATOR}`,
            'terms.netuid: 74',
            'terms.order_type: StopLoss',
            'terms.amount: LinkedPercentage',
            `terms.amount.provider: ${provider}`,
            'terms.amount.pct: 999999000',
            'terms.limit_price: 5805901',
            'terms.expiry: 1813694516675',
            'terms.fee_rate: 0',
            `terms.fee_recipient: ${US}`,
            `terms.relayer: ${FIRST}`,
            `terms.relayer: ${SECOND}`,
            'terms.max_slippage: None',
            'terms.chain_id: 964',
            'terms.partial_fills_enabled: false',
            'terms.has_linked_order: false',
        ]);
    });
});
