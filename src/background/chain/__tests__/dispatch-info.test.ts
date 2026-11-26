import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { u32, type V14Lookup } from '@polkadot-api/substrate-bindings';
import { denormalizeLookup, getLookupCodecBuilder } from '@polkadot-api/metadata-builders';
import { toHex } from '@polkadot-api/utils';
import type { ChainHandle, SignerPayloadJSON } from '../types';
import { TX_WEIGHT_ERROR_MESSAGES as messages } from '../../../shared/tx-messages';
import { RPC_TIMEOUT_MS } from '../../../shared/constants';
import {
    assertExtrinsicWithinLimits,
    assertSufficientWeight,
    getCallDispatchInfo,
    getWeightQueryBlock,
    withWeightCheck,
} from '../dispatch-info';

const invalidate = vi.hoisted(() => vi.fn());
vi.mock('../index', () => ({ invalidateChainHandle: invalidate }));

// Subtensor mainnet spec 486, block 9419940 (0xd54d5847...d2ecc49e9).
// Captured query_call_info(proxy(claim_root)) and query_info(as_multi(...)).
const inner = { ref_time: 2477337400614n, proof_size: 11043782n };
const outer = { ref_time: 2477732614938n, proof_size: 11054791n };
const limit = { ref_time: 2599891843000n, proof_size: 11990383647911208550n };
const block = `0x${'33'.repeat(32)}`;
const genesis = `0x${'44'.repeat(32)}`;
const call = new Uint8Array([16, 0, 7, 121, 0]);
const decoded = { palletName: 'Proxy', methodName: 'proxy', args: { call: 'claim fixture' } };

function makeChain() {
    return {
        specVersion: 486,
        transactionVersion: 1,
        genesisHash: genesis,
        request: vi.fn(async (method: string) => {
            if (method === 'chain_getBlockHash') return block;
            if (method === 'state_getRuntimeVersion') return { specVersion: 486, transactionVersion: 1 };
            return '0x0102';
        }),
        decodeCall: vi.fn(() => decoded),
        buildCall: vi.fn(() => call),
        runtimeCall: vi.fn(async () => ({ weight: inner, class: { type: 'Normal' }, partial_fee: 8348850n })),
        decodeRuntimeCallResult: vi.fn(() => ({ weight: outer, class: { type: 'Normal' } })),
        getConstant: vi.fn((_pallet: string, name: string) =>
            name === 'BlockWeights' ? { per_class: { normal: { max_extrinsic: limit } } } : { normal: 7864320 },
        ),
    };
}

