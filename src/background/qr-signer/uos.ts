import { isCryptoProfile } from '../../domain/subtensor-crypto/types';
/**
 * UOS (Universal Offline Signing) protocol encoding/decoding.
 * Based on @polkadot/react-qr (v3.16.7) with adaptations for multi-crypto support.
 *
 * Vault management payload formats (add_specs, load_metadata) verified against
 * https://github.com/novasamatech/parity-signer/blob/master/rust/definitions/src/qr_transfers.rs
 */
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import type { AccountType } from '../../shared/types';
import { CRYPTO_TYPE } from '../../shared/types';
import { BITTENSOR_SS58_PREFIX } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { encodeScaleCompact } from '../chain-utils';

export const FRAME_SIZE = 1024;
// Command bytes per Vault's scanner routing (parity-signer rust/transaction_parsing/src/lib.rs):
// 0x00 and 0x02 are transactions, 0x03 is a signable message, 0x06 is a
// transaction with an embedded metadata proof (Vault >= v7).
export const CMD_SIGN_TX = 0x00;
export const CMD_SIGN_TX_HASH = 0x01;
export const CMD_SIGN_MSG = 0x03;
export const CMD_SIGN_TX_WITH_PROOF = 0x06;
export const CMD_LOAD_METADATA = 0x80;
export const CMD_ADD_SPECS = 0xc1;
export const SUBSTRATE_ID = new Uint8Array([0x53]);
export const CRYPTO_SR25519 = new Uint8Array([0x01]);
export const CRYPTO_ED25519 = new Uint8Array([0x00]);
export const CRYPTO_ECDSA = new Uint8Array([0x02]);
export const CRYPTO_UNSIGNED = new Uint8Array([0xff]);

export const ENCRYPTION_ED25519 = 0 as const;
export const ENCRYPTION_SR25519 = 1 as const;
export const ENCRYPTION_ECDSA = 2 as const;
export type VaultEncryption = typeof ENCRYPTION_ED25519 | typeof ENCRYPTION_SR25519 | typeof ENCRYPTION_ECDSA;

/**
 * Network specs matching Vault's `NetworkSpecs` Rust struct.
 * Field order matters for SCALE encoding.
 */
export interface VaultNetworkSpecs {
    base58prefix: number;
    color: string;
    decimals: number;
    encryption: VaultEncryption;
    genesisHash: string;
    logo: string;
    name: string;
    pathId: string;
    secondaryColor: string;
    title: string;
    unit: string;
}

/** Maps AccountType to the UOS crypto byte. */
export function cryptoByteFromType(cryptoType: AccountType): Uint8Array {
    if (isCryptoProfile(cryptoType)) throw new Error('Unsupported QR signer crypto type.');
    switch (cryptoType) {
        case CRYPTO_TYPE.ed25519:
            return CRYPTO_ED25519;
        case CRYPTO_TYPE.sr25519:
            return CRYPTO_SR25519;
        default:
            return CRYPTO_SR25519;
    }
}

/**
 * Builds a UOS sign payload for transmission via QR code.
 * When `proof` is provided (Vault v7, CMD_SIGN_TX_WITH_PROOF), it is inserted
 * between the address and the extrinsic payload so Vault can decode the
 * transaction using the embedded Merkle proof instead of pre-loaded metadata.
 */
export function createSignPayload(
    address: string,
    cmd: number,
    payload: Uint8Array,
    genesisHash: string,
    cryptoByte: Uint8Array,
    proof?: Uint8Array,
): Uint8Array {
    const addressBytes = decodeAddress(address);
    const genesisBytes = genesisHash.startsWith('0x') ? hexToBytes(genesisHash.slice(2)) : new Uint8Array(32);

    return proof
        ? u8aConcat(SUBSTRATE_ID, cryptoByte, new Uint8Array([cmd]), addressBytes, proof, payload, genesisBytes)
        : u8aConcat(SUBSTRATE_ID, cryptoByte, new Uint8Array([cmd]), addressBytes, payload, genesisBytes);
}

/**
 * Splits a payload into multipart frames for animated QR display.
 * Returns an array of Uint8Array frames, each prefixed with frame header.
 *
 * Multiframe header follows the Vault LegacyFrame format:
 *   [0x00 tag] [total: u16 BE] [index: u16 BE] [data]
 * The 0x00 tag distinguishes legacy multiframe from RaptorQ (first bit = 1).
 * See: parity-signer/rust/qr_reader_phone/src/parser.rs
 */
export function createFrames(payload: Uint8Array): Uint8Array[] {
    const frameCount = Math.ceil(payload.length / FRAME_SIZE);
    if (frameCount <= 1) {
        return [payload];
    }

    const frames: Uint8Array[] = [];
    for (let i = 0; i < frameCount; i++) {
        const start = i * FRAME_SIZE;
        const end = Math.min(start + FRAME_SIZE, payload.length);
        const chunk = payload.slice(start, end);
        const header = new Uint8Array([0x00, (frameCount >> 8) & 0xff, frameCount & 0xff, (i >> 8) & 0xff, i & 0xff]);
        frames.push(u8aConcat(header, chunk));
    }
    return frames;
}

/** SCALE-encode a UTF-8 string: compact(byte_length) || utf8_bytes. */
export function scaleEncodeString(s: string): Uint8Array {
    const bytes = new TextEncoder().encode(s);
    return u8aConcat(encodeScaleCompact(bytes.length), bytes);
}

