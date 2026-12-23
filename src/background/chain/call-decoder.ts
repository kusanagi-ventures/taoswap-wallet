/**
 * Call decoding: decode SCALE-encoded call data into structured info.
 *
 * Replaces api.createType('Call', hex) + api.registry.findMetaCall.
 */
import type { ParsedMetadata } from './metadata';
import { type RawDecodedCall, type SignerPayloadJSON, CallDecodeError } from './types';
import { fromHex } from '@polkadot-api/utils';
import { PALLETS, MAX_DECODE_DEPTH } from './pallets';
import { isProxyWrapperCall } from './wrapper-calls';

export const BATCH_METHODS = new Set(['batch_all', 'batch', 'force_batch']);
const MULTISIG_INNER_CALL_METHODS = new Set(['as_multi', 'as_multi_threshold_1']);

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
    let args: Record<string, unknown>;
    try {
        args = codec.dec(argBytes);
    } catch {
        throw new CallDecodeError('args_failed');
    }

    return { palletName: pallet.name, methodName, args };
}

/**
 * Decode the `method` field from a SignerPayloadJSON.
 */
export function decodeCallFromPayload(parsed: ParsedMetadata, payload: SignerPayloadJSON): RawDecodedCall {
    return decodeCall(parsed, payload.method);
}

/**
 * Decode call data with recursive inner call extraction for wrapper calls
 * (batch, proxy, multisig). Inner calls are populated from PAPI's decoded enum args.
 */
export function decodeCallRecursive(
    parsed: ParsedMetadata,
    callDataHex: string,
    maxDepth = MAX_DECODE_DEPTH,
): RawDecodedCall {
    const raw = decodeCall(parsed, callDataHex);
    const innerCalls = extractInnerCalls(raw.palletName, raw.methodName, raw.args, 1, maxDepth);
    if (innerCalls.length > 0) {
        return { ...raw, innerCalls };
    }
    return raw;
}

function extractInnerCalls(
    palletName: string,
    methodName: string,
    args: Record<string, unknown>,
    depth: number,
    maxDepth: number,
): RawDecodedCall[] {
    if (depth > maxDepth) return [];

    if (palletName === PALLETS.Utility && BATCH_METHODS.has(methodName)) {
        const calls = args.calls;
        if (Array.isArray(calls)) {
            return calls
                .map((c) => papiEnumToRawDecodedCall(c, depth, maxDepth))
                .filter((c): c is RawDecodedCall => c !== null);
        }
    }

    if (palletName === PALLETS.Utility && ['dispatch_as', 'as_derivative', 'with_weight'].includes(methodName)) {
        return singleInnerCall(args.call, depth, maxDepth);
    }
    if (palletName === PALLETS.Utility && methodName === 'if_else') {
        return [...singleInnerCall(args.main, depth, maxDepth), ...singleInnerCall(args.fallback, depth, maxDepth)];
    }
    if (isProxyWrapperCall(palletName, methodName)) {
        return singleInnerCall(args.call, depth, maxDepth);
    }
    if (palletName === PALLETS.Multisig && MULTISIG_INNER_CALL_METHODS.has(methodName)) {
        return singleInnerCall(args.call, depth, maxDepth);
    }

    return [];
}

function singleInnerCall(callArg: unknown, depth: number, maxDepth: number): RawDecodedCall[] {
    if (callArg && typeof callArg === 'object' && 'type' in callArg) {
        const decoded = papiEnumToRawDecodedCall(callArg as PapiEnumCall, depth, maxDepth);
        return decoded ? [decoded] : [];
    }
    return [];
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

    const innerCalls = extractInnerCalls(palletName, methodName, argsObj, depth + 1, maxDepth);

    return {
        palletName,
        methodName,
        args: argsObj,
        ...(innerCalls.length > 0 ? { innerCalls } : {}),
    };
}
