/**
 * Module error decoding from metadata and chain-level error constants.
 *
 * Replaces api.registry.findMetaError.
 */
import type { ParsedMetadata } from './metadata';

/**
 * Substring of the error detail returned by the Bittensor node when the
 * per-connection storage read budget is exceeded.
 * Used to detect rate-limit errors and trigger retry logic.
 */
export const STORAGE_RATE_LIMIT_DETAIL = 'Storage work rate limit exceeded';

/**
 * Read a PAPI-decoded DispatchError::Module value.
 * PAPI's DynamicBuilder replaces the raw ModuleError struct with a nested enum:
 *   { type: "PalletName", value: { type: "ErrorName", value: ... } }
 * Returns "PalletName.ErrorName" or null if the structure is unrecognized.
 */
export function resolvePapiModuleError(moduleValue: unknown): string | null {
    const v = moduleValue as { type?: string; value?: { type?: string } } | undefined;
    if (v?.type && v?.value?.type) return `${v.type}.${v.value.type}`;
    return null;
}

/**
 * Decode a module dispatch error (palletIndex + errorIndex) into a human-readable string.
 */
export function decodeModuleError(parsed: ParsedMetadata, palletIndex: number, errorIndex: number): string {
    const pallet = parsed.unified.pallets.find((p) => p.index === palletIndex);
    if (!pallet) {
        return `Unknown pallet (index ${palletIndex}), error index ${errorIndex}`;
    }

    if (pallet.errors == null) {
        return `${pallet.name}: unknown error (no error metadata)`;
    }

    const errLookupId =
        typeof pallet.errors === 'object' && pallet.errors !== null
            ? (pallet.errors as { type: number }).type
            : (pallet.errors as number);
    const errLookup = parsed.unified.lookup[errLookupId];
    if (!errLookup || errLookup.def.tag !== 'variant') {
        return `${pallet.name}: unknown error index ${errorIndex}`;
    }

    const variants = errLookup.def.value as Array<{ name: string; index: number; docs: string[] }>;
    const errorVariant = variants.find((v) => v.index === errorIndex);
    if (!errorVariant) {
        return `${pallet.name}: unknown error index ${errorIndex}`;
    }

    return `${pallet.name}.${errorVariant.name}`;
}
