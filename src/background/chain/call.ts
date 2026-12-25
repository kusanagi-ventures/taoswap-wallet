/**
 * Call encoding: buildCall, buildBatchAll, buildBatch, flattenBatch.
 *
 * All call encoding goes through this module — no direct codec usage elsewhere.
 *
 * PAPI DynamicBuilder codec contract:
 *   - Enum/variant fields: {type: "VariantName", value: <inner>}
 *   - Option fields: undefined = None, direct value = Some
 *   - Call-type fields: structured {type: "Pallet", value: {type: "method", value: {args}}}
 *
 * This module normalizes legacy PJS-style args (e.g. {Id: addr}, string enums, raw Uint8Array
 * calls) into PAPI format transparently, so callers never need to change.
 */
import type { ParsedMetadata } from './metadata';
import { getCallFieldNames, getCallFieldInfo } from './metadata';
import { sameCall } from './call-meaning';
import { PALLETS, CALLS } from './pallets';
import { toHex } from '@polkadot-api/utils';

// ---------------------------------------------------------------------------
// Call-type ID resolution (cached per ParsedMetadata instance)
// ---------------------------------------------------------------------------

function resolveCallTypeId(parsed: ParsedMetadata): number {
    const fields = getCallFieldInfo(parsed.unified, PALLETS.Utility, CALLS.Utility.batch_all);
    const callsField = fields.find((f) => f.name === 'calls');
    if (!callsField) throw new Error('Cannot resolve Call type: batch_all has no calls field');
    const vecType = parsed.unified.lookup[callsField.typeId];
    if (vecType?.def?.tag !== 'sequence') throw new Error('Cannot resolve Call type: calls is not a sequence');
    return vecType.def.value as number;
}

let _cachedCallTypeId: number | undefined;
let _cachedParsedRef: ParsedMetadata | undefined;

function getCallTypeId(parsed: ParsedMetadata): number {
    if (_cachedParsedRef === parsed && _cachedCallTypeId !== undefined) return _cachedCallTypeId;
    _cachedCallTypeId = resolveCallTypeId(parsed);
    _cachedParsedRef = parsed;
    return _cachedCallTypeId;
}

// ---------------------------------------------------------------------------
// Arg normalizer: PJS format → PAPI format
// ---------------------------------------------------------------------------

interface LookupEntry {
    def: {
        tag: string;
        value: unknown;
    };
    path?: string[];
    params?: Array<{ name: string; type?: number }>;
}

interface VariantDef {
    name: string;
    index: number;
    fields: Array<{ name?: string; type: number }>;
}

function isOptionType(entry: LookupEntry): boolean {
    if (entry.def.tag !== 'variant') return false;
    const variants = entry.def.value as VariantDef[];
    return (
        variants.length === 2 &&
        variants[0].name === 'None' &&
        variants[1].name === 'Some' &&
        (entry.path?.[0] === 'Option' || entry.path?.includes('Option') === true)
    );
}

/**
 * Normalize a single field value from PJS/legacy format to PAPI format,
 * based on the field's type definition in metadata.
 *
 * @internal Exported for unit testing only.
 */
export function normalizeFieldValue(parsed: ParsedMetadata, typeId: number, value: unknown): unknown {
    if (value === undefined) return undefined;

    const entry = parsed.unified.lookup[typeId] as LookupEntry | undefined;
    if (!entry) return value;

    // Option<T>: undefined/null = None, otherwise normalize inner value for Some
    if (isOptionType(entry)) {
        if (value === null) return undefined;
        const someVariant = (entry.def.value as VariantDef[]).find((v) => v.name === 'Some');
        if (someVariant && someVariant.fields.length > 0) {
            return normalizeFieldValue(parsed, someVariant.fields[0].type, value);
        }
        return value;
    }

    // Variant / enum
    if (entry.def.tag === 'variant') {
        const variants = entry.def.value as VariantDef[];

        // Already correct PAPI format: {type: "X", value: Y}
        if (
            value &&
            typeof value === 'object' &&
            'type' in value &&
            typeof (value as Record<string, unknown>).type === 'string'
        ) {
            return value;
        }

        // String → unit variant name or MultiAddress Id
        if (typeof value === 'string') {
            const unitMatch = variants.find((v) => v.name === value && v.fields.length === 0);
            if (unitMatch) return { type: value, value: undefined };

            const idVariant = variants.find((v) => v.name === 'Id' && v.fields.length === 1);
            if (idVariant) return { type: 'Id', value };
        }

        // PJS single-key object: {Id: addr} → {type: "Id", value: addr}
        if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)) {
            const keys = Object.keys(value as object);
            if (keys.length === 1) {
                const variantName = keys[0];
                const variant = variants.find((v) => v.name === variantName);
                if (variant) {
                    return { type: variantName, value: (value as Record<string, unknown>)[variantName] };
                }
            }
        }

        // Call-type variant: decode raw bytes to structured object
        if (value instanceof Uint8Array && typeId === getCallTypeId(parsed)) {
            const callCodec = parsed.builder.buildDefinition(typeId);
            return callCodec.dec(sameCall(parsed, value));
        }
    }

    // Sequence/Vec: normalize each element
    if (entry.def.tag === 'sequence' && Array.isArray(value)) {
        const innerTypeId = entry.def.value as number;
        return value.map((item) => normalizeFieldValue(parsed, innerTypeId, item));
    }

    return value;
}

/**
 * Normalize all fields of a call's named args object.
 */
function normalizeCallArgs(
    parsed: ParsedMetadata,
    pallet: string,
    method: string,
    namedArgs: Record<string, unknown>,
): Record<string, unknown> {
    const fields = getCallFieldInfo(parsed.unified, pallet, method);
    if (fields.length === 0) return namedArgs;

    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(namedArgs)) {
        const field = fields.find((f) => f.name === key);
        if (field) {
            result[key] = normalizeFieldValue(parsed, field.typeId, value);
        } else {
            result[key] = value;
        }
    }
    return result;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** The bytes of a call that is neither shown nor signed, whatever was read in them before. */
