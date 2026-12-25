/** What a signature covers, laid out by the metadata of the runtime that will read it. */
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { u8aConcat, u8aEq } from '@polkadot/util';
import { CONTRADICTORY_NODE_ERROR } from '../shared/tx-messages';
import { computeMetadataHash } from './metadata-hash';

/** The fields of a payload that choose whether its signature names the metadata. */
interface DigestFields {
    /** 1 to name the metadata by its digest, 0 or absent to name none. */
    mode?: number;
    metadataHash?: string | null;
}

/** Refuses bytes that do not end with the digest of the metadata that laid them out, once their payload names one. */
export function assertEndsWithDigest(
    bytes: Uint8Array,
    metadataHex: string,
    { mode, metadataHash }: DigestFields,
): void {
    if (mode !== 1) return;
    if (!metadataHash) throw new Error('Metadata hash is required.');
    const digest = computeMetadataHash(metadataHex);
    const last = u8aConcat([mode], digest);
    if (metadataHash !== digest || !u8aEq(bytes.slice(-last.length), last)) throw new Error(CONTRADICTORY_NODE_ERROR);
}

/** The bytes to sign for a payload, and those of its call, which come first. */
export function bytesToSign(
    metadataHex: string,
    payload: DigestFields & { method: string },
): { callData: Uint8Array; bytes: Uint8Array } {
    const { callData, extra, additionalSigned } = getPjsTxHelper(metadataHex)(payload as never);
    const bytes = u8aConcat(callData, extra, additionalSigned);
    assertEndsWithDigest(bytes, metadataHex, payload);
    return { callData, bytes };
}
