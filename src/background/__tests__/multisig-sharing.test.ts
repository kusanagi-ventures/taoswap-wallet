/**
 * Unit tests for multisig-sharing (src/background/__tests__/multisig-sharing.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { encryptMultisigSetup, decryptMultisigSetup, multisigSetupQrMessage } from '../multisig-sharing';
import type { MultisigSharePayload } from '../multisig-sharing';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', {
        value: webcrypto,
        configurable: true,
    });
}

const ENCRYPTION_ADDRESS = '5TestAddr';
const TEST_PASSPHRASE = 'testpassphrase';
const TEST_GENESIS_HASH = `0x${'ab'.repeat(32)}`;
const TEST_NETWORK_NAME = 'Testnet';

const samplePayload: MultisigSharePayload = {
    version: 1,
    genesisHash: TEST_GENESIS_HASH,
    networkName: TEST_NETWORK_NAME,
    signatories: ['5Addr1', '5Addr2', '5Addr3'],
    threshold: 2,
    label: 'Test Multisig',
};

describe('multisig-sharing', () => {
    it('encrypt → decrypt round-trip', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);
        expect(encrypted).toMatch(/^taomsig:v1:/);

        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.version).toBe(samplePayload.version);
        expect(decrypted.signatories).toEqual(samplePayload.signatories);
        expect(decrypted.threshold).toBe(samplePayload.threshold);
        expect(decrypted.label).toBe(samplePayload.label);
        expect(decrypted.multisigAddress).toBe(ENCRYPTION_ADDRESS);
    });

    it('embedded address is extractable', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);
        expect(encrypted).toContain(`taomsig:v1:${ENCRYPTION_ADDRESS}:`);
    });

    it('tampered address segment → decryption fails', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);
        const tampered = encrypted.replace(ENCRYPTION_ADDRESS, '5TamperedAddr');

        await expect(decryptMultisigSetup(tampered, TEST_PASSPHRASE)).rejects.toThrow(
            'Decryption failed. Make sure you entered the correct passphrase.',
        );
    });

    it('wrong passphrase → decryption fails', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);

        await expect(decryptMultisigSetup(encrypted, 'wrongpassphrase')).rejects.toThrow(
            'Decryption failed. Make sure you entered the correct passphrase.',
        );
    });

    it('invalid format → error', async () => {
        await expect(decryptMultisigSetup('invalid', TEST_PASSPHRASE)).rejects.toThrow(
            'Invalid format: missing taomsig:v1: prefix.',
        );
    });

    it('missing address segment → error', async () => {
        await expect(decryptMultisigSetup('taomsig:v1:nodatahere', TEST_PASSPHRASE)).rejects.toThrow(
            'Invalid format: missing multisig address segment.',
        );
    });

    it('version validation', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);
        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.version).toBe(1);
    });

    it('includes linkedPureProxies in round-trip', async () => {
        const payloadWithProxies: MultisigSharePayload = {
            ...samplePayload,
            linkedPureProxies: [
                {
                    address: '5ProxyAddr1',
                    label: 'Proxy 1',
                    meta: {
                        spawner: '5Spawner',
                        proxyType: 'Any',
                        spawnerIndex: 0,
                        creationHeight: 100,
                        creationExtrinsicIndex: 2,
                    },
                    proxyType: 'Any',
                    delay: 0,
                },
            ],
        };

        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, payloadWithProxies, TEST_PASSPHRASE);
        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.linkedPureProxies).toBeDefined();
        expect(decrypted.linkedPureProxies).toHaveLength(1);
        expect(decrypted.linkedPureProxies![0].address).toBe('5ProxyAddr1');
        expect(decrypted.linkedPureProxies![0].label).toBe('Proxy 1');
        expect(decrypted.linkedPureProxies![0].meta.spawner).toBe('5Spawner');
        expect(decrypted.linkedPureProxies![0].proxyType).toBe('Any');
        expect(decrypted.linkedPureProxies![0].delay).toBe(0);
        expect(decrypted.multisigAddress).toBe(ENCRYPTION_ADDRESS);
    });

    it('includes pendingCallData in round-trip', async () => {
        const payloadWithCallData: MultisigSharePayload = {
            ...samplePayload,
            pendingCallData: {
                '0xabcd1234': '0xcalldata1',
                '0xef567890': '0xcalldata2',
            },
        };

        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, payloadWithCallData, TEST_PASSPHRASE);
        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.pendingCallData).toBeDefined();
        expect(Object.keys(decrypted.pendingCallData!)).toHaveLength(2);
        expect(decrypted.pendingCallData!['0xabcd1234']).toBe('0xcalldata1');
        expect(decrypted.pendingCallData!['0xef567890']).toBe('0xcalldata2');
    });

    it('works without pendingCallData (backward compat)', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);
        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.pendingCallData).toBeUndefined();
    });

    it('includes genesisHash and networkName in round-trip', async () => {
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, samplePayload, TEST_PASSPHRASE);
        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.genesisHash).toBe(TEST_GENESIS_HASH);
        expect(decrypted.networkName).toBe(TEST_NETWORK_NAME);
    });

    it('works without genesisHash and networkName (backward compat)', async () => {
        const payloadNoHash: MultisigSharePayload = {
            version: 1,
            signatories: ['5Addr1', '5Addr2'],
            threshold: 2,
        };
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, payloadNoHash, TEST_PASSPHRASE);
        const decrypted = await decryptMultisigSetup(encrypted, TEST_PASSPHRASE);

        expect(decrypted.genesisHash).toBeUndefined();
        expect(decrypted.networkName).toBeUndefined();
    });
});

describe('a setup that is not one', () => {
    const announcement = { callHash: '0xaa', callDataHex: '' };
    const taken = {
        label: null,
        genesisHash: '',
        linkedPureProxies: [{ address: '5Pure', meta: {} }],
        pendingCallData: {},
        pendingAnnouncements: { '5Pure': [announcement] },
    };

    it.each<[string, object]>([
        ['signatories', { signatories: ['5Addr1', 7] }],
        ['threshold', { threshold: 1.5 }],
        ['genesisHash', { genesisHash: '__proto__' }],
        ['networkName', { networkName: ['Finney'] }],
        ['label', { label: { toString: 1 } }],
        ['linkedPureProxies', { linkedPureProxies: { '5Pure': {} } }],
        ['linkedPureProxies', { linkedPureProxies: [{ address: '5Pure', meta: null }] }],
        ['linkedPureProxies', { linkedPureProxies: [{ address: '5Pure', meta: {}, label: 7 }] }],
        ['pendingCallData', { pendingCallData: ['0xaa'] }],
        ['pendingCallData', { pendingCallData: { '0xaa': 7 } }],
        ['pendingAnnouncements', { pendingAnnouncements: [announcement] }],
        ['pendingAnnouncements', { pendingAnnouncements: { '5Pure': announcement } }],
        ['pendingAnnouncements', { pendingAnnouncements: { '5Pure': [{ callHash: '0xaa' }] } }],
    ])('is refused for its %s: %j', async (field, odd) => {
        const payload = { ...samplePayload, ...taken, ...odd } as unknown as MultisigSharePayload;
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, payload, TEST_PASSPHRASE);
        await expect(decryptMultisigSetup(encrypted, TEST_PASSPHRASE)).rejects.toThrow(
            new RegExp(`^Invalid share data: .*${field}\\.$`),
        );
    });

    it('is one with what an older wallet left out', async () => {
        const payload = { ...samplePayload, ...taken } as unknown as MultisigSharePayload;
        const encrypted = await encryptMultisigSetup(ENCRYPTION_ADDRESS, payload, TEST_PASSPHRASE);
        await expect(decryptMultisigSetup(encrypted, TEST_PASSPHRASE)).resolves.toMatchObject(taken);
    });
});

describe('the setup as QR codes (docs/technical/qr-transfer.md)', () => {
    it('travels in its own envelope, the encrypted string exactly as Copy gives it', () => {
        const setup = 'taomsig:v1:5DjYJStmdZ2rcqXbXGX7TW85JsrW6uG4y9MUcLq2BoPMpRA7:AAAA';
        // The exact bytes the phone parses: key order and spelling are the contract.
        expect(multisigSetupQrMessage(setup)).toBe(`{"format":"taoapp-multisig-setup","version":1,"setup":"${setup}"}`);
    });

    it('refuses anything that is not a setup', () => {
        expect(() => multisigSetupQrMessage('tawbqr:1:abc')).toThrow('Not a multisig setup.');
    });
});
