import { CRYPTO_PROFILES, type CryptoProfile } from '../../../domain/subtensor-crypto/types';
/**
 * Unit tests for UOS protocol encoding/decoding.
 */
import { describe, expect, it } from 'vitest';
import {
    FRAME_SIZE,
    CMD_SIGN_TX,
    CMD_SIGN_TX_HASH,
    CMD_SIGN_MSG,
    CMD_SIGN_TX_WITH_PROOF,
    SUBSTRATE_ID,
    CRYPTO_SR25519,
    CRYPTO_ED25519,
    ENCRYPTION_SR25519,
    cryptoByteFromType,
    createSignPayload,
    parseAddressQr,
    createFrames,
    parseAddressPayload,
    scaleEncodeString,
    scaleEncodeNetworkSpecs,
    createLoadMetadataPayload,
    createAddSpecsPayload,
    type VaultNetworkSpecs,
} from '../uos';

describe('cryptoByteFromType', () => {
    it.each(Object.keys(CRYPTO_PROFILES) as CryptoProfile[])('rejects software-only profile %s', (profile) => {
        expect(() => cryptoByteFromType(profile)).toThrow('Unsupported QR signer');
    });
    it('sr25519 → CRYPTO_SR25519', () => {
        expect(cryptoByteFromType('sr25519')).toEqual(CRYPTO_SR25519);
    });

    it('ed25519 → CRYPTO_ED25519', () => {
        expect(cryptoByteFromType('ed25519')).toEqual(CRYPTO_ED25519);
    });

    it('unknown type defaults to sr25519', () => {
        expect(cryptoByteFromType('ecdsa' as any)).toEqual(CRYPTO_SR25519);
    });
});

describe('createSignPayload', () => {
    const address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const genesisHash = '0x' + '2f'.repeat(32);
    const payloadBytes = new Uint8Array([0xca, 0xfe]);

    it('starts with SUBSTRATE_ID byte', () => {
        const result = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_SR25519);
        expect(result[0]).toBe(SUBSTRATE_ID[0]);
    });

    it('second byte is the crypto type', () => {
        const sr = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_SR25519);
        expect(sr[1]).toBe(CRYPTO_SR25519[0]);

        const ed = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_ED25519);
        expect(ed[1]).toBe(CRYPTO_ED25519[0]);
    });

    it('third byte is the command', () => {
        const tx = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_SR25519);
        expect(tx[2]).toBe(CMD_SIGN_TX);

        const msg = createSignPayload(address, CMD_SIGN_MSG, payloadBytes, genesisHash, CRYPTO_SR25519);
        expect(msg[2]).toBe(CMD_SIGN_MSG);

        const hash = createSignPayload(address, CMD_SIGN_TX_HASH, payloadBytes, genesisHash, CRYPTO_SR25519);
        expect(hash[2]).toBe(CMD_SIGN_TX_HASH);
    });

    it('encodes address as 32-byte raw public key (not UTF-8 text)', () => {
        const result = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_SR25519);
        // 3 bytes header + 32 bytes pubkey + 2 bytes payload + 32 bytes genesis = 69
        expect(result.length).toBe(3 + 32 + payloadBytes.length + 32);
        const pubkey = result.slice(3, 3 + 32);
        // decodeAddress returns raw public key bytes; verify they match
        const { decodeAddress: decAddr } = require('@polkadot/util-crypto');
        expect(pubkey).toEqual(new Uint8Array(decAddr(address)));
    });

    it('ends with 32-byte genesis hash', () => {
        const result = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_SR25519);
        const last32 = result.slice(result.length - 32);
        expect(last32).toEqual(new Uint8Array(32).fill(0x2f));
    });

    it('uses zero genesis hash for non-0x prefix', () => {
        const result = createSignPayload(address, CMD_SIGN_TX, payloadBytes, 'not-hex', CRYPTO_SR25519);
        const last32 = result.slice(result.length - 32);
        expect(last32).toEqual(new Uint8Array(32));
    });

    it('without proof, format is [53][crypto][cmd][address][payload][genesis]', () => {
        const result = createSignPayload(address, CMD_SIGN_TX, payloadBytes, genesisHash, CRYPTO_SR25519);
        expect(result.length).toBe(3 + 32 + payloadBytes.length + 32);
    });

    it('with proof, format is [53][crypto][cmd][address][proof][payload][genesis]', () => {
        const proof = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
        const result = createSignPayload(
            address,
            CMD_SIGN_TX_WITH_PROOF,
            payloadBytes,
            genesisHash,
            CRYPTO_SR25519,
            proof,
        );
        expect(result.length).toBe(3 + 32 + proof.length + payloadBytes.length + 32);
        expect(result[2]).toBe(CMD_SIGN_TX_WITH_PROOF);
        const proofSlice = result.slice(3 + 32, 3 + 32 + proof.length);
        expect(proofSlice).toEqual(proof);
        const payloadSlice = result.slice(3 + 32 + proof.length, 3 + 32 + proof.length + payloadBytes.length);
        expect(payloadSlice).toEqual(payloadBytes);
        const genesisSlice = result.slice(result.length - 32);
        expect(genesisSlice).toEqual(new Uint8Array(32).fill(0x2f));
    });

    it('CMD_SIGN_TX_WITH_PROOF equals 0x06', () => {
        expect(CMD_SIGN_TX_WITH_PROOF).toBe(0x06);
    });
});

