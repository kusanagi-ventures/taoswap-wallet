/**
 * Fee and weight estimation via the payment_queryInfo JSON-RPC method.
 *
 * Builds a fake-signed extrinsic (with zero signature bytes) and calls
 * payment_queryInfo to get the partial fee and dispatch weight.
 */
import type { SubstrateClient } from '@polkadot-api/substrate-client';
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { fromHex, toHex } from '@polkadot-api/utils';
import { decodeAddress } from '@polkadot/util-crypto';
import { CRYPTO_PROFILES, loadCryptoSdk } from '../../platform/subtensor-crypto';
import { authorityStorage } from './authorization';
import { RPC_METHODS } from './consts';
import { feeTwin } from './fee-twin';
import type { ParsedMetadata } from './metadata';
import { PALLETS } from './pallets';
import type { PaymentInfo, SignerPayloadJSON } from './types';

interface QueryInfoResponse {
    weight?: {
        ref_time?: number | string;
        proof_size?: number | string;
        refTime?: number | string;
        proofSize?: number | string;
    };
    class: string;
    partialFee: string;
}

/** Canonical unsigned fee shape; never derives a key or creates an authorization proof. */
export async function buildFeeEstimateExtrinsic(
    parsed: ParsedMetadata,
    payload: SignerPayloadJSON,
    generation = 0n,
): Promise<Uint8Array> {
    let extrinsicHex: string;
    if (payload.authorizationProfile) {
        if (payload.assetId != null) throw new Error('Asset fee estimation is unsupported for this account.');
        const sdk = await loadCryptoSdk();
        const runtime = new sdk.Runtime(
            parsed.raw,
            Number(BigInt(payload.specVersion)),
            Number(BigInt(payload.transactionVersion)),
        );
        try {
            const code = CRYPTO_PROFILES[payload.authorizationProfile].code;
            const account = decodeAddress(payload.address);
            const proof = sdk.dummyAuthorization(code, account, generation);
            extrinsicHex = toHex(
                runtime.signedExtrinsic(
                    fromHex(payload.method),
                    account,
                    proof,
                    code,
                    fromHex(payload.era),
                    BigInt(payload.nonce),
                    BigInt(payload.tip).toString(),
                    fromHex(payload.genesisHash),
                    fromHex(payload.blockHash),
                    payload.mode === 1 && payload.metadataHash ? fromHex(payload.metadataHash) : new Uint8Array(),
                ),
            );
        } finally {
            runtime.free();
        }
    } else {
        const helper = getPjsTxHelper(parsed.rawHex);
        const txData = helper(payload as any);
        const fakeSignature = new Uint8Array(64);
        extrinsicHex = toHex(await txData.createTx(new Uint8Array(32), 'Sr25519', () => fakeSignature));
    }

    return fromHex(extrinsicHex);
}

/**
 * The runtime adds a registration to the first transaction of a rotating account, its generation 0, and weighs all the
 * later ones alike: 1 stands for those, since a twin tells nothing of the account it prices.
 */
async function quotedGeneration(
    client: SubstrateClient,
    parsed: ParsedMetadata,
    { authorizationProfile, generationOffset = 0, address, blockHash }: SignerPayloadJSON,
): Promise<bigint> {
    if (!authorizationProfile || CRYPTO_PROFILES[authorizationProfile].mode === 'fixed') return 0n;
    if (generationOffset > 0) return 1n;
    const { keys, value } = parsed.builder.buildStorage(PALLETS.HashedAccounts, authorityStorage(authorizationProfile));
    const record = (await client.request(RPC_METHODS.state_getStorage, [keys.enc(address), blockHash])) as
        string | null;
    return record && (value.dec(fromHex(record)) as { generation: bigint }).generation > 0n ? 1n : 0n;
}

/** What the node says of `priced`, the payload itself or its twin, signed as `payload` will be. */
async function queryPaymentInfo(
    client: SubstrateClient,
    parsed: ParsedMetadata,
    payload: SignerPayloadJSON,
    priced = payload,
): Promise<QueryInfoResponse> {
    const generation = await quotedGeneration(client, parsed, payload);
    const extrinsic = await buildFeeEstimateExtrinsic(parsed, priced, generation);
    return (await client.request('payment_queryInfo', [toHex(extrinsic)])) as QueryInfoResponse;
}

/**
 * Query payment info (partial fee + dispatch weight) for a transaction
 * described by its SignerPayloadJSON.
 *
 * The node returns weight as {ref_time, proof_size} (snake_case JSON numbers);
 * camelCase spellings are accepted as well since the field naming comes from
 * the node's serializer, an external boundary.
 */
export async function getPaymentInfo(
    client: SubstrateClient,
    parsed: ParsedMetadata,
    payload: SignerPayloadJSON,
): Promise<PaymentInfo> {
    const result = await queryPaymentInfo(client, parsed, payload);

    const refTimeRaw = result.weight?.ref_time ?? result.weight?.refTime;
    const proofSizeRaw = result.weight?.proof_size ?? result.weight?.proofSize;
    if (refTimeRaw === undefined || proofSizeRaw === undefined) {
        throw new Error('payment_queryInfo response is missing weight');
    }

    return {
        partialFee: BigInt(result.partialFee),
        weight: { refTime: BigInt(refTimeRaw), proofSize: BigInt(proofSizeRaw) },
    };
}

/**
 * Estimate the fee for a transaction described by its SignerPayloadJSON. The node prices an order on its twin
 * (`feeTwin`), whether a site or the wallet asks: a request does not say if MEV Shield will carry it.
 */
export async function getFeeEstimate(
    client: SubstrateClient,
    parsed: ParsedMetadata,
    payload: SignerPayloadJSON,
): Promise<bigint> {
    const result = await queryPaymentInfo(client, parsed, payload, feeTwin(parsed, payload));
    return BigInt(result.partialFee);
}
