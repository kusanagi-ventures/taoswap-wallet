import { gunzipSync } from 'node:zlib';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex } from '@polkadot-api/utils';
import { parseMetadataHex } from '../metadata';
import { buildCall } from '../call';
import { verifyInnerTransaction } from '../../mev-verify';
import { verifyRecipientRegistration } from '../recipient-registration';
import type { ChainHandle } from '../types';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fromHex } from '@polkadot-api/utils';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { decodeExtrinsicSigner } from '../authorization';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    withCryptoKey,
    decodeReceivingAddress,
    type CryptoProfile,
} from '../../../platform/subtensor-crypto';
import metadata from '../../../platform/subtensor-crypto/__fixtures__/metadata.json';
import transactions from '../../../platform/subtensor-crypto/__fixtures__/native-transactions.json';
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
});
describe('canonical included signer decoding', () => {
    it.each([
        ['mldsa65-rotating', 4, [0n, 1n]],
        ['mldsa65-fixed', 5, [0n]],
        ['falcon512-rotating', 6, [0n, 1n]],
        ['falcon512-fixed', 7, [0n]],
        ['falcon1024-rotating', 8, [0n, 1n]],
        ['falcon1024-fixed', 9, [0n]],
    ] as const)('decodes %s from its wire algorithm, not its generation', async (profile, algorithm, generations) => {
        // Upstream SignerAddress prefix: AccountId [u8; 32], version u8, algorithm u8, generation u64 LE.
        const algorithmOffset = 33;
        const generationOffset = 34;
        for (const generation of generations) {
            const { accountId, proof } = await withCryptoKey(
                profile,
                { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
                generation,
                (key) => ({ accountId: key.accountId, proof: key.signAuthorization(new Uint8Array([1, 2, 3])) }),
            );
            expect(proof[algorithmOffset]).toBe(algorithm);
            expect(await decodeExtrinsicSigner({ type: 'signed', address: { type: 'Raw', value: proof } })).toEqual({
                address: encodeAddress(accountId, 42),
                profile,
                generation,
            });
            if (CRYPTO_PROFILES[profile].mode === 'fixed') {
                const invalid = proof.slice();
                new DataView(invalid.buffer, invalid.byteOffset, invalid.byteLength).setBigUint64(
                    generationOffset,
                    1n,
                    true,
                );
                await expect(
                    decodeExtrinsicSigner({ type: 'signed', address: { type: 'Raw', value: invalid } }),
                ).rejects.toThrow('fixed generation must be zero');
            }
        }
    });
    // Native vectors carry valid SDK signatures for every profile, including generations above 2^53.
    it.each(transactions.filter((row) => row.era === '00'))(
        'decodes native profile $code and generation $generation',
        async (row) => {
            const decoded = getExtrinsicDecoder(fromHex(metadata.hex))(fromHex(row.signedTransaction));
            const signer = await decodeExtrinsicSigner(decoded);
            expect(signer?.profile).toBe(
                Object.keys(CRYPTO_PROFILES).find(
                    (profile) => CRYPTO_PROFILES[profile as keyof typeof CRYPTO_PROFILES].code === row.code,
                ),
            );
            expect(signer?.generation).toBe(BigInt(row.generation));
            expect(decodeAddress(signer!.address)).toEqual(fromHex(row.accountId));
        },
    );
    it.each(Object.keys(CRYPTO_PROFILES) as CryptoProfile[])(
        'binds a mortal runtime487 register receipt to included %s signer and finalized recipient',
        async (profile) => {
            const metadataHex = toHex(
                gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-487.scale.gz', import.meta.url))),
            );
            const parsed = parseMetadataHex(metadataHex);
            const receiving = await withCryptoKey(
                'ed25519-hashed',
                { kind: 'seed', bytes: new Uint8Array(32).fill(42) },
                0n,
                (key) => key.receivingAddress,
            );
            const receiver = await decodeReceivingAddress(receiving);
            const recipientAddress = encodeAddress(receiver.accountId, 42);
            const call = buildCall(parsed, 'HashedAccounts', 'register', {
                descriptor: {
                    ...receiver.registrationDescriptor,
                    value: {
                        ...receiver.registrationDescriptor.value,
                        initial_commitment: toHex(receiver.registrationDescriptor.value.initial_commitment),
                    },
                },
            });
            const genesisHash = `0x${'16'.repeat(32)}`,
                blockHash = `0x${'21'.repeat(32)}`;
            const generation = CRYPTO_PROFILES[profile].mode === 'fixed' ? 0n : 1n;
            const signed = await withCryptoKey(
                profile,
                { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
                generation,
                (key, sdk) => {
                    const runtime = new sdk.Runtime(fromHex(metadataHex), 487, 1);
                    try {
                        const era = new Uint8Array([0xa5, 0]);
                        const extra = runtime.payloadParts(
                            era,
                            7n,
                            '0',
                            fromHex(genesisHash),
                            fromHex(blockHash),
                            new Uint8Array(),
                        );
                        const proof = key.signAuthorization(new Uint8Array([...call, ...extra]));
                        return {
                            bytes: runtime.signedExtrinsic(
                                call,
                                key.accountId,
                                proof,
                                CRYPTO_PROFILES[profile].code,
                                era,
                                7n,
                                '0',
                                fromHex(genesisHash),
                                fromHex(blockHash),
                                new Uint8Array(),
                            ),
                            address: encodeAddress(key.accountId, 42),
                        };
                    } finally {
                        runtime.free();
                    }
                },
            );
            const raw = toHex(
                new Uint8Array([
                    ...receiver.descriptor,
                    ...new Uint8Array(8),
                    ...receiver.registrationDescriptor.value.initial_commitment,
                ]),
            );
            const chain = {
                request: async (method: string, params: unknown[]) => {
                    if (method === 'chain_getBlock')
                        return { block: { extrinsics: [toHex(signed.bytes)], header: { number: '10' } } };
                    if (method === 'chain_getFinalizedHead') return blockHash;
                    if (method === 'chain_getHeader') return { number: '10' };
                    if (method === 'chain_getBlockHash') return params[0] === 0 ? genesisHash : blockHash;
                    if (method === 'state_getRuntimeVersion') return { specVersion: 487, transactionVersion: 1 };
                    if (method === 'state_getStorage') return raw;
                    throw new Error(`Unexpected RPC ${method}`);
                },
                getBlockEvents: async () => [
                    {
                        phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 },
                        event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } },
                    },
                    {
                        phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 },
                        event: {
                            section: 'hashedAccounts',
                            method: 'Registered',
                            data: { account: recipientAddress, sponsor: signed.address, deposit: 500n, length: 3 },
                        },
                    },
                ],
                getMetadataAtBlock: async () => metadataHex,
                getStorage: async () => true,
                buildStorageKey: () => 'record',
                buildCall: (pallet: string, method: string, args: unknown) => buildCall(parsed, pallet, method, args),
            } as unknown as ChainHandle;
            const hash = toHex(blake2b(signed.bytes, { dkLen: 32 }));
            const receipt = await verifyInnerTransaction(chain, blockHash, hash, true);
            expect(receipt.dispatchOutcome).toBe('success');
            const network = { genesisHash, rpcEndpoint: 'ws://fixture.invalid' };
            expect(
                await verifyRecipientRegistration(
                    chain,
                    network,
                    { recipient: receiving, sponsorAddress: signed.address, depositRao: '500' },
                    receipt,
                ),
            ).toEqual({ key: 'accounts:recipientRegistration.finality' });
            await expect(
                verifyRecipientRegistration(
                    chain,
                    network,
                    {
                        recipient: receiving,
                        sponsorAddress: encodeAddress(new Uint8Array(32).fill(3), 42),
                        depositRao: '500',
                    },
                    receipt,
                ),
            ).rejects.toThrow();
        },
    );
    it('preserves legacy Id carriers and never infers a new profile from SS58', async () => {
        const account = new Uint8Array(32).fill(3),
            address = encodeAddress(account, 42);
        for (const carrier of [address, account, { type: 'Id', value: address }, { type: 'Id', value: account }])
            expect(await decodeExtrinsicSigner({ type: 'signed', address: carrier })).toEqual({ address });
        expect(await decodeExtrinsicSigner({ type: 'bare' })).toBeUndefined();
    });
    it.each([new Uint8Array(), new Uint8Array(32), new Uint8Array(106), new Uint8Array(5367)])(
        'rejects malformed Raw carriers instead of displaying their prefix as an account',
        async (value) => {
            await expect(
                decodeExtrinsicSigner({ type: 'signed', address: { type: 'Raw', value } }),
            ).rejects.toBeDefined();
        },
    );
    it('rejects unknown MultiAddress variants and invalid SS58', async () => {
        await expect(decodeExtrinsicSigner({ type: 'signed', address: { type: 'Index', value: 1 } })).rejects.toThrow();
        await expect(decodeExtrinsicSigner({ type: 'signed', address: 'invalid' })).rejects.toThrow();
    });
});