describe('createFrames', () => {
    it('single frame for payload <= FRAME_SIZE', () => {
        const payload = new Uint8Array(100).fill(0xaa);
        const frames = createFrames(payload);
        expect(frames).toHaveLength(1);
        expect(frames[0]).toEqual(payload);
    });

    it('no header prefix for single-frame payloads', () => {
        const payload = new Uint8Array(FRAME_SIZE);
        const frames = createFrames(payload);
        expect(frames).toHaveLength(1);
        expect(frames[0].length).toBe(FRAME_SIZE);
    });

    it('splits payload into multiple frames with 5-byte headers', () => {
        const payload = new Uint8Array(FRAME_SIZE * 2 + 100);
        const frames = createFrames(payload);
        expect(frames).toHaveLength(3);

        for (const frame of frames) {
            expect(frame.length).toBeGreaterThan(5);
            expect(frame[0]).toBe(0x00);
        }
    });

    it('frame headers encode 0x00 tag + frame count and index', () => {
        const payload = new Uint8Array(FRAME_SIZE * 3);
        const frames = createFrames(payload);
        expect(frames).toHaveLength(3);

        expect(frames[0][0]).toBe(0x00);
        expect(frames[0][1]).toBe(0);
        expect(frames[0][2]).toBe(3);
        expect(frames[0][3]).toBe(0);
        expect(frames[0][4]).toBe(0);

        expect(frames[1][0]).toBe(0x00);
        expect(frames[1][3]).toBe(0);
        expect(frames[1][4]).toBe(1);

        expect(frames[2][0]).toBe(0x00);
        expect(frames[2][3]).toBe(0);
        expect(frames[2][4]).toBe(2);
    });

    it('reassembled chunks match original payload', () => {
        const payload = new Uint8Array(FRAME_SIZE * 2 + 500);
        for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;

        const frames = createFrames(payload);
        const chunks = frames.map((f) => f.slice(5));
        const reassembled = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
        let offset = 0;
        for (const chunk of chunks) {
            reassembled.set(chunk, offset);
            offset += chunk.length;
        }
        expect(reassembled).toEqual(payload);
    });
});

describe('parseAddressQr — substrate: URI format', () => {
    const ALICE_SS58 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const GENESIS = '0x' + '2f'.repeat(32);

    it('parses a valid substrate: URI', () => {
        const uri = `substrate:${ALICE_SS58}:${GENESIS}`;
        const result = parseAddressQr(uri);
        expect(result).not.toBeNull();
        expect(result!.publicKeyHex).toMatch(/^0x[0-9a-f]{64}$/);
        expect(result!.address).toBeTruthy();
        expect(result!.genesisHash).toBe(GENESIS);
        expect(result!.cryptoType).toBe('sr25519');
    });

    it('returns null for invalid substrate: URI', () => {
        expect(parseAddressQr('substrate:')).toBeNull();
        expect(parseAddressQr('substrate:invalid')).toBeNull();
        expect(parseAddressQr('not-substrate:addr:hash')).toBeNull();
    });

    it('returns null for invalid address in URI', () => {
        expect(parseAddressQr(`substrate:INVALID_ADDR:${GENESIS}`)).toBeNull();
    });

    it('returns null for empty string', () => {
        expect(parseAddressQr('')).toBeNull();
    });

    it('re-encodes address with Bittensor SS58 prefix', () => {
        const uri = `substrate:${ALICE_SS58}:${GENESIS}`;
        const result = parseAddressQr(uri)!;
        expect(result.address).toBeTruthy();
        expect(result.address).not.toBe('');
    });

    it('handles genesis hash without 0x prefix', () => {
        const uri = `substrate:${ALICE_SS58}:${'ab'.repeat(32)}`;
        const result = parseAddressQr(uri)!;
        expect(result.genesisHash).toBe('0x' + 'ab'.repeat(32));
    });
});

