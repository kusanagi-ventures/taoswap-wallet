/**
 * Metadata parsing, caching, and DynamicBuilder creation.
 *
 * SSOT for chain metadata: parse once, cache by endpoint:specVersion.
 */
import { decAnyMetadata, unifyMetadata, type UnifiedMetadata } from '@polkadot-api/substrate-bindings';
import { getLookupFn, getDynamicBuilder, type MetadataLookup } from '@polkadot-api/metadata-builders';
import { fromHex, toHex } from '@polkadot-api/utils';
import { debug, errDetail } from '../../shared/logger';
import { STORAGE_KEYS, CHAIN_METADATA_DISK_TTL_MS } from '../../shared/constants';
import { getLocalStorageValue, setLocalStorageValue } from '../../platform/storage';
import { RPC_METHODS, PREFERRED_METADATA_VERSION } from './consts';
import { assertSaysTheSame } from './metadata-check';
import type { SubstrateClient } from '@polkadot-api/substrate-client';

export interface ParsedMetadata {
    raw: Uint8Array;
    rawHex: string;
    unified: UnifiedMetadata;
    lookup: MetadataLookup;
    builder: ReturnType<typeof getDynamicBuilder>;
}

interface CachedChainMetadata {
    /** The node, the chain and the runtime that the copy comes from. */
    key: string;
    metadataHex: string;
    savedAt: number;
}

interface ChainInfo {
    genesisHash: string;
    specVersion: number;
    transactionVersion: number;
}

/** Parse a raw metadata hex string, refusing one that contradicts itself about its calls. */
export function parseMetadataHex(metadataHex: string): ParsedMetadata {
    const raw = fromHex(metadataHex);
    const decoded = decAnyMetadata(raw);
    const unified = unifyMetadata(decoded);
    const lookup = getLookupFn(unified);
    assertSaysTheSame(unified, lookup.call);
    // The first account type met is the one written as an address: the one of the calls, so they are read first.
    lookup(lookup.call!);
    const builder = getDynamicBuilder(lookup);
    return { raw, rawHex: metadataHex, unified, lookup, builder };
}

/**
 * Fetch and parse chain metadata + properties from an RPC client.
 * Dynamically discovers the best metadata version (V15 preferred) via
 * Metadata_metadata_versions, falling back to state_getMetadata (V14).
 * Uses a disk cache keyed by endpoint + genesisHash + specVersion to avoid redundant
 * 2 MB metadata downloads across service worker restarts. The copy is parsed while the line opens,
 * and serves once the node says that it still runs that version. The disk holds one copy, that of the node in use: what is
 * read of a node for one check is not kept.
 */
export async function fetchAndParseMetadata(
    client: SubstrateClient,
    endpoint: string,
    opened: Promise<unknown> = Promise.resolve(),
    isKept = true,
): Promise<{ parsed: ParsedMetadata; chainInfo: ChainInfo }> {
    const fromDisk = parseCachedMetadata(endpoint);
    const asked = Promise.all([
        client.request(RPC_METHODS.chain_getBlockHash, [0]) as Promise<string>,
        client.request(RPC_METHODS.state_getRuntimeVersion, []) as Promise<{
            specVersion: number;
            transactionVersion: number;
        }>,
    ]);
    // A line that fails says why itself.
    asked.catch(() => {});
    await opened;
    const [genesisHash, runtimeVersion] = await asked;

    const chainInfo: ChainInfo = {
        genesisHash,
        specVersion: runtimeVersion.specVersion,
        transactionVersion: runtimeVersion.transactionVersion,
    };

    const cacheKey = `${endpoint}|${genesisHash}-${runtimeVersion.specVersion}`;
    const cached = await fromDisk;
    if (cached?.key === cacheKey) {
        debug('[chain/metadata]', 'disk cache hit', null);
        return { parsed: cached.parsed, chainInfo };
    }

    const metadataHex = await fetchBestMetadata(client);
    const parsed = parseMetadataHex(metadataHex);

    // A version without a digest signs nothing, so it is not kept: the next reading asks again.
    if (isKept && parsed.unified.version === PREFERRED_METADATA_VERSION) {
        saveCachedMetadata(cacheKey, metadataHex).catch((err) => {
            debug('[chain/metadata]', 'save cached metadata failed', errDetail(err));
        });
    }

    return { parsed, chainInfo };
}

const METADATA_MAGIC_NUMBER = 0x6174656d; // "meta" in LE u32

function encodeU32LE(value: number): Uint8Array {
    const buf = new Uint8Array(4);
    buf[0] = value & 0xff;
    buf[1] = (value >> 8) & 0xff;
    buf[2] = (value >> 16) & 0xff;
    buf[3] = (value >> 24) & 0xff;
    return buf;
}

function decodeScaleVecU32(hex: string): number[] {
    const bytes = fromHex(hex as `0x${string}`);
    const firstByte = bytes[0];
    const mode = firstByte & 0x03;
    let length: number;
    let offset: number;
    if (mode === 0) {
        length = firstByte >> 2;
        offset = 1;
    } else if (mode === 1) {
        length = ((bytes[1] << 8) | firstByte) >> 2;
        offset = 2;
    } else {
        length = (((bytes[3] << 24) | (bytes[2] << 16) | (bytes[1] << 8) | firstByte) >> 2) >>> 0;
        offset = 4;
    }
    const result: number[] = [];
    for (let i = 0; i < length; i++) {
        const idx = offset + i * 4;
        result.push(bytes[idx] | (bytes[idx + 1] << 8) | (bytes[idx + 2] << 16) | (bytes[idx + 3] << 24));
    }
    return result;
}