/** SCALE-encode a u16 as 2 bytes little-endian. */
function scaleU16(v: number): Uint8Array {
    return new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
}

/**
 * SCALE-encode a VaultNetworkSpecs struct in the exact field order
 * expected by Vault's Rust `NetworkSpecs` definition.
 */
export function scaleEncodeNetworkSpecs(specs: VaultNetworkSpecs): Uint8Array {
    return u8aConcat(
        scaleU16(specs.base58prefix),
        scaleEncodeString(specs.color),
        new Uint8Array([specs.decimals]),
        new Uint8Array([specs.encryption]),
        hexToBytes(specs.genesisHash.startsWith('0x') ? specs.genesisHash.slice(2) : specs.genesisHash),
        scaleEncodeString(specs.logo),
        scaleEncodeString(specs.name),
        scaleEncodeString(specs.pathId),
        scaleEncodeString(specs.secondaryColor),
        scaleEncodeString(specs.title),
        scaleEncodeString(specs.unit),
    );
}

/**
 * Builds an unsigned `load_metadata` QR payload for Vault.
 * Format: 53 ff 80 || compact(meta_len) || metadata_bytes || genesis_hash(32)
 */
export function createLoadMetadataPayload(metadataHex: string, genesisHashHex: string): Uint8Array {
    const metadataBytes = hexToBytes(metadataHex.startsWith('0x') ? metadataHex.slice(2) : metadataHex);
    const genesisBytes = hexToBytes(genesisHashHex.startsWith('0x') ? genesisHashHex.slice(2) : genesisHashHex);
    if (genesisBytes.length !== 32)
        throw new Error(`createLoadMetadataPayload: genesis hash must be 32 bytes, got ${genesisBytes.length}`);

    return u8aConcat(
        SUBSTRATE_ID,
        CRYPTO_UNSIGNED,
        new Uint8Array([CMD_LOAD_METADATA]),
        encodeScaleCompact(metadataBytes.length),
        metadataBytes,
        genesisBytes,
    );
}

/**
 * Builds an unsigned `add_specs` QR payload for Vault.
 * Format: 53 ff c1 || compact(specs_len) || SCALE(NetworkSpecs)
 */
export function createAddSpecsPayload(specs: VaultNetworkSpecs): Uint8Array {
    const specsBytes = scaleEncodeNetworkSpecs(specs);
    return u8aConcat(
        SUBSTRATE_ID,
        CRYPTO_UNSIGNED,
        new Uint8Array([CMD_ADD_SPECS]),
        encodeScaleCompact(specsBytes.length),
        specsBytes,
    );
}

export interface ParsedAddressQr {
    publicKeyHex: string;
    address: string;
    genesisHash: string;
    cryptoType: AccountType;
}

/**
 * Parses a Polkadot Vault address export QR code.
 * Accepts the raw string from the QR scanner and handles both formats:
 *   - Text URI:  substrate:{ss58address}:0x{genesisHash}
 *   - Binary:    0x53 || crypto_byte || pubkey(32) || genesis(32)
 */
export function parseAddressQr(data: string): ParsedAddressQr | null {
    return parseSubstrateUri(data) ?? parseAddressPayload(stringToBytes(data));
}

const SUBSTRATE_URI_RE = /^substrate:([^:]+):(.+)$/;

/** Parses the `substrate:ADDRESS:GENESIS` text URI format used by modern Polkadot Vault. */
function parseSubstrateUri(data: string): ParsedAddressQr | null {
    const match = data.match(SUBSTRATE_URI_RE);
    if (!match) return null;

    const [, rawAddress, rawGenesis] = match;
    const genesisHash = rawGenesis.startsWith('0x') ? rawGenesis : `0x${rawGenesis}`;

    try {
        const publicKey = decodeAddress(rawAddress);
        const publicKeyHex = u8aToHex(publicKey);
        const address = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);
        return { publicKeyHex, address, genesisHash, cryptoType: CRYPTO_TYPE.sr25519 };
    } catch (err) {
        debug('[qr-signer]', 'UOS payload parse failed (substrate URI)', errDetail(err));
        return null;
    }
}

/** Converts a QR scanner string to bytes (Latin-1, not UTF-8). */
function stringToBytes(data: string): Uint8Array {
    return Uint8Array.from(data, (c) => c.charCodeAt(0));
}

/**
 * Parses the legacy binary UOS address export payload.
 * Format: 0x53 || crypto_byte || pubkey(32) || genesis(32)
 */
export function parseAddressPayload(data: Uint8Array): ParsedAddressQr | null {
    if (data.length < 36) return null;

    if (data[0] !== SUBSTRATE_ID[0]) return null;

    const cryptoByte = data[1];
    let cryptoType: AccountType;
    if (cryptoByte === CRYPTO_SR25519[0]) cryptoType = CRYPTO_TYPE.sr25519;
    else if (cryptoByte === CRYPTO_ED25519[0]) cryptoType = CRYPTO_TYPE.ed25519;
    else return null;

    const publicKey = data.slice(2, 34);
    const genesisHashBytes = data.slice(34, 66);
    const publicKeyHex = '0x' + bytesToHex(publicKey);
    const genesisHash = '0x' + bytesToHex(genesisHashBytes);

    const address = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);

    return { publicKeyHex, address, genesisHash, cryptoType };
}

function hexToBytes(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}
