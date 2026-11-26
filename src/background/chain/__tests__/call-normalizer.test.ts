// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { normalizeFieldValue } from '../call';
import type { ParsedMetadata } from '../metadata';

/**
 * Minimal mock ParsedMetadata with synthetic lookup entries
 * for testing normalizeFieldValue in isolation.
 */
function makeParsed(lookup: Record<number, unknown>): ParsedMetadata {
    return {
        unified: { lookup, pallets: [] },
        builder: { buildDefinition: () => ({ dec: (v: unknown) => v, enc: (v: unknown) => v }) },
    } as unknown as ParsedMetadata;
}

const MULTI_ADDRESS_TYPE_ID = 100;
const PROXY_TYPE_TYPE_ID = 101;
const OPTION_TYPE_ID = 102;
const INNER_TYPE_ID = 103;
const SEQUENCE_TYPE_ID = 104;
const PLAIN_TYPE_ID = 105;

const MULTI_ADDRESS_LOOKUP = {
    def: {
        tag: 'variant',
        value: [
            { name: 'Id', index: 0, fields: [{ name: 'value', type: PLAIN_TYPE_ID }] },
            { name: 'Index', index: 1, fields: [{ name: 'index', type: PLAIN_TYPE_ID }] },
            { name: 'Raw', index: 2, fields: [{ name: 'raw', type: PLAIN_TYPE_ID }] },
        ],
    },
    path: ['sp_runtime', 'multiaddress', 'MultiAddress'],
};

const PROXY_TYPE_LOOKUP = {
    def: {
        tag: 'variant',
        value: [
            { name: 'Any', index: 0, fields: [] },
            { name: 'Owner', index: 1, fields: [] },
            { name: 'Staking', index: 2, fields: [] },
        ],
    },
    path: ['subtensor_runtime', 'ProxyType'],
};

const OPTION_LOOKUP = {
    def: {
        tag: 'variant',
        value: [
            { name: 'None', index: 0, fields: [] },
            { name: 'Some', index: 1, fields: [{ name: 'value', type: INNER_TYPE_ID }] },
        ],
    },
    path: ['Option'],
};

const INNER_LOOKUP = {
    def: { tag: 'primitive', value: 'u64' },
};

const SEQUENCE_LOOKUP = {
    def: { tag: 'sequence', value: PROXY_TYPE_TYPE_ID },
};

const PLAIN_LOOKUP = {
    def: { tag: 'primitive', value: 'str' },
};

const ALL_LOOKUPS = {
    [MULTI_ADDRESS_TYPE_ID]: MULTI_ADDRESS_LOOKUP,
    [PROXY_TYPE_TYPE_ID]: PROXY_TYPE_LOOKUP,
    [OPTION_TYPE_ID]: OPTION_LOOKUP,
    [INNER_TYPE_ID]: INNER_LOOKUP,
    [SEQUENCE_TYPE_ID]: SEQUENCE_LOOKUP,
    [PLAIN_TYPE_ID]: PLAIN_LOOKUP,
};

describe('normalizeFieldValue', () => {
    const parsed = makeParsed(ALL_LOOKUPS);

    describe('variant / enum normalization', () => {
        it('converts PJS single-key object {Id: addr} → {type: "Id", value: addr}', () => {
            const result = normalizeFieldValue(parsed, MULTI_ADDRESS_TYPE_ID, { Id: '5GrwvaEF...' });
            expect(result).toEqual({ type: 'Id', value: '5GrwvaEF...' });
        });

        it('converts string unit variant "Any" → {type: "Any", value: undefined}', () => {
            const result = normalizeFieldValue(parsed, PROXY_TYPE_TYPE_ID, 'Any');
            expect(result).toEqual({ type: 'Any', value: undefined });
        });

        it('converts string unit variant "Staking" → {type: "Staking", value: undefined}', () => {
            const result = normalizeFieldValue(parsed, PROXY_TYPE_TYPE_ID, 'Staking');
            expect(result).toEqual({ type: 'Staking', value: undefined });
        });

        it('converts string to {type: "Id", value: string} for MultiAddress type', () => {
            const result = normalizeFieldValue(parsed, MULTI_ADDRESS_TYPE_ID, '5GrwvaEF...');
            expect(result).toEqual({ type: 'Id', value: '5GrwvaEF...' });
        });

        it('passes through already-correct PAPI format {type: "X", value: Y}', () => {
            const input = { type: 'Owner', value: undefined };
            const result = normalizeFieldValue(parsed, PROXY_TYPE_TYPE_ID, input);
            expect(result).toBe(input);
        });

        it('passes through unknown single-key object without matching variant', () => {
            const input = { Unknown: 'data' };
            const result = normalizeFieldValue(parsed, PROXY_TYPE_TYPE_ID, input);
            expect(result).toEqual(input);
        });
    });

    describe('Option normalization', () => {
        it('converts null → undefined (None)', () => {
            const result = normalizeFieldValue(parsed, OPTION_TYPE_ID, null);
            expect(result).toBeUndefined();
        });

        it('passes through undefined as-is', () => {
            const result = normalizeFieldValue(parsed, OPTION_TYPE_ID, undefined);
            expect(result).toBeUndefined();
        });

        it('passes through a primitive Some value', () => {
            const result = normalizeFieldValue(parsed, OPTION_TYPE_ID, 42);
            expect(result).toBe(42);
        });
    });

    describe('sequence normalization', () => {
        it('normalizes each element in a Vec of variants', () => {
            const result = normalizeFieldValue(parsed, SEQUENCE_TYPE_ID, ['Any', 'Staking']);
            expect(result).toEqual([
                { type: 'Any', value: undefined },
                { type: 'Staking', value: undefined },
            ]);
        });

        it('passes through already-correct PAPI format elements', () => {
            const input = [
                { type: 'Any', value: undefined },
                { type: 'Owner', value: undefined },
            ];
            const result = normalizeFieldValue(parsed, SEQUENCE_TYPE_ID, input);
            expect(result).toEqual(input);
        });
    });

    describe('edge cases', () => {
        it('returns undefined for undefined input', () => {
            expect(normalizeFieldValue(parsed, MULTI_ADDRESS_TYPE_ID, undefined)).toBeUndefined();
        });

        it('passes through value when typeId is not in lookup', () => {
            const result = normalizeFieldValue(parsed, 9999, 'some-value');
            expect(result).toBe('some-value');
        });

        it('passes through primitive values for non-variant types', () => {
            const result = normalizeFieldValue(parsed, PLAIN_TYPE_ID, 'hello');
            expect(result).toBe('hello');
        });
    });
});
