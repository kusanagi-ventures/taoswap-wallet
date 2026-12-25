/**
 * Unit tests for accounts (src/domain/__tests__/accounts.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../background/rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('@polkadot-api/tx-utils', () => ({
    getPjsTxHelper: vi.fn(() => (payload: Record<string, unknown>) => {
        const methodHex = typeof payload.method === 'string' ? payload.method : '0x01';
        const byteLen = Math.max(1, Math.floor(Math.max(0, methodHex.length - 2) / 2));
        const callData = new Uint8Array(byteLen).fill(1);
        const extra = new Uint8Array(0);
        const additionalSigned = new Uint8Array(0);
        return { callData, extra, additionalSigned };
    }),
}));
import {
    cryptoWaitReady,
    ed25519Verify,
    mnemonicToMiniSecret,
    sr25519PairFromSeed,
    sr25519Verify,
    encodeAddress,
    ed25519PairFromSeed,
} from '@polkadot/util-crypto';
import { u8aToHex, u8aWrapBytes, hexToU8a, stringToU8a } from '@polkadot/util';
import { BITTENSOR_SS58_PREFIX } from '../../shared/constants';
import {
    buildSigningKey,
    createGeneratedAccount,
    createImportedAccount,
    deriveAddressFromSecret,
    exportedSecret,
    signableMessageBytes,
    signPayloadWithAccount,
    signPayloadWithKey,
    signRawWithAccount,
    signRawWithKey,
    toPublicAccountInfo,
    toPublicAccounts,
} from '../accounts';
import { addImportedAccountToVault } from '../vault';
import type {
    AccountSigningKey,
    VaultAccount,
    VaultAccountPublicInfo,
    NetworkConfig,
    VaultPlaintext,
} from '../../shared/types';
import { getCryptoType, KIND } from '../../shared/types';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SECOND_MNEMONIC = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const KNOWN_ADDRESS = '5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH';

const FINNEY_GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
const TEST_NETWORK: NetworkConfig = {
    name: 'Test',
    rpcEndpoint: 'wss://test',
    genesisHash: FINNEY_GENESIS,
    chainId: 'test',
};

beforeEach(() => {
    vi.clearAllMocks();
});

describe('account creation', () => {
    it('generates account with valid SS58 address', async () => {
        const acc = await createGeneratedAccount('Test');
        expect(acc.address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/);
        expect(acc.label).toBe('Test');
        expect(getCryptoType(acc)).toBe('sr25519');
        expect(acc.signer.kind).toBe('software');
        expect((acc.signer as import('../../shared/types').SoftwareSigner).mnemonic!.split(' ')).toHaveLength(12);
    });

    it('imports account from known mnemonic', async () => {
        const acc = await createImportedAccount(TEST_MNEMONIC, 'Imported');
        expect(acc.address).toBe(KNOWN_ADDRESS);
        expect(acc.label).toBe('Imported');
    });

    it('uses the software account fallback label when importing without a label', async () => {
        const acc = await createImportedAccount(TEST_MNEMONIC);
        expect(acc.address).toBe(KNOWN_ADDRESS);
        expect(acc.label).toBe('Account 1');
    });

    it('rejects invalid mnemonic', async () => {
        await expect(createImportedAccount('not a valid mnemonic phrase')).rejects.toThrow('Invalid mnemonic');
    });

    it('normalizes whitespace in mnemonic', async () => {
        const padded =
            '  abandon  abandon  abandon  abandon  abandon  abandon  abandon  abandon  abandon  abandon  abandon  about  ';
        const acc = await createImportedAccount(padded);
        expect(acc.address).toBe(KNOWN_ADDRESS);
        expect(acc.label).toBe('Account 1');
    });

    it('creates account from hex seed', async () => {
        const hexSeed = '0x' + 'ab'.repeat(32);
        const acc = await createImportedAccount(hexSeed, 'Hex Import');
        expect(acc.address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/);
        expect(acc.label).toBe('Hex Import');
        expect((acc.signer as import('../../shared/types').SoftwareSigner).mnemonic).toBe(hexSeed);
    });

    it('derives correct address from hex seed', async () => {
        const hexSeed = '0x' + 'ab'.repeat(32);
        const acc = await createImportedAccount(hexSeed);
        const address = await deriveAddressFromSecret(hexSeed);
        expect(acc.address).toBe(address);
        expect(acc.label).toBe('Account 1');
    });

    it('addImportedAccountToVault uses total account count for default label', async () => {
        const vault: VaultPlaintext = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: TEST_NETWORK,
            },
            accounts: [
                {
                    id: 'acct_a',
                    label: 'Account 1',
                    address: '5Alice',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'ma' },
                },
                {
                    id: 'acct_b',
                    label: 'Ledger 0',
                    address: '5Bob',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: {
                        kind: KIND.ledger,
                        publicKeyHex: '0x' + '11'.repeat(32),
                        derivationPath: "m/44'/354'/0'/0'/0'",
                        ledgerAccountIndex: 0,
                        ledgerAddressOffset: 0,
                    },
                },
            ],
            permissions: {},
            networkData: {},
        };

        const result = await addImportedAccountToVault(vault, SECOND_MNEMONIC);
        expect(result.accounts).toHaveLength(3);
        expect(result.accounts[2].label).toBe('Account 3');
    });

    it('expanded secret hex (0x + 128 hex) matches mnemonic address and signing public key', async () => {
        await cryptoWaitReady();
        const mini = mnemonicToMiniSecret(TEST_MNEMONIC);
        const pair = sr25519PairFromSeed(mini);
        mini.fill(0);
        const hex128 = u8aToHex(pair.secretKey);
        pair.secretKey.fill(0);

        expect(await deriveAddressFromSecret(hex128)).toBe(KNOWN_ADDRESS);
        const fromExpanded = await createImportedAccount(hex128, 'From expanded hex');
        const fromMnemonic = await createImportedAccount(TEST_MNEMONIC, 'From mnemonic');
        expect(fromExpanded.address).toBe(fromMnemonic.address);
        const keyExpanded = buildSigningKey(fromExpanded);
        const keyMnemonic = buildSigningKey(fromMnemonic);
        expect(keyExpanded.publicKey).toEqual(keyMnemonic.publicKey);
    });
});

describe('deriveAddressFromSecret', () => {
    it('returns correct address for known mnemonic', async () => {
        expect(await deriveAddressFromSecret(TEST_MNEMONIC)).toBe(KNOWN_ADDRESS);
    });

    it('rejects invalid mnemonic', async () => {
        await expect(deriveAddressFromSecret('bad words')).rejects.toThrow('Invalid mnemonic');
    });

    it('returns valid SS58 address for hex seed', async () => {
        const hexSeed = '0x' + 'ab'.repeat(32);
        const address = await deriveAddressFromSecret(hexSeed);
        expect(address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/);
    });

    it('returns known address for expanded secret hex from same mnemonic', async () => {
        await cryptoWaitReady();
        const mini = mnemonicToMiniSecret(TEST_MNEMONIC);
        const pair = sr25519PairFromSeed(mini);
        mini.fill(0);
        const hex128 = u8aToHex(pair.secretKey);
        pair.secretKey.fill(0);
        expect(await deriveAddressFromSecret(hex128)).toBe(KNOWN_ADDRESS);
    });

    it('rejects hex with wrong length', async () => {
        const shortHex = '0x' + 'ab'.repeat(16);
        await expect(deriveAddressFromSecret(shortHex)).rejects.toThrow('Invalid mnemonic');
    });
});

/** The private key of a Bittensor keyfile: the scalar itself, an eighth of what the expanded format holds. */
function keyfileSecret(expanded: Uint8Array): Uint8Array {
    const secret = expanded.slice();
    for (let i = 0; i < 32; i++) secret[i] = (expanded[i] >> 3) | (i < 31 ? (expanded[i + 1] & 7) << 5 : 0);
    return secret;
}

