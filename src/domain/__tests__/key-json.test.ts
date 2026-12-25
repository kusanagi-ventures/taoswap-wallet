/** Unit tests for the strict PolkadotJS-compatible key JSON decoder. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
    cryptoWaitReady,
    decodeAddress,
    ed25519Verify,
    encodeAddress,
    jsonDecrypt,
    sr25519Verify,
} from '@polkadot/util-crypto';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { base64Decode } from '@polkadot/util-crypto/base64';
import { CRYPTO_TYPE } from '../../shared/types';
import { debug } from '../../shared/logger';
import { decodeKeyJson, KEY_JSON_MAX_FILE_BYTES, KeyJsonImportError } from '../key-json';
import { addKeyJsonAccountToVault } from '../vault';
import { buildSigningKey, signRawWithAccount } from '../accounts';
import { signableMessageBytes } from '../../shared/codec';
import { makeVault } from '../../test-helpers/vault-fixtures';
import { KEY_JSON_FIXTURES } from './fixtures/key-json-fixtures';

vi.mock('../../shared/logger', () => ({ debug: vi.fn() }));
vi.mock('@polkadot/util-crypto', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@polkadot/util-crypto')>();
    return { ...actual, decodeAddress: vi.fn(actual.decodeAddress) };
});

const fixturePassword = KEY_JSON_FIXTURES.password;
const FROZEN_SIGNING_MESSAGE = '0x68656c6c6f';

function fixture(name: string) {
    const value = KEY_JSON_FIXTURES.fixtures.find((item) => item.name === name);
    if (!value) throw new Error('Fixture not found.');
    return value;
}

function fixtureJson(name: string): string {
    return JSON.stringify(fixture(name).json);
}

function cloneJson(name: string): Record<string, any> {
    return JSON.parse(fixtureJson(name)) as Record<string, any>;
}

function decryptFixture(name: string): Uint8Array {
    return jsonDecrypt(fixture(name).json as Parameters<typeof jsonDecrypt>[0], fixturePassword);
}

function expectCategory(run: () => unknown, category: KeyJsonImportError['category']): void {
    try {
        run();
    } catch (error) {
        expect(error).toBeInstanceOf(KeyJsonImportError);
        expect(error).toMatchObject({ category, i18nKey: expect.stringMatching(/^accounts:/) });
        return;
    }
    throw new Error('Expected KeyJsonImportError.');
}

beforeAll(async () => {
    await cryptoWaitReady();
});

describe('decodeKeyJson', () => {
    it('decodes frozen disposable sr25519, ed25519, and hex exports', () => {
        expect(decodeKeyJson(fixtureJson('single sr25519 (pjs toJson)'), fixturePassword).cryptoType).toBe(
            CRYPTO_TYPE.sr25519,
        );
        expect(decodeKeyJson(fixtureJson('single ed25519 (pjs toJson)'), fixturePassword).cryptoType).toBe(
            CRYPTO_TYPE.ed25519,
        );
        expect(decodeKeyJson(fixtureJson('single sr25519 with hex encoded field'), fixturePassword).cryptoType).toBe(
            CRYPTO_TYPE.sr25519,
        );
    });

    it.each([
        ['single sr25519 (pjs toJson)', CRYPTO_TYPE.sr25519],
        ['single ed25519 (pjs toJson)', CRYPTO_TYPE.ed25519],
    ] as const)('imports %s through the unchanged software signing path', async (name, cryptoType) => {
        const source = fixture(name);
        const imported = await addKeyJsonAccountToVault(makeVault(), fixtureJson(name), fixturePassword);
        const account = imported.vault.accounts[0];
        const key = buildSigningKey(account);
        const request = { address: account.address, data: FROZEN_SIGNING_MESSAGE, type: 'bytes' as const };
        const signature = await signRawWithAccount(account, request);
        const message = signableMessageBytes(FROZEN_SIGNING_MESSAGE);
        const signatureBytes = hexToU8a(signature);
        const expectedPublicKey = hexToU8a(source.expected.publicKey);
        const expectedSignature = hexToU8a(source.expected.signature);

        try {
            expect(account.cryptoType).toBe(cryptoType);
            expect(u8aToHex(key.publicKey)).toBe(source.expected.publicKey);
            expect(account.address).toBe(source.expected.address);
            expect(signature).toMatch(/^0x[0-9a-f]{128}$/);
            expect(
                cryptoType === CRYPTO_TYPE.sr25519
                    ? sr25519Verify(message, signatureBytes, key.publicKey)
                    : ed25519Verify(message, signatureBytes, key.publicKey),
            ).toBe(true);
            expect(expectedSignature).toHaveLength(64);
        } finally {
            key.publicKey.fill(0);
            key.secretKey.fill(0);
            message.fill(0);
            signatureBytes.fill(0);
            expectedPublicKey.fill(0);
            expectedSignature.fill(0);
        }
    });

    it('accepts an alternate valid SS58 prefix for the same account ID', () => {
        const json = cloneJson('single sr25519 (pjs toJson)');
        json.address = encodeAddress(decodeAddress(json.address), 0);

        expect(decodeKeyJson(JSON.stringify(json), fixturePassword).cryptoType).toBe(CRYPTO_TYPE.sr25519);
    });

    it('rejects wrong or empty passwords without exposing crypto diagnostics', () => {
        expectCategory(
            () => decodeKeyJson(fixtureJson('single sr25519 (pjs toJson)'), 'wrong password'),
            'invalid_password',
        );
        expectCategory(() => decodeKeyJson(fixtureJson('single sr25519 (pjs toJson)'), ''), 'invalid_input');
    });

    it('rejects malformed, oversized, and lexically invalid input before decryption', () => {
        expectCategory(() => decodeKeyJson('{', fixturePassword), 'invalid_input');
        expectCategory(() => decodeKeyJson('x'.repeat(KEY_JSON_MAX_FILE_BYTES + 1), fixturePassword), 'invalid_input');

        const invalidBase64 = cloneJson('single sr25519 (pjs toJson)');
        invalidBase64.encoded = 'not valid base64!';
        expectCategory(() => decodeKeyJson(JSON.stringify(invalidBase64), fixturePassword), 'invalid_input');

        const invalidHex = cloneJson('single sr25519 with hex encoded field');
        invalidHex.encoded = '0xabc';
        expectCategory(() => decodeKeyJson(JSON.stringify(invalidHex), fixturePassword), 'invalid_input');
    });

    it('rejects structurally invalid encrypted blobs before decryption', () => {
        const tooShort = cloneJson('single sr25519 (pjs toJson)');
        tooShort.encoded = u8aToHex(new Uint8Array(43));

        const invalidScryptParams = cloneJson('single sr25519 (pjs toJson)');
        const encrypted = base64Decode(invalidScryptParams.encoded);
        const decryptor = vi.fn(() => {
            throw new Error('decryptor must not be called');
        });

        try {
            encrypted.fill(0, 32, 36);
            invalidScryptParams.encoded = u8aToHex(encrypted);

            expectCategory(() => decodeKeyJson(JSON.stringify(tooShort), fixturePassword, decryptor), 'invalid_input');
            expectCategory(
                () => decodeKeyJson(JSON.stringify(invalidScryptParams), fixturePassword, decryptor),
                'invalid_input',
            );
            expect(decryptor).not.toHaveBeenCalled();
        } finally {
            encrypted.fill(0);
        }
    });

    it('rejects batch, unencrypted, unsupported, reordered, duplicate, and extra descriptors', () => {
        expectCategory(
            () => decodeKeyJson(JSON.stringify(KEY_JSON_FIXTURES.batch.json), fixturePassword),
            'invalid_input',
        );
        expectCategory(
            () => decodeKeyJson(fixtureJson('single ecdsa (pjs toJson)'), fixturePassword),
            'unsupported_crypto',
        );

        for (const mutate of [
            (json: Record<string, any>) => (json.encoding.type = ['none']),
            (json: Record<string, any>) => (json.encoding.content = ['sr25519', 'pkcs8']),
            (json: Record<string, any>) => (json.encoding.content = ['pkcs8', 'sr25519', 'sr25519']),
            (json: Record<string, any>) => (json.encoding.type = ['scrypt', 'scrypt']),
            (json: Record<string, any>) => (json.encoding.type = ['scrypt', 'xsalsa20-poly1305', 'unknown']),
        ]) {
            const json = cloneJson('single sr25519 (pjs toJson)');
            mutate(json);
            expectCategory(() => decodeKeyJson(JSON.stringify(json), fixturePassword), 'invalid_input');
        }
    });

    it('rejects PKCS#8 length, header, divider, public-key, and address mismatches', () => {
        const decrypted = decryptFixture('single sr25519 (pjs toJson)');
        const variants: [string, Uint8Array][] = [
            ['truncated', decrypted.slice(0, -1)],
            ['trailing', new Uint8Array([...decrypted, 0])],
            ['header', decrypted.map((value, index) => (index === 0 ? value ^ 1 : value))],
            ['divider', decrypted.map((value, index) => (index === 80 ? value ^ 1 : value))],
            ['embedded public key', decrypted.map((value, index) => (index === 85 ? value ^ 1 : value))],
            ['secret', decrypted.map((value, index) => (index === 16 ? value ^ 8 : value))],
        ];

        for (const [name, plaintext] of variants) {
            expectCategory(
                () => decodeKeyJson(fixtureJson('single sr25519 (pjs toJson)'), fixturePassword, () => plaintext),
                'invalid_key',
            );
            expect(
                Array.from(plaintext).every((value) => value === 0),
                name,
            ).toBe(true);
        }

        const wrongAddress = cloneJson('single sr25519 (pjs toJson)');
        wrongAddress.address = fixture('single ed25519 (pjs toJson)').json.address;
        expectCategory(() => decodeKeyJson(JSON.stringify(wrongAddress), fixturePassword), 'invalid_key');
    });

    it('zeroes a decoded 33-byte SS58 address before rejecting it', () => {
        const json = cloneJson('single sr25519 (pjs toJson)');
        const addressBytes = new Uint8Array(33).fill(7);
        try {
            json.address = encodeAddress(addressBytes, 42);
        } finally {
            addressBytes.fill(0);
        }

        const decoder = vi.mocked(decodeAddress);
        decoder.mockClear();
        expectCategory(() => decodeKeyJson(JSON.stringify(json), fixturePassword), 'invalid_key');

        const decodedAddress = decoder.mock.results[0]?.value as Uint8Array | undefined;
        expect(decoder).toHaveBeenCalledTimes(1);
        expect(decodedAddress).toHaveLength(33);
        expect(Array.from(decodedAddress ?? []).every((value) => value === 0)).toBe(true);
    });

    it('rejects every ed25519 public-key consistency mismatch', () => {
        const decrypted = decryptFixture('single ed25519 (pjs toJson)');

        for (const index of [48, 85]) {
            const plaintext = decrypted.map((value, offset) => (offset === index ? value ^ 1 : value));
            expectCategory(
                () => decodeKeyJson(fixtureJson('single ed25519 (pjs toJson)'), fixturePassword, () => plaintext),
                'invalid_key',
            );
            expect(Array.from(plaintext).every((value) => value === 0)).toBe(true);
        }

        const wrongAddress = cloneJson('single ed25519 (pjs toJson)');
        wrongAddress.address = fixture('single sr25519 (pjs toJson)').json.address;
        expectCategory(() => decodeKeyJson(JSON.stringify(wrongAddress), fixturePassword), 'invalid_key');
    });

    it('zeroes caller-owned decrypted plaintext after success', () => {
        const plaintext = decryptFixture('single sr25519 (pjs toJson)');
        decodeKeyJson(fixtureJson('single sr25519 (pjs toJson)'), fixturePassword, () => plaintext);

        expect(Array.from(plaintext).every((value) => value === 0)).toBe(true);
    });

    it('maps raw decrypt diagnostics to a fixed safe log category', () => {
        const logger = vi.mocked(debug);
        const rawDiagnostic = 'raw-library-diagnostic-sentinel secret-sentinel';
        const source = fixture('single sr25519 (pjs toJson)').json;

        logger.mockClear();
        expectCategory(
            () =>
                decodeKeyJson(fixtureJson('single sr25519 (pjs toJson)'), fixturePassword, () => {
                    throw new Error(rawDiagnostic);
                }),
            'invalid_password',
        );

        const logText = logger.mock.calls.flat().join(' ');
        expect(logText).toContain('invalid_password');
        for (const value of [rawDiagnostic, fixturePassword, source.encoded, source.address]) {
            expect(logText).not.toContain(value);
        }
    });
});