describe('parseAddressPayload', () => {
    function buildPayload(cryptoByte: number, publicKey: Uint8Array, genesisHash: Uint8Array): Uint8Array {
        const result = new Uint8Array(2 + 32 + 32);
        result[0] = SUBSTRATE_ID[0];
        result[1] = cryptoByte;
        result.set(publicKey.slice(0, 32), 2);
        result.set(genesisHash.slice(0, 32), 34);
        return result;
    }

    const fakePubKey = new Uint8Array(32).fill(0x42);
    const fakeGenesis = new Uint8Array(32).fill(0xab);

    it('returns null for data shorter than 36 bytes', () => {
        expect(parseAddressPayload(new Uint8Array(35))).toBeNull();
    });

    it('returns null if first byte is not SUBSTRATE_ID', () => {
        const data = buildPayload(CRYPTO_SR25519[0], fakePubKey, fakeGenesis);
        data[0] = 0xff;
        expect(parseAddressPayload(data)).toBeNull();
    });

    it('returns null for unknown crypto byte', () => {
        const data = buildPayload(0x99, fakePubKey, fakeGenesis);
        expect(parseAddressPayload(data)).toBeNull();
    });

    it('parses sr25519 payload', () => {
        const data = buildPayload(CRYPTO_SR25519[0], fakePubKey, fakeGenesis);
        const result = parseAddressPayload(data)!;
        expect(result).not.toBeNull();
        expect(result.cryptoType).toBe('sr25519');
        expect(result.publicKeyHex).toMatch(/^0x/);
        expect(result.address).toBeTruthy();
    });

    it('parses ed25519 payload', () => {
        const data = buildPayload(CRYPTO_ED25519[0], fakePubKey, fakeGenesis);
        const result = parseAddressPayload(data)!;
        expect(result.cryptoType).toBe('ed25519');
    });

    it('genesis hash matches input', () => {
        const data = buildPayload(CRYPTO_SR25519[0], fakePubKey, fakeGenesis);
        const result = parseAddressPayload(data)!;
        expect(result.genesisHash).toBe('0x' + 'ab'.repeat(32));
    });

    it('public key hex matches input', () => {
        const data = buildPayload(CRYPTO_SR25519[0], fakePubKey, fakeGenesis);
        const result = parseAddressPayload(data)!;
        expect(result.publicKeyHex).toBe('0x' + '42'.repeat(32));
    });
});

describe('scaleEncodeString', () => {
    it('encodes empty string', () => {
        const result = scaleEncodeString('');
        expect(result).toEqual(new Uint8Array([0x00]));
    });

    it('encodes a simple ASCII string with compact length prefix', () => {
        const result = scaleEncodeString('TAO');
        expect(result[0]).toBe(3 << 2);
        expect(new TextDecoder().decode(result.slice(1))).toBe('TAO');
    });

    it('encodes a UTF-8 string', () => {
        const result = scaleEncodeString('#000000');
        expect(result[0]).toBe(7 << 2);
        expect(new TextDecoder().decode(result.slice(1))).toBe('#000000');
    });
});

describe('scaleEncodeNetworkSpecs', () => {
    const specs: VaultNetworkSpecs = {
        base58prefix: 42,
        color: '#000000',
        decimals: 9,
        encryption: ENCRYPTION_SR25519,
        genesisHash: '0x' + '2f'.repeat(32),
        logo: 'bittensor',
        name: 'Bittensor',
        pathId: '//bittensor',
        secondaryColor: '#000000',
        title: 'Bittensor',
        unit: 'TAO',
    };

    it('returns a Uint8Array', () => {
        const result = scaleEncodeNetworkSpecs(specs);
        expect(result).toBeInstanceOf(Uint8Array);
        expect(result.length).toBeGreaterThan(32);
    });

    it('starts with u16 LE ss58 prefix', () => {
        const result = scaleEncodeNetworkSpecs(specs);
        expect(result[0]).toBe(42);
        expect(result[1]).toBe(0);
    });

    it('contains genesis hash bytes', () => {
        const result = scaleEncodeNetworkSpecs(specs);
        const hex = Array.from(result)
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
        expect(hex).toContain('2f'.repeat(32));
    });
});

describe('createLoadMetadataPayload', () => {
    const metadataHex = '0x' + 'aa'.repeat(10);
    const genesisHash = '0x' + 'bb'.repeat(32);

    it('starts with 53 ff 80 prefix', () => {
        const result = createLoadMetadataPayload(metadataHex, genesisHash);
        expect(result[0]).toBe(0x53);
        expect(result[1]).toBe(0xff);
        expect(result[2]).toBe(0x80);
    });

    it('ends with 32-byte genesis hash', () => {
        const result = createLoadMetadataPayload(metadataHex, genesisHash);
        const last32 = result.slice(result.length - 32);
        expect(last32).toEqual(new Uint8Array(32).fill(0xbb));
    });

    it('throws for invalid genesis hash length', () => {
        expect(() => createLoadMetadataPayload(metadataHex, '0x' + 'cc'.repeat(16))).toThrow(
            'genesis hash must be 32 bytes',
        );
    });
});

describe('createAddSpecsPayload', () => {
    const specs: VaultNetworkSpecs = {
        base58prefix: 42,
        color: '#000000',
        decimals: 9,
        encryption: ENCRYPTION_SR25519,
        genesisHash: '0x' + '2f'.repeat(32),
        logo: 'bittensor',
        name: 'Bittensor',
        pathId: '//bittensor',
        secondaryColor: '#000000',
        title: 'Bittensor',
        unit: 'TAO',
    };

    it('starts with 53 ff c1 prefix', () => {
        const result = createAddSpecsPayload(specs);
        expect(result[0]).toBe(0x53);
        expect(result[1]).toBe(0xff);
        expect(result[2]).toBe(0xc1);
    });

    it('contains SCALE-encoded specs data', () => {
        const result = createAddSpecsPayload(specs);
        expect(result.length).toBeGreaterThan(3 + 32);
    });
});