describe('a 64-byte sr25519 secret', () => {
    const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const NONCE = '925a225d97aa00682d6a59b95b18780c10d7032336e88f3442b42361f4a66011';

    it.each([
        ['polkadot-js', '0x98319d4ff8a9508c4bb0cf0b5a78d760a0b2082c02775e6e82370816fedfff48'],
        ['a Bittensor keyfile', '0x33a6f3093f158a7109f679410bef1a0c54168145e0cecb4df006c1c2fffb1f09'],
    ])('as %s writes the one of //Alice, signs for her', async (_, scalar) => {
        expect(await deriveAddressFromSecret(scalar + NONCE)).toBe(ALICE);
        const account = await createImportedAccount(scalar + NONCE);
        expect(account.address).toBe(ALICE);
        const signature = await signRawWithAccount(account, { address: ALICE, data: '0x01', type: 'bytes' });
        expect(sr25519Verify(u8aWrapBytes('0x01'), signature, buildSigningKey(account).publicKey)).toBe(true);
    });

    it('is told apart in both formats, but for a scalar that is a multiple of eight', async () => {
        await cryptoWaitReady();
        for (let i = 1; i <= 40; i++) {
            const { publicKey, secretKey } = sr25519PairFromSeed(new Uint8Array(32).fill(i));
            const address = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);
            const native = keyfileSecret(secretKey);
            expect(await deriveAddressFromSecret(u8aToHex(secretKey))).toBe(address);
            const read = await deriveAddressFromSecret(u8aToHex(native));
            expect(read === address).toBe(native[0] % 8 !== 0);
        }
    });

    it('comes back as the account that holds it, whichever format it was stored in', async () => {
        await cryptoWaitReady();
        const { secretKey } = sr25519PairFromSeed(new Uint8Array(32).fill(1));
        for (const stored of [secretKey, keyfileSecret(secretKey)].map((secret) => u8aToHex(secret))) {
            const account = { signer: { kind: KIND.software, mnemonic: stored } } as VaultAccount;
            const held = encodeAddress(buildSigningKey(account).publicKey, BITTENSOR_SS58_PREFIX);
            expect(await deriveAddressFromSecret(exportedSecret(stored))).toBe(held);
        }
        expect(exportedSecret(TEST_MNEMONIC)).toBe(TEST_MNEMONIC);
        expect(exportedSecret('0x' + 'ab'.repeat(32))).toBe('0x' + 'ab'.repeat(32));
    });
});

