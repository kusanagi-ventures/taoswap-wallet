/**
 * Tx signing pipeline: build extrinsic.
 *
 * Uses PAPI (getPjsTxHelper from @polkadot-api/tx-utils) to assemble signed
 * extrinsics from payload params + signature. Falls through to ChainHandle
 * for metadata when metadataRpc is not provided inline.
 */
import type { SignPayloadRequest } from '../../shared/types';
import { debug, errDetail } from '../../shared/logger';
import { parseMultiSignature } from '../../shared/codec';
import { getChainHandle } from '../chain';
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { toHex } from '@polkadot-api/utils';
import { getSs58AddressInfo } from '@polkadot-api/substrate-bindings';

export interface BuildSignedExtrinsicParams {
    method: string;
    version: number;
    address: string;
    signature: string;
    blockHash: string;
    era: string;
    genesisHash: string;
    nonce: string | number;
    specVersion: string | number;
    tip: string | number;
    transactionVersion: string | number;
    assetId?: string | null;
    mode?: number;
    metadataHash?: string | null;
    metadataRpc?: string;
}

export async function buildSignedExtrinsic(params: BuildSignedExtrinsicParams, rpcEndpoint: string): Promise<string> {
    let metadataRpc = params.metadataRpc;

    if (!metadataRpc) {
        try {
            const chain = await getChainHandle(rpcEndpoint);
            metadataRpc = chain.getMetadataHex();
        } catch (err) {
            debug('[build-extrinsic]', 'getChainHandle failed while resolving metadataRpc', errDetail(err));
            throw err;
        }
    }

    try {
        const helper = getPjsTxHelper(metadataRpc);

        const payloadLike = {
            address: params.address,
            blockHash: params.blockHash,
            era: params.era,
            genesisHash: params.genesisHash,
            method: params.method,
            nonce: params.nonce,
            specVersion: params.specVersion,
            tip: params.tip,
            transactionVersion: params.transactionVersion,
            version: params.version,
            signedExtensions: [] as string[],
            assetId: params.assetId,
            mode: params.mode,
            metadataHash: params.metadataHash,
            withSignedTransaction: true,
        };

        const txData = helper(payloadLike as any);
        const sig = parseMultiSignature(params.signature);
        const addrInfo = getSs58AddressInfo(params.address as any);
        if (!addrInfo.isValid) throw new Error(`Invalid signer address: ${params.address}`);
        const pubKey = addrInfo.publicKey;

        const signedTxBytes = await txData.createTx(pubKey, sig.signingType, () => sig.bytes);
        return toHex(signedTxBytes);
    } catch (err) {
        debug('[build-extrinsic]', 'assembleSignedExtrinsic via getPjsTxHelper failed', errDetail(err));
        throw err;
    }
}

export function buildSignedExtrinsicParamsFromRequest(
    request: SignPayloadRequest,
    signature: string,
    mode?: number,
    metadataHash?: string | null,
): BuildSignedExtrinsicParams {
    return {
        method: request.method,
        version: request.version,
        address: request.address,
        signature,
        blockHash: request.blockHash,
        era: request.era,
        genesisHash: request.genesisHash,
        nonce: request.nonce,
        specVersion: request.specVersion,
        tip: request.tip,
        transactionVersion: request.transactionVersion,
        assetId: request.assetId,
        mode: mode ?? 0,
        metadataHash: metadataHash ?? null,
        metadataRpc: request.metadataRpc,
    };
}
