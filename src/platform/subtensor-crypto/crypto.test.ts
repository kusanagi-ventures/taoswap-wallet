import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { blake2AsU8a, encodeAddress } from '@polkadot/util-crypto';
import { hexToU8a, u8aConcat } from '@polkadot/util';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    readCryptoIdentity,
    requireU64,
    withCryptoKey,
    decodeReceivingAddress,
    type CryptoProfile,
    type Hex,
} from '.';
import fixtures from './__fixtures__/native-vectors.json';
import metadataFixture from './__fixtures__/metadata.json';
import transactionFixtures from './__fixtures__/native-transactions.json';
import { SoftwareSignerAdapter } from '../../background/signing/software';
import { publicRawSignResult } from '../../background/signing/types';
import type { PreparedCryptoContext } from '../../background/signing/subtensor';
import type { NetworkConfig, SignPayloadRequest, VaultAccount } from '../../shared/types';

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const profiles = Object.keys(CRYPTO_PROFILES) as CryptoProfile[];
const network: NetworkConfig = {
    name: 'fixture',
    rpcEndpoint: 'wss://fixture.invalid',
    genesisHash: `0x${'16'.repeat(32)}`,
    chainId: 'fixture',
};
let sdk: Awaited<ReturnType<typeof loadCryptoSdk>>;
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    sdk = await loadCryptoSdk();
});
function setup(profile: CryptoProfile) {
    const row = fixtures.find((row) => row.code === CRYPTO_PROFILES[profile].code)!;
    const address = encodeAddress(bytes(row.accountId), 42);
    const context: PreparedCryptoContext = {
        profile,
        generation: BigInt(row.generation),
        descriptor: bytes(row.descriptor),
        currentCommitment: bytes(row.currentCommitment),
        genesisHash: network.genesisHash as Hex,
        loadSecret: vi.fn(() => ({ kind: 'seed' as const, bytes: new Uint8Array(32).fill(41) })),
        assertActive: vi.fn(),
    };
    const account: VaultAccount = {
        id: 'fixture',
        cryptoType: profile,
        label: 'fixture',
        address,
        createdAt: '2026-10-30',
        signer: { kind: 'software', mnemonic: 'not used by prepared SDK signer' },
    };
    const adapter = new SoftwareSignerAdapter(account, undefined, context);
    return { row, context, address, adapter };
}
describe('canonical SDK WASM', () => {
    it('reads public identity without deriving the next generation', async () => {
        const { row } = setup('falcon512-rotating');
        await withCryptoKey(
            'falcon512-rotating',
            { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
            BigInt(row.generation),
            (key) => {
                const next = vi.spyOn(key, 'nextCommitment', 'get').mockImplementation(() => {
                    throw new Error('Unrequested next-generation derivation');
                });
                try {
                    const identity = readCryptoIdentity(key);
                    expect(identity).toEqual({
                        accountId: bytes(row.accountId),
                        descriptor: bytes(row.descriptor),
                        currentCommitment: bytes(row.currentCommitment),
                    });
                    expect(identity).not.toHaveProperty('nextCommitment');
                    expect(next).not.toHaveBeenCalled();
                } finally {
                    next.mockRestore();
                }
            },
        );
    });
    it.each(profiles)('%s uses its canonical receiving form without changing AccountId', async (profile) => {
        const { row, address } = setup(profile);
        const receiving = await withCryptoKey(
            profile,
            { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
            0n,
            (key) => key.receivingAddress,
        );
        if (CRYPTO_PROFILES[profile].mode === 'fixed') {
            expect(receiving).toBe(address);
            await expect(decodeReceivingAddress(receiving)).rejects.toBeDefined();
            return;
        }
        expect(receiving.startsWith('tao_')).toBe(true);
        const parsed = await decodeReceivingAddress(receiving);
        expect(parsed.profile).toBe(profile);
        expect(parsed.accountId).toEqual(bytes(row.accountId));
        expect(parsed.descriptor).toEqual(bytes(row.descriptor));
        expect(parsed.receivingAddress).toBe(receiving);
        expect(parsed.registrationDescriptor.value.initial_commitment).toEqual(bytes(row.descriptor).slice(2));
        const mutated = receiving.slice(0, -2) + (receiving.at(-2) === 'A' ? 'B' : 'A') + receiving.slice(-1);
        await expect(decodeReceivingAddress(mutated)).rejects.toBeDefined();
        await expect(decodeReceivingAddress(receiving + '=')).rejects.toBeDefined();
        const later = await withCryptoKey(
            profile,
            { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
            8n,
            (key) => key.receivingAddress,
        );
        expect(later).toBe(receiving);
    });
    it('requires synchronous scoped results and preserves their inferred type', async () => {
        const args = ['ed25519-hashed', { kind: 'seed', bytes: new Uint8Array(32).fill(41) }, 1n] as const;
        const rejectedCallbackTypes = () => {
            // @ts-expect-error Keys are freed before an asynchronous callback settles.
            withCryptoKey(...args, async () => 1);
            // @ts-expect-error A union containing a Promise also outlives the key scope.
            withCryptoKey(...args, () => (Math.random() > 0.5 ? Promise.resolve(1) : 1));
        };
        void rejectedCallbackTypes;
        const result = withCryptoKey(...args, (key) => ({ accountBytes: key.accountId.length }));
        expectTypeOf(result).toEqualTypeOf<Promise<{ accountBytes: number }>>();
        await expect(result).resolves.toEqual({ accountBytes: 32 });
    });

    it('initializes once and rejects inexact/out-of-range u64 values', async () => {
        expect(loadCryptoSdk()).toBe(loadCryptoSdk());
        expect(requireU64(9007199254740993n)).toBe(9007199254740993n);
        for (const bad of [-1n, 1n << 64n, 9007199254740992 as unknown as bigint])
            expect(() => requireU64(bad)).toThrow();
    });
    it.each(profiles)(
        '%s recovers native identities and verifies native proofs at exact full widths',
        async (profile) => {
            const { row } = setup(profile);
            const seed = new Uint8Array(32).fill(41);
            await withCryptoKey(profile, { kind: 'seed', bytes: seed }, BigInt(row.generation), (key) => {
                for (const [field, value] of Object.entries(readCryptoIdentity(key)))
                    expect(Buffer.from(value).toString('hex')).toBe(row[field as keyof typeof row]);
                expect(Buffer.from(key.nextCommitment).toString('hex')).toBe(row.nextCommitment);
                for (const authorization of row.authorizations) {
                    const args = [
                        row.code,
                        bytes(row.descriptor),
                        BigInt(row.generation),
                        bytes(row.currentCommitment),
                    ] as const;
                    expect(
                        sdk.verifyAuthorization(...args, bytes(authorization.payload), bytes(authorization.proof)),
                    ).toBe(true);
                    expect(
                        sdk.verifyAuthorization(
                            row.code,
                            args[1],
                            args[2] + 1n,
                            args[3],
                            bytes(authorization.payload),
                            bytes(authorization.proof),
                        ),
                    ).toBe(false);

                    expect(
                        sdk.verifyAuthorization(
                            ...args,
                            blake2AsU8a(bytes(authorization.payload)),
                            bytes(authorization.proof),
                        ),
                    ).toBe(false);
                    expect(
                        sdk.verifyAuthorization(
                            ...args,
                            bytes(authorization.payload),
                            bytes(authorization.proof).slice(1),
                        ),
                    ).toBe(false);
                    expect(
                        sdk.verifyAuthorization(
                            row.code,
                            bytes(row.descriptor),
                            BigInt(row.generation),
                            new Uint8Array(row.code <= 6 ? 32 : 64),
                            bytes(authorization.payload),
                            bytes(authorization.proof),
                        ),
                    ).toBe(false);
                }
            });
            expect(seed.every((value) => value === 0)).toBe(true);
            const phrase = new TextEncoder().encode(`${'abandon '.repeat(23)}art`);
            await withCryptoKey(profile, { kind: 'mnemonic', bytes: phrase }, 0n, (key) =>
                expect(Buffer.from(key.accountId).toString('hex')).toBe(row.mnemonicAccountId),
            );
            expect(phrase.every((value) => value === 0)).toBe(true);
        },
    );
    it('clears recovery buffers and frees objects on callback/derivation errors', async () => {
        const free = vi.spyOn(sdk.Keypair.prototype, 'free');
        const secret = new Uint8Array(32).fill(41);
        await expect(
            withCryptoKey('ed25519-hashed', { kind: 'seed', bytes: secret }, 1n, () => {
                throw new Error('fixture failure');
            }),
        ).rejects.toThrow('fixture failure');
        expect(free).toHaveBeenCalledTimes(2);
        expect(secret.every((value) => value === 0)).toBe(true);
        free.mockRestore();
        const invalid = new Uint8Array(31).fill(41);
        await expect(
            withCryptoKey('ed25519-hashed', { kind: 'seed', bytes: invalid }, 1n, () => {}),
        ).rejects.toBeDefined();
        expect(invalid.every((value) => value === 0)).toBe(true);
        const password = new Uint8Array([255]);
        await expect(
            withCryptoKey('mldsa65-fixed', { kind: 'mnemonic', bytes: new Uint8Array([255]), password }, 0n, () => {}),
        ).rejects.toBeDefined();
        expect(password[0]).toBe(0);
    });
    it('rejects mismatched/malformed descriptors and exhausted authorization generation', () => {
        const row = fixtures[0];
        expect(() =>
            sdk.verifyAuthorization(
                6,
                bytes(row.descriptor),
                1n,
                bytes(row.currentCommitment),
                new Uint8Array(),
                new Uint8Array(),
            ),
        ).toThrow();
        expect(() =>
            sdk.verifyAuthorization(
                4,
                new Uint8Array(),
                1n,
                bytes(row.currentCommitment),
                new Uint8Array(),
                new Uint8Array(),
            ),
        ).toThrow();
        expect(
            sdk.verifyAuthorization(
                4,
                bytes(row.descriptor),
                (1n << 64n) - 1n,
                bytes(row.currentCommitment),
                new Uint8Array(),
                bytes(row.authorizations[0].proof),
            ),
        ).toBe(false);
    });
});
describe('canonical fee authorization', () => {
    it.each(transactionFixtures)(
        'profile $code / era $era uses the native signed size without deriving or signing',
        async (transaction) => {
            const { getPaymentInfo } = await import('../../background/chain/fee-estimate');
            const { parseMetadataHex } = await import('../../background/chain/metadata');
            const profile = profiles.find((candidate) => CRYPTO_PROFILES[candidate].code === transaction.code)!;
            const derive = vi.spyOn(sdk.Keypair, 'fromSeed');
            const sign = vi.spyOn(sdk.Keypair.prototype, 'signAuthorization');
            const request = vi.fn(async (_method: string, args: unknown[]) => {
                const encoded = hexToU8a(args[0] as string);
                expect(encoded.length).toBe(bytes(transaction.signedTransaction).length);
                expect(args[0]).not.toBe(`0x${transaction.signedTransaction}`);
                return { partialFee: String(encoded.length), weight: { ref_time: 10, proof_size: 20 } };
            });
            try {
                const info = await getPaymentInfo({ request } as never, parseMetadataHex(`0x${metadataFixture.hex}`), {
                    authorizationProfile: profile,
                    // This synthetic runtime holds no record to read a generation in.
                    generationOffset: 1,
                    address: encodeAddress(bytes(transaction.accountId), 42),
                    blockHash: `0x${transaction.blockHash}`,
                    blockNumber: '0x03',
                    era: `0x${transaction.era}`,
                    genesisHash: `0x${transaction.genesisHash}`,
                    method: `0x${transaction.call}`,
                    nonce: transaction.nonce,
                    tip: transaction.tip,
                    signedExtensions: [],
                    specVersion: '1',
                    transactionVersion: '1',
                    version: 4,
                });
                expect(info.partialFee).toBe(BigInt(bytes(transaction.signedTransaction).length));
                expect(info.weight).toEqual({ refTime: 10n, proofSize: 20n });
                expect(request).toHaveBeenCalledWith('payment_queryInfo', [expect.any(String)]);
                expect(derive).not.toHaveBeenCalled();
                expect(sign).not.toHaveBeenCalled();
            } finally {
                derive.mockRestore();
                sign.mockRestore();
            }
        },
    );
});

describe('existing software adapter with prepared SDK authority', () => {
    it.each(transactionFixtures)(
        'returns native canonical bytes for SDK profile $code / era $era',
        async (transaction) => {
            const profile = profiles.find((profile) => CRYPTO_PROFILES[profile].code === transaction.code)!;
            const { adapter, context, address, row } = setup(profile);
            expect(row.accountId).toBe(transaction.accountId);
            expect(context.generation.toString()).toBe(transaction.generation);
            expect(Buffer.from(context.descriptor).toString('hex')).toBe(transaction.descriptor);
            const request: SignPayloadRequest = {
                id: 'native-transaction',
                address,
                blockHash: `0x${transaction.blockHash}`,
                blockNumber: '0x03',
                era: `0x${transaction.era}`,
                genesisHash: `0x${transaction.genesisHash}`,
                method: `0x${transaction.call}`,
                nonce: transaction.nonce,
                tip: transaction.tip,
                specVersion: 1,
                transactionVersion: 1,
                version: 4,
                withSignedTransaction: true,
                metadataRpc: `0x${metadataFixture.hex}`,
            };
            // Fix signature randomness with a valid native proof; the actual WASM
            // verifier and complete-extrinsic encoder still run through the adapter.
            const sign = vi.spyOn(sdk.Keypair.prototype, 'signAuthorization').mockReturnValue(bytes(transaction.proof));
            try {
                const result = await adapter.signPayload(request, network);
                expect(sign).toHaveBeenCalledWith(bytes(transaction.payload));
                expect(result.signature).toBe(`0x${transaction.proof}`);
                expect(result.signedTransaction).toBe(`0x${transaction.signedTransaction}`);
                const hash = Buffer.from(blake2AsU8a(hexToU8a(result.signedTransaction!))).toString('hex');
                expect(hash).toBe(transaction.transactionHash);
                expect(hash).not.toBe(transaction.wrongNonceTransactionHash);
                expect(hash).not.toBe(transaction.wrongCallTransactionHash);
                if (transaction.code === 6 && transaction.era === '3500') {
                    await expect(
                        adapter.signPayload({ ...request, nonce: (BigInt(request.nonce) + 1n).toString() }, network),
                    ).rejects.toThrow('Authorization proof verification failed');
                    const wrongCall = bytes(transaction.call);
                    wrongCall[wrongCall.length - 1] ^= 1;
                    await expect(
                        adapter.signPayload(
                            { ...request, method: `0x${Buffer.from(wrongCall).toString('hex')}` },
                            network,
                        ),
                    ).rejects.toThrow('Authorization proof verification failed');
                }
            } finally {
                sign.mockRestore();
            }
        },
    );

    it.each(profiles)('%s signs full 255/256/257-byte payloads and returns canonical extrinsics', async (profile) => {
        const { row, adapter, address } = setup(profile);
        const runtime = new sdk.Runtime(bytes(metadataFixture.hex), 1, 1);
        try {
            const parts = runtime.payloadParts(
                new Uint8Array([0]),
                9007199254740993n,
                '0',
                hexToU8a(network.genesisHash),
                new Uint8Array(32),
                new Uint8Array(),
            );
            for (const length of [255, 256, 257]) {
                const call = new Uint8Array(length - parts.length).fill(91);
                const request: SignPayloadRequest = {
                    id: 'client-id',
                    address,
                    blockHash: `0x${'00'.repeat(32)}`,
                    blockNumber: '0x01',
                    era: '0x00',
                    genesisHash: network.genesisHash,
                    method: `0x${Buffer.from(call).toString('hex')}`,
                    nonce: '9007199254740993',
                    tip: '0',
                    specVersion: 1,
                    transactionVersion: 1,
                    version: 4,
                    withSignedTransaction: true,
                    metadataRpc: `0x${metadataFixture.hex}`,
                };
                const result = await adapter.signPayload(request, network);
                expect(result.id).toBe('client-id');
                expect(result.signatureFormat).toBe(CRYPTO_PROFILES[profile].authorization);
                expect(result.signedTransaction).toMatch(/^0x/);
                expect(
                    sdk.verifyAuthorization(
                        row.code,
                        bytes(row.descriptor),
                        BigInt(row.generation),
                        bytes(row.currentCommitment),
                        u8aConcat(call, parts),
                        hexToU8a(result.signature),
                    ),
                ).toBe(true);
            }
        } finally {
            runtime.free();
        }
    });
    it.each(profiles)('%s follows the SDK arbitrary-message contract', async (profile) => {
        const { adapter, address, row, context } = setup(profile);
        const request = { id: 0, address, data: 'canonical message', type: 'bytes' as const };
        if (CRYPTO_PROFILES[profile].message === null) {
            const resolver = vi.fn();
            const resolving = new SoftwareSignerAdapter(
                { cryptoType: profile } as VaultAccount,
                undefined,
                undefined,
                resolver,
            );
            await expect(resolving.signRaw(request, network)).rejects.toThrow(
                'arbitrary message signing is not supported',
            );
            expect(resolver).not.toHaveBeenCalled();
            await expect(adapter.signRaw(request, network)).rejects.toThrow(
                'arbitrary message signing is not supported',
            );
            expect(context.loadSecret).not.toHaveBeenCalled();
            await withCryptoKey(
                profile,
                { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
                context.generation,
                (key) =>
                    expect(() => key.signMessage(bytes(row.message.payload))).toThrow(
                        'arbitrary message signing is not supported',
                    ),
            );
            return;
        }
        const result = await adapter.signRaw(request, network);
        expect(typeof result).toBe('object');
        if (typeof result === 'string') throw new Error('expected versioned result');
        expect(result).toMatchObject({
            id: 0,
            genesisHash: network.genesisHash,
            signatureFormat: CRYPTO_PROFILES[profile].message,
        });
        const args = [row.code, bytes(row.descriptor), bytes(row.message.payload)] as const;
        expect(sdk.verifyMessage(...args, hexToU8a(result.signature))).toBe(true);
        expect(sdk.verifyMessage(...args, bytes(row.message.proof!))).toBe(true);
        const wrongPayload = bytes(row.message.payload);
        wrongPayload[0] ^= 1;
        expect(sdk.verifyMessage(row.code, args[1], wrongPayload, hexToU8a(result.signature))).toBe(false);
        expect(sdk.verifyMessage(...args, hexToU8a(result.signature).slice(1))).toBe(false);
        expect(publicRawSignResult('preserved', result)).toMatchObject({ ...result, id: 'preserved' });
    });
    it('rejects unsupported requests before deriving any key', async () => {
        const { context, adapter, address } = setup('mldsa65-fixed');
        await expect(
            adapter.signPayload({ withSignedTransaction: false } as SignPayloadRequest, network),
        ).rejects.toThrow('withSignedTransaction');
        await expect(adapter.signRaw({ address, data: 'message', type: 'bytes' }, network)).rejects.toThrow(
            'arbitrary message signing is not supported',
        );
        expect(context.loadSecret).not.toHaveBeenCalled();
        expect(publicRawSignResult(7, '0x1234')).toEqual({ id: 7, signature: '0x1234' });
    });
    it('rejects stale identity, wrong network and late delivery after lock', async () => {
        const { adapter, context, address } = setup('ed25519-hashed');
        const request = { address, data: 'message', type: 'bytes' as const };
        await expect(adapter.signRaw(request, { ...network, genesisHash: '0x1234' })).rejects.toThrow(
            'Network mismatch',
        );
        context.currentCommitment.fill(0);
        await expect(adapter.signRaw(request, network)).rejects.toThrow('authority mismatch');
        const active = setup('ed25519-hashed');
        const secret = new Uint8Array(32).fill(41);
        active.context.loadSecret = () => ({ kind: 'seed', bytes: secret });
        active.context.assertActive = vi
            .fn()
            .mockImplementationOnce(() => {})
            .mockImplementationOnce(() => {})
            .mockImplementation(() => {
                throw new Error('Vault locked.');
            });
        await expect(active.adapter.signRaw({ ...request, address: active.address }, network)).rejects.toThrow(
            'Vault locked',
        );
        expect(secret.every((value) => value === 0)).toBe(true);
    });
});