export function encodeCall(parsed: ParsedMetadata, pallet: string, method: string, args: unknown): Uint8Array {
    const { codec, location } = parsed.builder.buildCall(pallet, method);

    let namedArgs: Record<string, unknown>;
    if (Array.isArray(args)) {
        const fieldNames = getCallFieldNames(parsed.unified, pallet, method);
        if (fieldNames.length > 0 && args.length > 0) {
            const obj: Record<string, unknown> = {};
            for (let i = 0; i < fieldNames.length && i < args.length; i++) {
                obj[fieldNames[i]] = args[i];
            }
            namedArgs = obj;
        } else {
            namedArgs = args as unknown as Record<string, unknown>;
        }
    } else {
        namedArgs = args as Record<string, unknown>;
    }

    const normalized = normalizeCallArgs(parsed, pallet, method, namedArgs);
    const encodedArgs = codec.enc(normalized);
    const callData = new Uint8Array(2 + encodedArgs.length);
    callData[0] = location[0];
    callData[1] = location[1];
    callData.set(encodedArgs, 2);
    return callData;
}

/**
 * Encode a call to raw SCALE bytes.
 * Sync: operates on pre-loaded metadata builder.
 *
 * Transparently normalizes PJS-style args to PAPI format:
 *   {Id: addr}     → {type: "Id", value: addr}
 *   "Any"          → {type: "Any", value: undefined}
 *   Uint8Array     → decoded structured call (for Call-type fields)
 *
 * @param args - Either a named object matching metadata field names,
 *               or a positional array that will be zipped with field names.
 */
export function buildCall(parsed: ParsedMetadata, pallet: string, method: string, args: unknown): Uint8Array {
    return sameCall(parsed, encodeCall(parsed, pallet, method, args));
}

/**
 * Compose multiple already-encoded calls into a single Utility batch, `batch_all` or `batch`.
 * Each call in the array is raw SCALE call data (with pallet+method prefix).
 *
 * Internally decodes each call to structured PAPI format for correct encoding.
 */
function composeBatch(parsed: ParsedMetadata, method: 'batch_all' | 'batch', calls: Uint8Array[]): Uint8Array {
    if (calls.length === 0) {
        throw new Error(`${method}: calls array must not be empty`);
    }

    const callTypeId = getCallTypeId(parsed);
    const callCodec = parsed.builder.buildDefinition(callTypeId);
    const structuredCalls = calls.map((c) => callCodec.dec(sameCall(parsed, c)));

    const { codec: batchCodec, location: batchLoc } = parsed.builder.buildCall(PALLETS.Utility, CALLS.Utility[method]);

    const encodedArgs = batchCodec.enc({ calls: structuredCalls });
    const batchCallData = new Uint8Array(2 + encodedArgs.length);
    batchCallData[0] = batchLoc[0];
    batchCallData[1] = batchLoc[1];
    batchCallData.set(encodedArgs, 2);
    return sameCall(parsed, batchCallData);
}

/** Every call or none: one refused undoes those before it. */
export function buildBatchAll(parsed: ParsedMetadata, calls: Uint8Array[]): Uint8Array {
    return composeBatch(parsed, 'batch_all', calls);
}

/** In order, stopping at the first one refused: those before it stay done. */
export function buildBatch(parsed: ParsedMetadata, calls: Uint8Array[]): Uint8Array {
    return composeBatch(parsed, 'batch', calls);
}

/**
 * If `existingCallData` is already a Utility.batch_all, splice `extraCallData`
 * into its call list (append by default, prepend if `prepend=true`).
 * Otherwise wrap both in a new batch_all.
 *
 * Uses metadata-aware detection: reads the Utility.batch_all pallet+method indices
 * from the DynamicBuilder, then compares against the first two bytes of the existing call.
 */
export function flattenBatch(
    parsed: ParsedMetadata,
    existingCallData: Uint8Array,
    extraCallData: Uint8Array,
    prepend = false,
): Uint8Array {
    const { codec: batchCodec, location: batchLoc } = parsed.builder.buildCall(
        PALLETS.Utility,
        CALLS.Utility.batch_all,
    );
    const [batchPalletIdx, batchMethodIdx] = batchLoc;

    const callTypeId = getCallTypeId(parsed);
    const callCodec = parsed.builder.buildDefinition(callTypeId);
    const extraDecoded = callCodec.dec(sameCall(parsed, extraCallData));
    sameCall(parsed, existingCallData);

    const isBatchAll =
        existingCallData.length >= 2 &&
        existingCallData[0] === batchPalletIdx &&
        existingCallData[1] === batchMethodIdx;

    let structuredCalls: unknown[];

    if (isBatchAll) {
        const decoded = batchCodec.dec(existingCallData.slice(2)) as { calls: unknown[] };
        structuredCalls = prepend ? [extraDecoded, ...decoded.calls] : [...decoded.calls, extraDecoded];
    } else {
        const existingDecoded = callCodec.dec(existingCallData);
        structuredCalls = prepend ? [extraDecoded, existingDecoded] : [existingDecoded, extraDecoded];
    }

    const encodedArgs = batchCodec.enc({ calls: structuredCalls });
    const result = new Uint8Array(2 + encodedArgs.length);
    result[0] = batchLoc[0];
    result[1] = batchLoc[1];
    result.set(encodedArgs, 2);
    return sameCall(parsed, result);
}

/**
 * Convert call data to hex string.
 */
export function callDataToHex(callData: Uint8Array): string {
    return toHex(callData);
}
