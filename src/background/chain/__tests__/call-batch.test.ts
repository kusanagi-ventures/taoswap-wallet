// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { buildBatchAll, flattenBatch } from '../call';
import type { ParsedMetadata } from '../metadata';
import { PALLETS, CALLS } from '../pallets';

vi.mock('../call-meaning', () => ({ sameCall: (_parsed: unknown, callData: Uint8Array) => callData }));

const BATCH_PALLET_IDX = 0x0b;
const BATCH_METHOD_IDX = 0x02;

/**
 * Creates a mock ParsedMetadata with a synthetic DynamicBuilder that uses
 * identity-like encoding: the "encoded" form is JSON bytes, and decode
 * parses them back. This lets us verify the structural logic of
 * buildBatchAll and flattenBatch without real metadata.
 */
function makeMockParsed(): ParsedMetadata {
    const jsonEnc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    const jsonDec = (v: Uint8Array) => JSON.parse(new TextDecoder().decode(v));

    const callCodec = { enc: jsonEnc, dec: jsonDec };
    const batchCodec = { enc: jsonEnc, dec: jsonDec };

    const builder = {
        buildCall: vi.fn((pallet: string, method: string) => {
            if (pallet === PALLETS.Utility && method === CALLS.Utility.batch_all) {
                return { codec: batchCodec, location: [BATCH_PALLET_IDX, BATCH_METHOD_IDX] };
            }
            throw new Error(`Unexpected buildCall: ${pallet}.${method}`);
        }),
        buildDefinition: vi.fn(() => callCodec),
    };

    const utilityPallet = {
        name: 'Utility',
        calls: { type: 50 },
    };

    return {
        unified: {
            lookup: {
                50: {
                    def: {
                        tag: 'variant',
                        value: [
                            {
                                name: 'batch_all',
                                fields: [{ name: 'calls', type: 60 }],
                            },
                        ],
                    },
                },
                60: { def: { tag: 'sequence', value: 70 } },
            },
            pallets: [utilityPallet],
        },
        builder,
    } as unknown as ParsedMetadata;
}

function makeCallBytes(data: Record<string, unknown>): Uint8Array {
    return new TextEncoder().encode(JSON.stringify(data));
}

function makeBatchCallBytes(calls: unknown[]): Uint8Array {
    const argsBytes = new TextEncoder().encode(JSON.stringify({ calls }));
    const result = new Uint8Array(2 + argsBytes.length);
    result[0] = BATCH_PALLET_IDX;
    result[1] = BATCH_METHOD_IDX;
    result.set(argsBytes, 2);
    return result;
}

describe('buildBatchAll', () => {
    it('throws for empty calls array', () => {
        const parsed = makeMockParsed();
        expect(() => buildBatchAll(parsed, [])).toThrow('calls array must not be empty');
    });

    it('encodes calls with correct batch pallet+method prefix', () => {
        const parsed = makeMockParsed();
        const call1 = makeCallBytes({ section: 'Balances', method: 'transfer' });
        const call2 = makeCallBytes({ section: 'Staking', method: 'stake' });

        const result = buildBatchAll(parsed, [call1, call2]);

        expect(result[0]).toBe(BATCH_PALLET_IDX);
        expect(result[1]).toBe(BATCH_METHOD_IDX);
    });

    it('passes decoded structured calls to batch codec', () => {
        const parsed = makeMockParsed();
        const call1Data = { section: 'Balances', method: 'transfer' };
        const call2Data = { section: 'Staking', method: 'stake' };

        const result = buildBatchAll(parsed, [makeCallBytes(call1Data), makeCallBytes(call2Data)]);

        const encodedArgs = JSON.parse(new TextDecoder().decode(result.slice(2)));
        expect(encodedArgs).toEqual({ calls: [call1Data, call2Data] });
    });
});

describe('flattenBatch', () => {
    it('appends extra call to existing batchAll', () => {
        const parsed = makeMockParsed();
        const existingCalls = [{ section: 'A' }, { section: 'B' }];
        const existing = makeBatchCallBytes(existingCalls);
        const extra = makeCallBytes({ section: 'C' });

        const result = flattenBatch(parsed, existing, extra);

        expect(result[0]).toBe(BATCH_PALLET_IDX);
        expect(result[1]).toBe(BATCH_METHOD_IDX);
        const decoded = JSON.parse(new TextDecoder().decode(result.slice(2)));
        expect(decoded.calls).toEqual([{ section: 'A' }, { section: 'B' }, { section: 'C' }]);
    });

    it('prepends extra call to existing batchAll when prepend=true', () => {
        const parsed = makeMockParsed();
        const existingCalls = [{ section: 'A' }, { section: 'B' }];
        const existing = makeBatchCallBytes(existingCalls);
        const extra = makeCallBytes({ section: 'C' });

        const result = flattenBatch(parsed, existing, extra, true);

        const decoded = JSON.parse(new TextDecoder().decode(result.slice(2)));
        expect(decoded.calls).toEqual([{ section: 'C' }, { section: 'A' }, { section: 'B' }]);
    });

    it('wraps non-batch call + extra call in new batchAll', () => {
        const parsed = makeMockParsed();
        const existingData = { section: 'Transfer' };
        const existing = makeCallBytes(existingData);
        const extraData = { section: 'Fee' };
        const extra = makeCallBytes(extraData);

        const result = flattenBatch(parsed, existing, extra);

        expect(result[0]).toBe(BATCH_PALLET_IDX);
        expect(result[1]).toBe(BATCH_METHOD_IDX);
        const decoded = JSON.parse(new TextDecoder().decode(result.slice(2)));
        expect(decoded.calls).toEqual([existingData, extraData]);
    });

    it('wraps non-batch + extra with prepend=true', () => {
        const parsed = makeMockParsed();
        const existing = makeCallBytes({ section: 'Transfer' });
        const extra = makeCallBytes({ section: 'Fee' });

        const result = flattenBatch(parsed, existing, extra, true);

        const decoded = JSON.parse(new TextDecoder().decode(result.slice(2)));
        expect(decoded.calls).toEqual([{ section: 'Fee' }, { section: 'Transfer' }]);
    });

    it('uses metadata-aware detection (not hardcoded pallet index)', () => {
        const parsed = makeMockParsed();
        const nonBatchPayload = { section: 'NonBatch' };
        const nonBatch = makeCallBytes(nonBatchPayload);
        const extra = makeCallBytes({ section: 'Extra' });

        expect(nonBatch[0]).not.toBe(BATCH_PALLET_IDX);

        const result = flattenBatch(parsed, nonBatch, extra);

        const decoded = JSON.parse(new TextDecoder().decode(result.slice(2)));
        expect(decoded.calls).toHaveLength(2);
        expect(decoded.calls[0]).toEqual(nonBatchPayload);
    });
});