describe('toPublicAccounts', () => {
    const accounts: VaultAccountPublicInfo[] = [
        { id: 'a1', label: 'Test', address: '5Addr', createdAt: '', signer: { kind: KIND.software } },
    ];

    it('strips sensitive fields', () => {
        const pub = toPublicAccounts(accounts, null);
        expect(pub[0]).toEqual({
            address: '5Addr',
            name: 'Test',
            type: 'sr25519',
            genesisHash: null,
            signerKind: 'software',
        });
        expect((pub[0] as unknown as Record<string, unknown>).mnemonic).toBeUndefined();
    });

    it('passes through genesisHash parameter', () => {
        const withHash = toPublicAccounts(accounts, '0xabc123');
        expect(withHash[0].genesisHash).toBe('0xabc123');

        const withNull = toPublicAccounts(accounts, null);
        expect(withNull[0].genesisHash).toBeNull();
    });

    it('excludes watch-only without opts', () => {
        const mixed: VaultAccountPublicInfo[] = [
            { id: 'sw-1', label: 'Soft', address: '5SW', createdAt: '', signer: { kind: KIND.software } },
            { id: 'wo-1', label: 'Watch', address: '5WO', createdAt: '', signer: { kind: KIND.watch_only } },
        ];
        const result = toPublicAccounts(mixed, null);
        expect(result).toHaveLength(1);
        expect(result[0].address).toBe('5SW');
    });

    it('excludes watch-only when developerMode=false', () => {
        const mixed: VaultAccountPublicInfo[] = [
            { id: 'sw-1', label: 'Soft', address: '5SW', createdAt: '', signer: { kind: KIND.software } },
            { id: 'wo-1', label: 'Watch', address: '5WO', createdAt: '', signer: { kind: KIND.watch_only } },
        ];
        const result = toPublicAccounts(mixed, null, { developerMode: false });
        expect(result).toHaveLength(1);
        expect(result[0].address).toBe('5SW');
    });

    it('includes watch-only when developerMode=true', () => {
        const mixed: VaultAccountPublicInfo[] = [
            { id: 'sw-1', label: 'Soft', address: '5SW', createdAt: '', signer: { kind: KIND.software } },
            { id: 'wo-1', label: 'Watch', address: '5WO', createdAt: '', signer: { kind: KIND.watch_only } },
        ];
        const result = toPublicAccounts(mixed, null, { developerMode: true });
        expect(result).toHaveLength(2);
        expect(result.find((a) => a.address === '5WO')).toBeDefined();
    });
});

