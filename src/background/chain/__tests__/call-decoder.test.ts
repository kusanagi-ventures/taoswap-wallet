// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { decodeCall } from '../call-decoder';
import { CallDecodeError } from '../types';
import type { ParsedMetadata } from '../metadata';

function makeMockParsed({
    palletIndex = 0x05,
    palletName = 'Balances',
    callIndex = 0x03,
    methodName = 'transfer_keep_alive',
    argsResult = { dest: '5abc', value: '100' } as Record<string, unknown>,
    throwOnDec = false,
    callsType = 0,
    hasCalls = true,
    lookupTag = 'variant' as string,
}: {
    palletIndex?: number;
    palletName?: string;
    callIndex?: number;
    methodName?: string;
    argsResult?: Record<string, unknown>;
    throwOnDec?: boolean;
    callsType?: number;
    hasCalls?: boolean;
    lookupTag?: string;
} = {}): ParsedMetadata {
    const codec = {
        enc: () => new Uint8Array(),
        dec: throwOnDec
            ? () => {
                  throw new Error('codec error');
              }
            : () => argsResult,
    };
    return {
        unified: {
            pallets: [
                {
                    index: palletIndex,
                    name: palletName,
                    calls: hasCalls ? { type: callsType } : null,
                } as unknown as ParsedMetadata['unified']['pallets'][0],
            ],
            lookup: {
                [callsType]: {
                    def: {
                        tag: lookupTag,
                        value: [{ name: methodName, index: callIndex }],
                    },
                },
            } as unknown as ParsedMetadata['unified']['lookup'],
        },
        builder: {
            buildCall: () => ({ codec }),
        },
    } as unknown as ParsedMetadata;
}

describe('decodeCall', () => {
    it('decodes a well-formed call', () => {
        const parsed = makeMockParsed();
        const result = decodeCall(parsed, '0x0503aabb');
        expect(result.palletName).toBe('Balances');
        expect(result.methodName).toBe('transfer_keep_alive');
        expect(result.args).toEqual({ dest: '5abc', value: '100' });
    });

    it('throws CallDecodeError(pallet_unknown) when call data is too short', () => {
        const parsed = makeMockParsed();
        expect(() => decodeCall(parsed, '0x05')).toThrowError(CallDecodeError);
        try {
            decodeCall(parsed, '0x05');
        } catch (err) {
            expect(err).toBeInstanceOf(CallDecodeError);
            expect((err as CallDecodeError).reason).toBe('pallet_unknown');
        }
    });

    it('throws CallDecodeError(pallet_unknown) when pallet index not found', () => {
        const parsed = makeMockParsed({ palletIndex: 0xff });
        expect(() => decodeCall(parsed, '0x0503')).toThrowError(CallDecodeError);
        try {
            decodeCall(parsed, '0x0503');
        } catch (err) {
            expect((err as CallDecodeError).reason).toBe('pallet_unknown');
        }
    });

    it('throws CallDecodeError(method_unknown) when pallet has no calls', () => {
        const parsed = makeMockParsed({ hasCalls: false });
        expect(() => decodeCall(parsed, '0x0503')).toThrowError(CallDecodeError);
        try {
            decodeCall(parsed, '0x0503');
        } catch (err) {
            expect((err as CallDecodeError).reason).toBe('method_unknown');
        }
    });

    it('throws CallDecodeError(method_unknown) when lookup tag is not variant', () => {
        const parsed = makeMockParsed({ lookupTag: 'struct' });
        expect(() => decodeCall(parsed, '0x0503')).toThrowError(CallDecodeError);
        try {
            decodeCall(parsed, '0x0503');
        } catch (err) {
            expect((err as CallDecodeError).reason).toBe('method_unknown');
        }
    });

    it('throws CallDecodeError(method_unknown) when call index not in variants', () => {
        const parsed = makeMockParsed({ callIndex: 0x99 });
        expect(() => decodeCall(parsed, '0x0503')).toThrowError(CallDecodeError);
        try {
            decodeCall(parsed, '0x0503');
        } catch (err) {
            expect((err as CallDecodeError).reason).toBe('method_unknown');
        }
    });

    it('throws CallDecodeError(args_failed) when codec.dec throws', () => {
        const parsed = makeMockParsed({ throwOnDec: true });
        expect(() => decodeCall(parsed, '0x0503')).toThrowError(CallDecodeError);
        try {
            decodeCall(parsed, '0x0503');
        } catch (err) {
            expect((err as CallDecodeError).reason).toBe('args_failed');
        }
    });
});