describe('runtime dispatch weight', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => vi.useRealTimers());

    it.each(['state_getRuntimeVersion', 'query_call_info', 'state_call'])(
        'bounds the complete weight check when %s never responds',
        async (hungQuery) => {
            vi.useFakeTimers();
            const chain = makeChain();
            const pending = new Promise<never>(() => undefined);
            const request = chain.request.getMockImplementation()!;
            chain.request.mockImplementation((method) => (method === hungQuery ? pending : request(method)));
            if (hungQuery === 'query_call_info') chain.runtimeCall.mockReturnValue(pending);
            const checked = withWeightCheck(async () => {
                const pinned = await getWeightQueryBlock(chain as unknown as ChainHandle);
                await getCallDispatchInfo(chain as unknown as ChainHandle, call, pinned);
                await assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, pinned);
            });
            const rejected = expect(checked).rejects.toThrow(messages.unavailable);
            await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
            await rejected;
        },
    );

    it('shares one timeout budget across sequential weight RPCs', async () => {
        vi.useFakeTimers();
        const chain = makeChain();
        const request = chain.request.getMockImplementation()!;
        chain.request.mockImplementation(async (method) => {
            await new Promise((resolve) => setTimeout(resolve, RPC_TIMEOUT_MS / 2 + 1));
            return request(method);
        });
        const checked = withWeightCheck(() => getWeightQueryBlock(chain as unknown as ChainHandle));
        const rejected = expect(checked).rejects.toThrow(messages.unavailable);
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
        await rejected;
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
        await expect(checked).rejects.toThrow(messages.unavailable);
    });

    it('uses the exact full inner call, length and pinned block, without a nonce, signature or multiplier', async () => {
        const chain = makeChain();
        const result = await getCallDispatchInfo(chain as unknown as ChainHandle, call, block);
        expect(result).toEqual({
            weight: { refTime: inner.ref_time, proofSize: inner.proof_size },
            dispatchClass: 'normal',
        });
        expect(chain.runtimeCall).toHaveBeenCalledWith(
            'TransactionPaymentCallApi',
            'query_call_info',
            [{ type: 'Proxy', value: { type: 'proxy', value: decoded.args } }, call.length],
            block,
        );
        expect(chain.request).not.toHaveBeenCalled();
    });

    it('refuses bytes that would be changed by decoding and re-encoding', async () => {
        const chain = makeChain();
        chain.buildCall.mockReturnValue(call.slice(0, -1));
        await expect(getCallDispatchInfo(chain as unknown as ChainHandle, call, block)).rejects.toThrow(
            messages.unavailable,
        );
        expect(chain.runtimeCall).not.toHaveBeenCalled();
    });

    it.each([undefined, -1n, 1, 1n << 64n])('rejects invalid SCALE weight component %s', async (value) => {
        const chain = makeChain();
        chain.runtimeCall.mockResolvedValue({
            weight: { ...inner, ref_time: value },
            class: { type: 'Normal' },
        } as never);
        await expect(getCallDispatchInfo(chain as unknown as ChainHandle, call, block)).rejects.toThrow(
            messages.unavailable,
        );
    });

    it('accepts equality in both dimensions and rejects either component one unit too low', () => {
        const required = { refTime: inner.ref_time, proofSize: inner.proof_size };
        expect(() => assertSufficientWeight(required, required)).not.toThrow();
        expect(() => assertSufficientWeight(required, { ...required, refTime: required.refTime - 1n })).toThrow(
            messages.changed,
        );
        expect(() => assertSufficientWeight(required, { ...required, proofSize: required.proofSize - 1n })).toThrow(
            messages.changed,
        );
    });

    it('pins runtime queries to the best block and accepts a matching payload', async () => {
        const chain = makeChain();
        expect(
            await getWeightQueryBlock(
                chain as unknown as ChainHandle,
                {
                    specVersion: '0x1e6',
                    transactionVersion: '0x1',
                    genesisHash: genesis,
                } as SignerPayloadJSON,
            ),
        ).toBe(block);
        expect(chain.request).toHaveBeenCalledWith('state_getRuntimeVersion', [block]);
    });

    it('invalidates stale cached metadata after a runtime upgrade', async () => {
        const chain = makeChain();
        chain.request.mockImplementation(async (method) =>
            method === 'chain_getBlockHash' ? block : { specVersion: 487, transactionVersion: 1 },
        );
        await expect(getWeightQueryBlock(chain as unknown as ChainHandle)).rejects.toThrow(messages.changed);
        expect(invalidate).toHaveBeenCalledOnce();
    });

    it('rejects a payload prepared with a different runtime or network', async () => {
        for (const payload of [
            { specVersion: '485', transactionVersion: '1', genesisHash: genesis },
            { specVersion: '486', transactionVersion: '2', genesisHash: genesis },
            { specVersion: '486', transactionVersion: '1', genesisHash: block },
        ]) {
            await expect(
                getWeightQueryBlock(makeChain() as unknown as ChainHandle, payload as SignerPayloadJSON),
            ).rejects.toThrow(messages.changed);
        }
    });

    it('fails closed on a provider error instead of using a static weight', async () => {
        await expect(
            withWeightCheck(async () => {
                throw new Error('private RPC details');
            }),
        ).rejects.toThrow(messages.unavailable);
    });
});

