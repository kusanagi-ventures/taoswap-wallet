/**
 * Assemble a signed extrinsic from SignerPayloadJSON + signature.
 *
 * Uses getPjsTxHelper from @polkadot-api/tx-utils to convert the PJS-format
 * payload into PAPI raw tx inputs, then calls createTx with a custom signer.
 */
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex } from '@polkadot-api/utils';
import { getSs58AddressInfo } from '@polkadot-api/substrate-bindings';
import type { SS58String } from '@polkadot-api/substrate-bindings';
import type { ParsedMetadata } from './metadata';
import type { SignerPayloadJSON, AssembledExtrinsic } from './types';
import type { MultiSignatureType } from '../../shared/codec';

/**
 * Assemble a signed V4 extrinsic from a SignerPayloadJSON and a signature.
 *
 * @param signature - The raw signature bytes (64 bytes for Sr25519/Ed25519).
 * @param signerPublicKey - The 32-byte public key of the signer.
 * @param signingType - MultiSignature crypto type; must match the key that
 *                      produced the signature, or on-chain verification fails.
 */
export async function assembleSignedExtrinsic(
    parsed: ParsedMetadata,
    payload: SignerPayloadJSON,
    signature: Uint8Array,
    signerPublicKey?: Uint8Array,
    signingType: MultiSignatureType = 'Sr25519',
): Promise<AssembledExtrinsic> {
    const helper = getPjsTxHelper(parsed.rawHex);
    const txData = helper(payload as any);

    let pubKey = signerPublicKey;
    if (!pubKey) {
        const info = getSs58AddressInfo(payload.address as SS58String);
        if (!info.isValid) throw new Error(`Invalid signer address: ${payload.address}`);
        pubKey = info.publicKey;
    }

    const signedTxBytes = await txData.createTx(pubKey, signingType, () => signature);

    const hash = blake2b(signedTxBytes, { dkLen: 32 });
    const txHash = toHex(hash);
    const signedTxHex = toHex(signedTxBytes);

    return { signedTxBytes, signedTxHex, txHash };
}