/**
 * Strip Option<OpaqueMetadata> SCALE envelope by locating the magic number.
 * Returns standard metadata hex starting with 0x6d657461 ("meta").
 */
function normalizeOpaqueMetadata(hex: string): string {
    const magicHex = toHex(encodeU32LE(METADATA_MAGIC_NUMBER)).slice(2);
    const idx = hex.indexOf(magicHex);
    if (idx === -1) throw new Error('Invalid metadata: magic number not found');
    return '0x' + hex.slice(idx);
}

async function fetchBestMetadata(client: SubstrateClient): Promise<string> {
    try {
        const versionsHex = (await client.request(RPC_METHODS.state_call, [
            'Metadata_metadata_versions',
            '0x',
        ])) as string;
        const versions = decodeScaleVecU32(versionsHex);
        const eligible = versions.filter((v) => v <= PREFERRED_METADATA_VERSION);
        if (eligible.length === 0) {
            debug('[chain/metadata]', 'no eligible metadata versions, falling back to V14', null);
            return (await client.request(RPC_METHODS.state_getMetadata, [])) as string;
        }
        const best = Math.max(...eligible);
        const resultHex = (await client.request(RPC_METHODS.state_call, [
            'Metadata_metadata_at_version',
            toHex(encodeU32LE(best)),
        ])) as string;
        debug('[chain/metadata]', `fetched metadata V${best}`, null);
        return normalizeOpaqueMetadata(resultHex);
    } catch (err) {
        debug('[chain/metadata]', 'metadata_versions unavailable, falling back to V14', errDetail(err));
        return (await client.request(RPC_METHODS.state_getMetadata, [])) as string;
    }
}

/**
 * Look up call argument field names from unified metadata.
 */
export function getCallFieldNames(unified: UnifiedMetadata, palletName: string, callName: string): string[] {
    const pallet = unified.pallets.find((p) => p.name === palletName);
    if (!pallet || pallet.calls == null) {
        throw new Error(`Pallet "${palletName}" not found or has no calls`);
    }

    const lookupId =
        typeof pallet.calls === 'object' && pallet.calls !== null
            ? (pallet.calls as { type: number }).type
            : pallet.calls;
    const lookupEntry = unified.lookup[lookupId as number];
    if (!lookupEntry) {
        throw new Error(`Call lookup for pallet "${palletName}" not found`);
    }

    if (lookupEntry.def.tag !== 'variant') {
        throw new Error(`Call lookup for pallet "${palletName}" is not a variant`);
    }

    const variants = lookupEntry.def.value as Array<{ name: string; fields: Array<{ name: string | undefined }> }>;
    const variant = variants.find((v) => v.name === callName);
    if (!variant) {
        throw new Error(`Call "${callName}" not found in pallet "${palletName}"`);
    }

    return variant.fields.filter((f) => f.name != null).map((f) => f.name as string);
}

export interface CallFieldInfo {
    name: string;
    typeId: number;
}

/**
 * Look up call argument field names and type IDs from unified metadata.
 * Used by the arg normalizer to determine how to transform each field.
 */
export function getCallFieldInfo(unified: UnifiedMetadata, palletName: string, callName: string): CallFieldInfo[] {
    const pallet = unified.pallets.find((p) => p.name === palletName);
    if (!pallet || pallet.calls == null) return [];

    const lookupId =
        typeof pallet.calls === 'object' && pallet.calls !== null
            ? (pallet.calls as { type: number }).type
            : pallet.calls;
    const lookupEntry = unified.lookup[lookupId as number];
    if (!lookupEntry || lookupEntry.def.tag !== 'variant') return [];

    const variants = lookupEntry.def.value as Array<{
        name: string;
        fields: Array<{ name: string | undefined; type: number }>;
    }>;
    const variant = variants.find((v) => v.name === callName);
    if (!variant) return [];

    return variant.fields.filter((f) => f.name != null).map((f) => ({ name: f.name as string, typeId: f.type }));
}

async function saveCachedMetadata(key: string, metadataHex: string): Promise<void> {
    await setLocalStorageValue<CachedChainMetadata>(STORAGE_KEYS.chainMetadataCache, {
        key,
        metadataHex,
        savedAt: Date.now(),
    });
}

/** The copy that this node gave, unless it is too old or no longer reads. */
async function parseCachedMetadata(endpoint: string): Promise<{ key: string; parsed: ParsedMetadata } | null> {
    const cached = await loadCachedMetadata();
    if (!cached?.key.startsWith(`${endpoint}|`)) return null;
    if (Date.now() - cached.savedAt >= CHAIN_METADATA_DISK_TTL_MS) return null;
    try {
        return { key: cached.key, parsed: parseMetadataHex(cached.metadataHex) };
    } catch (err) {
        debug('[chain/metadata]', 'disk cache corrupted, falling back to network', errDetail(err));
        return null;
    }
}

export async function loadCachedMetadata(): Promise<CachedChainMetadata | null> {
    try {
        const cached = await getLocalStorageValue<CachedChainMetadata>(STORAGE_KEYS.chainMetadataCache);
        if (cached?.key && cached.metadataHex) {
            return cached;
        }
    } catch (err) {
        debug('[chain/metadata]', 'load cached metadata failed', errDetail(err));
    }
    return null;
}