describe('complete extrinsic admission', () => {
    it.each(['Normal', 'Operational', 'Mandatory'])(
        'reads the SCALE-decoded BlockLength for %s',
        async (dispatchClass) => {
            // Extracted from Subtensor mainnet spec 486, block 9419940; identical in localnet spec 487.
            // Preserve the real type IDs and the Rust `max` wrapper. PAPI's actual lookup/codec
            // builders (also used by buildConstant) must unwrap it; a flat mock cannot prove this.
            const lookup: V14Lookup = [];
            lookup[4] = {
                id: 4,
                path: [],
                params: [],
                def: { tag: 'primitive', value: { tag: 'u32', value: undefined } },
                docs: [],
            };
            lookup[132] = {
                id: 132,
                path: ['frame_system', 'limits', 'BlockLength'],
                params: [],
                def: {
                    tag: 'composite',
                    value: [{ name: 'max', type: 133, typeName: 'PerDispatchClass<u32>', docs: [] }],
                },
                docs: [],
            };
            lookup[133] = {
                id: 133,
                path: ['frame_support', 'dispatch', 'PerDispatchClass'],
                params: [{ name: 'T', type: 4 }],
                def: {
                    tag: 'composite',
                    value: [
                        { name: 'normal', type: 4, typeName: 'T', docs: [] },
                        { name: 'operational', type: 4, typeName: 'T', docs: [] },
                        { name: 'mandatory', type: 4, typeName: 'T', docs: [] },
                    ],
                },
                docs: [],
            };
            const codec = getLookupCodecBuilder(denormalizeLookup(lookup))(132);
            const encoded = '0x000078000000a0000000a000';
            const lengths = codec.dec(encoded);
            expect(lengths).toEqual({ normal: 7864320, operational: 10485760, mandatory: 10485760 });
            expect(toHex(codec.enc(lengths))).toBe(encoded);

            const chain = makeChain();
            chain.decodeRuntimeCallResult.mockReturnValue({ weight: outer, class: { type: dispatchClass } });
            chain.getConstant.mockImplementation((_pallet, name) =>
                name === 'BlockWeights'
                    ? { per_class: { [dispatchClass.toLowerCase()]: { max_extrinsic: limit } } }
                    : lengths,
            );
            await expect(
                assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block),
            ).resolves.toBeUndefined();
        },
    );

    it('accepts the captured claim, encodes Extrinsic + u32 length, and preserves the pinned block', async () => {
        const chain = makeChain();
        const bytes = new Uint8Array([8, 132]);
        await assertExtrinsicWithinLimits(chain as unknown as ChainHandle, bytes, block);
        expect(chain.request).toHaveBeenCalledWith('state_call', [
            'TransactionPaymentApi_query_info',
            toHex(new Uint8Array([...bytes, ...u32.enc(bytes.length)])),
            block,
        ]);
        expect(limit.proof_size).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    });

    it.each([
        { ...outer, ref_time: 2973200095061n }, // Previous 6/5 inflation.
        { ...outer, proof_size: limit.proof_size + 1n },
    ])('rejects an extrinsic above either runtime limit', async (weight) => {
        const chain = makeChain();
        chain.decodeRuntimeCallResult.mockReturnValue({ weight, class: { type: 'Normal' } });
        await expect(assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block)).rejects.toThrow(
            messages.exceedsLimit,
        );
    });

    it('accepts exact limits, including u64 proof size without rounding', async () => {
        const chain = makeChain();
        chain.decodeRuntimeCallResult.mockReturnValue({ weight: limit, class: { type: 'Normal' } });
        await expect(
            assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block),
        ).resolves.toBeUndefined();
    });

    it('uses the returned dispatch class, not a hardcoded Normal cap', async () => {
        const chain = makeChain();
        chain.decodeRuntimeCallResult.mockReturnValue({ weight: outer, class: { type: 'Operational' } });
        chain.getConstant.mockImplementation((_pallet, name) =>
            name === 'BlockWeights'
                ? ({ per_class: { operational: { max_extrinsic: undefined } } } as never)
                : ({ operational: 1000 } as never),
        );
        await expect(
            assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block),
        ).resolves.toBeUndefined();
    });

    it('checks the actual encoded length independently of dispatch weight', async () => {
        const chain = makeChain();
        chain.getConstant.mockImplementation((_pallet, name) =>
            name === 'BlockWeights' ? { per_class: { normal: { max_extrinsic: limit } } } : { normal: call.length - 1 },
        );
        await expect(assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block)).rejects.toThrow(
            messages.exceedsLimit,
        );
    });

    it.each([undefined, { per_class: {} }, { per_class: { normal: {} } }])(
        'rejects unavailable limit metadata',
        async (value) => {
            const chain = makeChain();
            chain.getConstant.mockReturnValue(value as never);
            await expect(assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block)).rejects.toThrow(
                messages.unavailable,
            );
        },
    );

    it('rejects an empty runtime result', async () => {
        const chain = makeChain();
        chain.request.mockResolvedValue('0x');
        await expect(assertExtrinsicWithinLimits(chain as unknown as ChainHandle, call, block)).rejects.toThrow(
            messages.unavailable,
        );
    });
});