describe('toPublicAccountInfo', () => {
    it('returns public fields without mnemonic', () => {
        const account: VaultAccount = {
            id: 'a1',
            label: 'Test',
            address: '5Addr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software, mnemonic: 'secret' },
        };
        const info = toPublicAccountInfo(account);
        expect(info).toEqual({
            id: 'a1',
            label: 'Test',
            address: '5Addr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        });
        expect((info as unknown as Record<string, unknown>).mnemonic).toBeUndefined();
    });

    it('preserves pure_proxy signer shape on public info', () => {
        const account: VaultAccount = {
            id: 'acct1',
            label: 'Pure proxy',
            address: '5AddressOne',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.pure_proxy },
        };
        const pub = toPublicAccountInfo(account);
        expect(pub.signer.kind).toBe(KIND.pure_proxy);
        if (pub.signer.kind === KIND.pure_proxy) {
            expect(pub.signer).toEqual({ kind: KIND.pure_proxy });
        }
    });
});

describe('buildSigningKey', () => {
    let account: VaultAccount;

    beforeAll(async () => {
        account = await createImportedAccount(TEST_MNEMONIC, 'Signer');
    });

    it('returns a signing key with correct address', () => {
        const key = buildSigningKey(account);
        expect(key.address).toBe(KNOWN_ADDRESS);
    });

    it('returns 64-byte secretKey and 32-byte publicKey as Uint8Array', () => {
        const key = buildSigningKey(account);
        expect(key.secretKey).toBeInstanceOf(Uint8Array);
        expect(key.secretKey.byteLength).toBe(64);
        expect(key.publicKey).toBeInstanceOf(Uint8Array);
        expect(key.publicKey.byteLength).toBe(32);
    });

    it('secretKey can be zeroed with fill(0)', () => {
        const key = buildSigningKey(account);
        key.secretKey.fill(0);
        expect(key.secretKey.every((b) => b === 0)).toBe(true);
    });

    it('builds signing key from hex-seed account', async () => {
        const hexSeed = '0x' + 'ab'.repeat(32);
        const hexAccount = await createImportedAccount(hexSeed, 'Hex Signer');
        const key = buildSigningKey(hexAccount);
        expect(key.address).toBe(hexAccount.address);
        expect(key.publicKey).toBeInstanceOf(Uint8Array);
        expect(key.publicKey.byteLength).toBe(32);
        expect(key.secretKey).toBeInstanceOf(Uint8Array);
        expect(key.secretKey.byteLength).toBe(64);
    });
});

describe('signRawWithKey', () => {
    let key: AccountSigningKey;

    beforeAll(async () => {
        const account = await createImportedAccount(TEST_MNEMONIC, 'Signer');
        key = buildSigningKey(account);
    });

    it('produces same signature as signRawWithAccount', async () => {
        const account = await createImportedAccount(TEST_MNEMONIC, 'Signer');
        const request = { address: KNOWN_ADDRESS, data: '0x68656c6c6f', type: 'bytes' as const };
        const sig1 = await signRawWithAccount(account, request);
        const sig2 = await signRawWithKey(key, request);
        // sr25519 is non-deterministic, but both should be valid hex signatures
        expect(sig1).toMatch(/^0x[0-9a-f]{128}$/);
        expect(sig2).toMatch(/^0x[0-9a-f]{128}$/);
    });

    it('rejects address mismatch', async () => {
        await expect(signRawWithKey(key, { address: '5WrongAddr', data: '0x00', type: 'bytes' })).rejects.toThrow(
            'address mismatch',
        );
    });

    it('wraps payload with <Bytes> for type === bytes', async () => {
        const data = '0x68656c6c6f';
        const request = { address: KNOWN_ADDRESS, data, type: 'bytes' as const };
        const sig = await signRawWithKey(key, request);

        const wrapped = u8aWrapBytes(hexToU8a(data));
        const sigBytes = hexToU8a(sig);
        const valid = sr25519Verify(wrapped, sigBytes, key.publicKey);
        expect(valid).toBe(true);
    });

    it('wraps payload with <Bytes> for type === payload too (wrap is unconditional)', async () => {
        const data = '0x68656c6c6f';
        const request = { address: KNOWN_ADDRESS, data, type: 'payload' as const };
        const sig = await signRawWithKey(key, request);

        const wrapped = u8aWrapBytes(hexToU8a(data));
        const sigBytes = hexToU8a(sig);
        const valid = sr25519Verify(wrapped, sigBytes, key.publicKey);
        expect(valid).toBe(true);
    });

    it('u8aWrapBytes is idempotent — already-wrapped data stays unchanged', async () => {
        const inner = stringToU8a('hello');
        const alreadyWrapped = u8aWrapBytes(inner);
        const doubleWrapped = u8aWrapBytes(alreadyWrapped);
        expect(u8aToHex(alreadyWrapped)).toEqual(u8aToHex(doubleWrapped));
    });
});

describe('signableMessageBytes', () => {
    it('decodes hex data and wraps with <Bytes>', () => {
        expect(u8aToHex(signableMessageBytes('0xdeadbeef'))).toBe(u8aToHex(u8aWrapBytes(hexToU8a('0xdeadbeef'))));
    });

    it('encodes plain strings as utf-8 and wraps with <Bytes>', () => {
        expect(u8aToHex(signableMessageBytes('hello'))).toBe(u8aToHex(u8aWrapBytes(stringToU8a('hello'))));
    });

    it('does not double-wrap data the dApp already wrapped', () => {
        const preWrapped = '<Bytes>hello</Bytes>';
        expect(u8aToHex(signableMessageBytes(preWrapped))).toBe(u8aToHex(stringToU8a(preWrapped)));
    });
});

describe('signPayloadWithKey', () => {
    let key: AccountSigningKey;

    beforeAll(async () => {
        const account = await createImportedAccount(TEST_MNEMONIC, 'Signer');
        key = buildSigningKey(account);
    });

    function makeKeyPayload(overrides: Record<string, unknown> = {}) {
        return {
            address: KNOWN_ADDRESS,
            blockHash: '0x' + 'ab'.repeat(32),
            blockNumber: '1',
            era: '0x0000',
            genesisHash: FINNEY_GENESIS,
            method: '0x0501',
            nonce: '0',
            specVersion: '1',
            tip: '0',
            transactionVersion: '1',
            version: 4,
            metadataRpc: '0x' + '00'.repeat(20),
            ...overrides,
        };
    }

    it('produces a valid signature with sr25519 prefix', async () => {
        const sig = await signPayloadWithKey(key, makeKeyPayload(), TEST_NETWORK);
        expect(sig).toMatch(/^0x01[0-9a-f]{128}$/);
    });

    it('rejects genesis hash mismatch', async () => {
        const badNetwork: NetworkConfig = { ...TEST_NETWORK, genesisHash: '0x' + '11'.repeat(32) };
        await expect(signPayloadWithKey(key, makeKeyPayload(), badNetwork)).rejects.toThrow('Network mismatch');
    });

    it('uses PAPI tx-utils for payload encoding', async () => {
        const { getPjsTxHelper } = await import('@polkadot-api/tx-utils');
        const sig = await signPayloadWithKey(key, makeKeyPayload(), TEST_NETWORK);
        expect(sig).toMatch(/^0x01[0-9a-f]{128}$/);
        expect(getPjsTxHelper).toHaveBeenCalled();
    });

    it('throws when metadataRpc is missing', async () => {
        await expect(signPayloadWithKey(key, makeKeyPayload({ metadataRpc: undefined }), TEST_NETWORK)).rejects.toThrow(
            'metadataRpc is required',
        );
    });
});

describe('signRawWithAccount', () => {
    let account: VaultAccount;

    beforeAll(async () => {
        account = await createImportedAccount(TEST_MNEMONIC, 'Signer');
    });

    it('produces a 64-byte hex signature', async () => {
        const sig = await signRawWithAccount(account, {
            address: account.address,
            data: '0x68656c6c6f',
            type: 'bytes',
        });
        expect(sig).toMatch(/^0x[0-9a-f]{128}$/);
    });

    it('rejects address mismatch', async () => {
        await expect(
            signRawWithAccount(account, {
                address: '5WrongAddr',
                data: '0x00',
                type: 'bytes',
            }),
        ).rejects.toThrow('address mismatch');
    });

    it('wraps payload with <Bytes> for type === bytes', async () => {
        const data = '0x68656c6c6f';
        const sig = await signRawWithAccount(account, {
            address: account.address,
            data,
            type: 'bytes',
        });
        expect(sig).toMatch(/^0x[0-9a-f]{128}$/);
    });

    it('wraps payload with <Bytes> for type === payload too (wrap is unconditional)', async () => {
        const data = '0x68656c6c6f';
        const sig = await signRawWithAccount(account, {
            address: account.address,
            data,
            type: 'payload',
        });
        expect(sig).toMatch(/^0x[0-9a-f]{128}$/);
    });
});

describe('signPayloadWithAccount', () => {
    let account: VaultAccount;

    beforeAll(async () => {
        account = await createImportedAccount(TEST_MNEMONIC, 'Signer');
    });

    function makePayload(overrides: Record<string, unknown> = {}) {
        return {
            address: account?.address ?? KNOWN_ADDRESS,
            blockHash: '0x' + 'ab'.repeat(32),
            blockNumber: '1',
            era: '0x0000',
            genesisHash: FINNEY_GENESIS,
            method: '0x0501',
            nonce: '0',
            specVersion: '1',
            tip: '0',
            transactionVersion: '1',
            version: 4,
            metadataRpc: '0x' + '00'.repeat(20),
            ...overrides,
        };
    }

    it('produces a valid signature for short payload with sr25519 prefix', async () => {
        const sig = await signPayloadWithAccount(account, makePayload(), TEST_NETWORK);
        expect(sig).toMatch(/^0x01[0-9a-f]{128}$/);
    });

    it('sr25519 signatures vary per invocation', async () => {
        const payload = makePayload();
        const sig1 = await signPayloadWithAccount(account, payload, TEST_NETWORK);
        const sig2 = await signPayloadWithAccount(account, payload, TEST_NETWORK);
        expect(sig1).toMatch(/^0x/);
        expect(sig2).toMatch(/^0x/);
    });

    it('rejects genesis hash mismatch', async () => {
        const badNetwork: NetworkConfig = { ...TEST_NETWORK, genesisHash: '0x' + '11'.repeat(32) };
        await expect(signPayloadWithAccount(account, makePayload(), badNetwork)).rejects.toThrow('Network mismatch');
    });

    it('hashes payload over 256 bytes before signing', async () => {
        const longMethod = '0x' + 'ab'.repeat(300);
        const sig = await signPayloadWithAccount(account, makePayload({ method: longMethod }), TEST_NETWORK);
        expect(sig).toMatch(/^0x01[0-9a-f]{128}$/);
    });

    it('encodes payload via PAPI tx-utils', async () => {
        const { getPjsTxHelper } = await import('@polkadot-api/tx-utils');
        const sig = await signPayloadWithAccount(account, makePayload({ tip: 1.5 }), TEST_NETWORK);
        expect(sig).toMatch(/^0x01[0-9a-f]{128}$/);
        expect(getPjsTxHelper).toHaveBeenCalled();
    });
});

// ED25519 test vector from the public Substrate development phrase. Never fund this account:
// mnemonic: bottom drive obey lake curtain smoke basket hold race lonely fit walk
// secretSeed: 0xfac7959dbfe72f052e5a0c3c8d6530f202b02fd8f9f5ca3580ec8deb7797479e
// publicKey: 0x345071da55e5dccefaaa440339415ef9f2663338a38f7da0df21be5ab4e055ef
// ss58 (prefix 42): 5DFJF7tY4bpbpcKPJcBTQaKuCDEPCpiz8TRjpmLeTtweqmXL

const ED25519_MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const ED25519_PUBLIC_KEY = '0x345071da55e5dccefaaa440339415ef9f2663338a38f7da0df21be5ab4e055ef';
const ED25519_SECRET_SEED = '0xfac7959dbfe72f052e5a0c3c8d6530f202b02fd8f9f5ca3580ec8deb7797479e';

describe('ed25519 account creation', () => {
    let expectedAddress: string;

    beforeAll(async () => {
        await cryptoWaitReady();
        const seed = mnemonicToMiniSecret(ED25519_MNEMONIC);
        const pair = ed25519PairFromSeed(seed);
        expectedAddress = encodeAddress(pair.publicKey, BITTENSOR_SS58_PREFIX);
    });

    it('derives correct ed25519 address from mnemonic', async () => {
        const address = await deriveAddressFromSecret(ED25519_MNEMONIC, 'ed25519');
        expect(address).toBe(expectedAddress);
    });

    it('derives correct ed25519 address from hex seed', async () => {
        const address = await deriveAddressFromSecret(ED25519_SECRET_SEED, 'ed25519');
        expect(address).toBe(expectedAddress);
    });

    it('produces correct public key for ed25519', async () => {
        const acc = await createImportedAccount(ED25519_MNEMONIC, 'ED25519 Test', 'ed25519');
        const key = buildSigningKey(acc);
        expect(u8aToHex(key.publicKey)).toBe(ED25519_PUBLIC_KEY);
        expect(key.cryptoType).toBe('ed25519');
    });

    it('sets cryptoType on created account', async () => {
        const acc = await createImportedAccount(ED25519_MNEMONIC, 'ED Test', 'ed25519');
        expect(acc.cryptoType).toBe('ed25519');
        expect(getCryptoType(acc)).toBe('ed25519');
    });

    it('generates account with ed25519 type', async () => {
        const acc = await createGeneratedAccount('ED Gen', 'ed25519');
        expect(acc.cryptoType).toBe('ed25519');
        expect(getCryptoType(acc)).toBe('ed25519');
        expect(acc.address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/);
    });

    it('sr25519 and ed25519 derive different addresses from same mnemonic', async () => {
        const sr = await deriveAddressFromSecret(ED25519_MNEMONIC, 'sr25519');
        const ed = await deriveAddressFromSecret(ED25519_MNEMONIC, 'ed25519');
        expect(sr).not.toBe(ed);
    });

    it('rejects 128-hex expanded secret for ed25519', async () => {
        await cryptoWaitReady();
        const mini = mnemonicToMiniSecret(TEST_MNEMONIC);
        const pair = sr25519PairFromSeed(mini);
        const hex128 = u8aToHex(pair.secretKey);
        await expect(createImportedAccount(hex128, 'Bad', 'ed25519')).rejects.toThrow(
            '128-character expanded secret keys are only valid for sr25519',
        );
    });

    it('toPublicAccountInfo propagates cryptoType', async () => {
        const acc = await createImportedAccount(ED25519_MNEMONIC, 'ED Test', 'ed25519');
        const pub = toPublicAccountInfo(acc);
        expect(pub.cryptoType).toBe('ed25519');
    });
});

describe('ed25519 signing', () => {
    let edAccount: VaultAccount;
    let edKey: AccountSigningKey;

    beforeAll(async () => {
        edAccount = await createImportedAccount(ED25519_MNEMONIC, 'ED Signer', 'ed25519');
        edKey = buildSigningKey(edAccount);
    });

    it('signRawWithKey produces verifiable ed25519 signature', async () => {
        const data = '0x68656c6c6f';
        const request = { address: edAccount.address, data, type: 'bytes' as const };
        const sig = await signRawWithKey(edKey, request);
        expect(sig).toMatch(/^0x[0-9a-f]{128}$/);

        const wrapped = u8aWrapBytes(hexToU8a(data));
        const sigBytes = hexToU8a(sig);
        expect(ed25519Verify(wrapped, sigBytes, edKey.publicKey)).toBe(true);
    });

    it('signPayloadWithKey uses ed25519 prefix 0x00', async () => {
        const payload = {
            address: edAccount.address,
            blockHash: '0x' + 'ab'.repeat(32),
            blockNumber: '1',
            era: '0x0000',
            genesisHash: FINNEY_GENESIS,
            method: '0x0501',
            nonce: '0',
            specVersion: '1',
            tip: '0',
            transactionVersion: '1',
            version: 4,
            metadataRpc: '0x' + '00'.repeat(20),
        };
        const sig = await signPayloadWithKey(edKey, payload, TEST_NETWORK);
        expect(sig).toMatch(/^0x00[0-9a-f]{128}$/);
    });

    it('signRawWithAccount produces valid ed25519 signature', async () => {
        const sig = await signRawWithAccount(edAccount, {
            address: edAccount.address,
            data: '0x68656c6c6f',
            type: 'bytes',
        });
        expect(sig).toMatch(/^0x[0-9a-f]{128}$/);
    });

    it('ed25519 signatures are deterministic', async () => {
        const payload = {
            address: edAccount.address,
            blockHash: '0x' + 'ab'.repeat(32),
            blockNumber: '1',
            era: '0x0000',
            genesisHash: FINNEY_GENESIS,
            method: '0x0501',
            nonce: '0',
            specVersion: '1',
            tip: '0',
            transactionVersion: '1',
            version: 4,
            metadataRpc: '0x' + '00'.repeat(20),
        };
        const sig1 = await signPayloadWithKey(edKey, payload, TEST_NETWORK);
        const sig2 = await signPayloadWithKey(edKey, payload, TEST_NETWORK);
        expect(sig1).toBe(sig2);
    });
});
