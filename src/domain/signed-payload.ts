/** What a signature covers, laid out by the metadata of the runtime that will read it. */
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { u8aConcat, u8aEq } from '@polkadot/util';
import { CONTRADICTORY_NODE_ERROR } from '../shared/tx-messages';

/** The fields of a payload that choose whether its signature names the metadata. */
interface DigestFields {
    /** 1 to name the metadata by its digest, 0 or absent to name none. */
    mode?: number;
    metadataHash?: string | null;
}

/** Refuses bytes that do not end with the digest their payload names, where it stands for all that comes before. */
export function assertEndsWithDigest(bytes: Uint8Array, { mode, metadataHash }: DigestFields): void {
    if (mode !== 1) return;
    if (!metadataHash) throw new Error('Metadata hash is required.');
    const digest = u8aConcat([mode], metadataHash);
    if (!u8aEq(bytes.slice(-digest.length), digest)) throw new Error(CONTRADICTORY_NODE_ERROR);
}

/** The bytes to sign for a payload, and those of its call, which come first. */
export function bytesToSign(
    metadataHex: string,
    payload: DigestFields & { method: string },
): { callData: Uint8Array; bytes: Uint8Array } {
    const { callData, extra, additionalSigned } = getPjsTxHelper(metadataHex)(payload as never);
    const bytes = u8aConcat(callData, extra, additionalSigned);
    assertEndsWithDigest(bytes, payload);
    return { callData, bytes };
}
