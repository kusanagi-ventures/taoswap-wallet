/**
 * Background controller: generate Vault-compatible metadata and chain spec QR payloads.
 *
 * Connects to the active RPC endpoint, fetches chain metadata and properties,
 * then builds unsigned `load_metadata` and `add_specs` payloads that the user
 * can scan with Polkadot Vault to add/update the network.
 */
import { u8aToHex } from '@polkadot/util';
import type { ControllerContext } from './context';
import type { GenerateVaultMetadataResult } from '../../shared/messages';
import { wsRpcCall } from '../rpc';
import { RPC_TIMEOUT_MS } from '../../shared/constants';
import { parseMetadataHex } from '../chain/metadata';
import { decodeScaleCompact } from '../chain-utils';
import {
    createLoadMetadataPayload,
    createAddSpecsPayload,
    ENCRYPTION_SR25519,
    type VaultNetworkSpecs,
} from '../qr-signer/uos';
import { debug, errDetail } from '../../shared/logger';

const METADATA_FETCH_TIMEOUT_MS = RPC_TIMEOUT_MS * 2;

interface ChainProperties {
    ss58Format?: number;
    tokenDecimals?: number[] | number;
    tokenSymbol?: string[] | string;
}

interface RuntimeVersionResult {
    specName: string;
    specVersion: number;
    [key: string]: unknown;
}

function extractSpecVersion(metadataHex: string): number {
    const raw = metadataHex.startsWith('0x') ? metadataHex.slice(2) : metadataHex;
    const magicLen = 8 + 2;
    if (raw.length < magicLen + 8) return 0;
    const afterMagic = raw.slice(magicLen);
    const bytes = new Uint8Array(afterMagic.length / 2);
    for (let i = 0; i < bytes.length && i < 32; i++) {
        bytes[i] = parseInt(afterMagic.substring(i * 2, i * 2 + 2), 16);
    }
    try {
        const [version] = decodeScaleCompact(bytes, 0);
        return Number(version);
    } catch (err) {
        debug('[vault-metadata]', 'decode vault version failed', errDetail(err));
        return 0;
    }
}

/**
 * Generates metadata payload for Polkadot Vault (offline QR signer).
 *
 * Uses wsRpcCall directly because it needs raw hex responses (metadata, properties,
 * runtime version) that are passed as-is into the QR payload.
 */
export async function generateVaultMetadata(ctx: ControllerContext): Promise<GenerateVaultMetadataResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const { rpcEndpoint, genesisHash: storedGenesisHash, name: networkName } = state.settings.network;

    const [metadataHex, fetchedGenesisHash, properties, runtimeVersion] = await Promise.all([
        wsRpcCall(rpcEndpoint, 'state_getMetadata', [], METADATA_FETCH_TIMEOUT_MS) as Promise<string>,
        wsRpcCall(rpcEndpoint, 'chain_getBlockHash', [0], METADATA_FETCH_TIMEOUT_MS) as Promise<string>,
        wsRpcCall(rpcEndpoint, 'system_properties', [], METADATA_FETCH_TIMEOUT_MS) as Promise<ChainProperties>,
        wsRpcCall(
            rpcEndpoint,
            'state_getRuntimeVersion',
            [],
            METADATA_FETCH_TIMEOUT_MS,
        ) as Promise<RuntimeVersionResult>,
    ]);

    // Refused before Vault keeps it: a device reads every later transaction with what it scanned.
    parseMetadataHex(metadataHex);

    const genesisHash = fetchedGenesisHash || storedGenesisHash;

    const ss58 = typeof properties.ss58Format === 'number' ? properties.ss58Format : 42;
    const decimals = Array.isArray(properties.tokenDecimals)
        ? (properties.tokenDecimals[0] ?? 9)
        : typeof properties.tokenDecimals === 'number'
          ? properties.tokenDecimals
          : 9;
    const unit = Array.isArray(properties.tokenSymbol)
        ? (properties.tokenSymbol[0] ?? 'TAO')
        : typeof properties.tokenSymbol === 'string'
          ? properties.tokenSymbol
          : 'TAO';

    const specName = runtimeVersion.specName || networkName || 'node-subtensor';
    const specNameNormalized = specName.toLowerCase().replace(/\s+/g, '-');
    const displayTitle = networkName || specName;

    const specs: VaultNetworkSpecs = {
        base58prefix: ss58,
        color: '#000000',
        decimals,
        encryption: ENCRYPTION_SR25519,
        genesisHash,
        logo: specNameNormalized,
        name: specName,
        pathId: `//${specNameNormalized}`,
        secondaryColor: '#000000',
        title: displayTitle,
        unit,
    };

    const metadataPayload = createLoadMetadataPayload(metadataHex, genesisHash);
    const specsPayload = createAddSpecsPayload(specs);

    const metadataVersion = extractSpecVersion(metadataHex);

    return {
        specsPayloadHex: u8aToHex(specsPayload),
        metadataPayloadHex: u8aToHex(metadataPayload),
        metadataVersion,
        chainName: displayTitle,
    };
}
