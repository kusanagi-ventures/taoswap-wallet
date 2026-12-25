/**
 * Build SignerPayloadJSON from raw call data.
 *
 * Follows the Talisman getSignerPayloadJSON pattern: uses finalized head
 * for block hash, mortal era, and nonce from RPC.
 */
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { toHex } from '@polkadot-api/utils';
import { sameCall } from './call-meaning';
import type { ParsedMetadata } from './metadata';
import { computeMetadataHash } from './metadata-hash';
import type { SignerPayloadJSON, SignerPayloadOpts, SignerPayloadResult } from './types';
import { RPC_METHODS, DEFAULT_ERA_PERIOD, MAX_ERA_PERIOD, ERA_QUANTIZE_SHIFT } from './consts';
import { BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST } from '../../shared/constants';

/**
 * Compute mortal era hex for a given period and current block number.
 */
function computeMortalEra(period: number, currentBlock: number): string {
    const calPeriod = Math.min(Math.max(2, Math.pow(2, Math.ceil(Math.log2(period)))), MAX_ERA_PERIOD);
    const phase = currentBlock % calPeriod;
    const quantizeFactor = Math.max(calPeriod >> ERA_QUANTIZE_SHIFT, 1);
    const quantizedPhase = (phase / quantizeFactor) * quantizeFactor;
    const trailingZeros = Math.ceil(Math.log2(calPeriod)) - 1;
    const encoded = Math.min(15, Math.max(1, trailingZeros)) + ((quantizedPhase / quantizeFactor) << 4);
    const first = encoded & 0xff;
    const second = (encoded >> 8) & 0xff;
    return '0x' + first.toString(16).padStart(2, '0') + second.toString(16).padStart(2, '0');
}

export async function buildSignerPayload(
    client: SubstrateClient,
    parsed: ParsedMetadata,
    endpoint: string,
    genesisHash: string,
    specVersion: number,
    transactionVersion: number,
    callData: Uint8Array,
    address: string,
    opts?: SignerPayloadOpts,
): Promise<SignerPayloadResult> {
    sameCall(parsed, callData);
    const [nonce, blockHash] = await Promise.all([
        opts?.nonce != null
            ? opts.nonce
            : (client.request(RPC_METHODS.system_accountNextIndex, [address]) as Promise<number>),
        client.request(RPC_METHODS.chain_getFinalizedHead, []) as Promise<string>,
    ]);

    const header = (await client.request(RPC_METHODS.chain_getHeader, [blockHash])) as { number: string } | null;
    const blockNumber = header?.number ? parseInt(header.number, 16) : 0;

    const eraPeriod = opts?.era ?? DEFAULT_ERA_PERIOD;
    const era = computeMortalEra(eraPeriod, blockNumber);
    const tip = opts?.tip ?? 0n;
    const methodHex = toHex(callData);

    const metadataHash = computeMetadataHash(parsed.rawHex);

    const signedExtensions = Array.from(BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST);

    const payload: SignerPayloadJSON = {
        address,
        blockHash,
        blockNumber: '0x' + blockNumber.toString(16),
        era,
        genesisHash,
        method: methodHex,
        nonce: '0x' + nonce.toString(16).padStart(8, '0'),
        specVersion: '0x' + specVersion.toString(16).padStart(8, '0'),
        tip: '0x' + tip.toString(16).padStart(16, '0'),
        transactionVersion: '0x' + transactionVersion.toString(16).padStart(8, '0'),
        signedExtensions,
        version: 4,
        mode: 1,
        metadataHash,
        withSignedTransaction: true,
    };

    return { payload };
}
