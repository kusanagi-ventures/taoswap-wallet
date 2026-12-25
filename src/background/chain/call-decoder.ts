/**
 * Call decoding: decode SCALE-encoded call data into structured info.
 *
 * Replaces api.createType('Call', hex) + api.registry.findMetaCall.
 */
import type { ParsedMetadata } from './metadata';
import { type RawDecodedCall, CallDecodeError } from './types';
import { Bytes, Tuple } from '@polkadot-api/substrate-bindings';
import { fromHex } from '@polkadot-api/utils';
import { CALL_ARGS } from '../../shared/call-labels';
import { MAX_DECODE_DEPTH } from './pallets';

export const BATCH_METHODS = new Set(['batch_all', 'batch', 'force_batch']);

/**
 * Decode a SCALE-encoded call data hex string into pallet name, method name, and args.
 */
export function decodeCall(parsed: ParsedMetadata, callDataHex: string): RawDecodedCall {
    const bytes = callDataHex.startsWith('0x') ? fromHex(callDataHex) : fromHex('0x' + callDataHex);

    if (bytes.length < 2) {
        throw new CallDecodeError('pallet_unknown');
    }

    const palletIndex = bytes[0];
    const callIndex = bytes[1];
    const argBytes = bytes.slice(2);

    const pallet = parsed.unified.pallets.find((p) => p.index === palletIndex);
    if (!pallet) {
        throw new CallDecodeError('pallet_unknown');
    }

    if (pallet.calls == null) {
        throw new CallDecodeError('method_unknown');
    }

    const callsLookupId =
        typeof pallet.calls === 'object' && pallet.calls !== null
            ? (pallet.calls as { type: number }).type
            : (pallet.calls as number);
    const callLookup = parsed.unified.lookup[callsLookupId];
    if (!callLookup || callLookup.def.tag !== 'variant') {
        throw new CallDecodeError('method_unknown');
    }

    const variants = callLookup.def.value as Array<{ name: string; index: number }>;
    const variant = variants.find((v) => v.index === callIndex);
    if (!variant) {
        throw new CallDecodeError('method_unknown');
    }

    const methodName = variant.name;
    const { codec } = parsed.builder.buildCall(pallet.name, methodName);
    let args: Record<string, unknown> | undefined;
    let unread: Uint8Array;
    try {
        [args, unread] = Tuple.dec(codec.dec, Bytes.dec(Infinity))(argBytes);
    } catch {
        throw new CallDecodeError('args_failed');
    }
    // No argument tells of the bytes left after the last one, so the call cannot be shown as it is.
    if (unread.length > 0) throw new CallDecodeError('args_failed');

    // A call without arguments decodes to nothing.
    return { palletName: pallet.name, methodName, args: args ?? {} };
}

/** Decode call data with the calls that its arguments hold. */
export function decodeCallRecursive(parsed: ParsedMetadata, callDataHex: string): RawDecodedCall {
    return withInnerCalls(decodeCall(parsed, callDataHex));
}

/** A decoded call with those that its arguments hold, populated from PAPI's decoded enum args. */
export function withInnerCalls(raw: RawDecodedCall): RawDecodedCall {
    const innerCalls = extractInnerCalls(raw.args, 1, MAX_DECODE_DEPTH);
    return innerCalls.length > 0 ? { ...raw, innerCalls } : raw;
}

/** The calls that the arguments of a call hold, alone or listed, whatever carries them, run at once or stored for later. */
function extractInnerCalls(args: Record<string, unknown>, depth: number, maxDepth: number): RawDecodedCall[] {
    if (depth > maxDepth) return [];
    return CALL_ARGS.flatMap((name) => args[name] ?? [])
        .map((call) => papiEnumToRawDecodedCall(call as PapiEnumCall, depth, maxDepth))
        .filter((call): call is RawDecodedCall => call !== null);
}

interface PapiEnumCall {
    type: string;
    value: unknown;
}

export function papiEnumToRawDecodedCall(
    enumValue: PapiEnumCall,
    depth: number = 0,
    maxDepth: number = MAX_DECODE_DEPTH,
): RawDecodedCall | null {
    if (depth > maxDepth) return null;
    if (!enumValue || typeof enumValue !== 'object' || !('type' in enumValue)) return null;

    const palletName = enumValue.type;
    const innerEnum = enumValue.value;
    if (!innerEnum || typeof innerEnum !== 'object' || !('type' in innerEnum)) return null;

    const methodName = (innerEnum as PapiEnumCall).type;
    const argsObj = ((innerEnum as unknown as { value: unknown }).value ?? {}) as Record<string, unknown>;

    const innerCalls = extractInnerCalls(argsObj, depth + 1, maxDepth);

    return {
        palletName,
        methodName,
        args: argsObj,
        ...(innerCalls.length > 0 ? { innerCalls } : {}),
    };
}
