/** Whatever signs, the bytes end with the digest of the metadata that laid them out, on the real runtime 602. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { deriveDevKeyPair, signPayloadWithKey } from '../../domain/accounts';
import { bytesToSign } from '../../domain/signed-payload';
import { type CryptoProfile, loadCryptoSdk, readCryptoIdentity, withCryptoKey } from '../../platform/subtensor-crypto';
import { CONTRADICTORY_NODE_ERROR } from '../../shared/tx-messages';
import type { NetworkConfig, SignPayloadRequest } from '../../shared/types';
import type { ChainHandle } from '../chain';

const node = vi.hoisted(() => ({ metadataHex: '' }));
vi.mock('../chain', async (original) => ({
    ...(await original<typeof import('../chain')>()),
    getChainHandle: vi.fn(
        async () =>
            ({
                specVersion: 602,
                getMetadataHex: () => node.metadataHex,
                getMetadataAtBlock: async () => node.metadataHex,
            }) as unknown as ChainHandle,
    ),
}));

import { computeMetadataHash } from '../../domain/metadata-hash';
import { createLedgerSigningPayload } from '../ledger/signing';
import { QrSignerAdapter } from '../qr-signer/adapter';
import { signSubtensorPayload } from './subtensor';

const REAL = new Uint8Array(gunzipSync(readFileSync(new URL('./__fixtures__/runtime-602.scale.gz', import.meta.url))));
type Extension = { identifier: string };

/** The same runtime, were it to sign other extensions. */
function withExtensions(change: (extensions: Extension[]) => Extension[]): Uint8Array {
    const decoded = codec.dec(REAL);
    const { extrinsic } = decoded.metadata.value as { extrinsic: { signedExtensions: Extension[] } };
    extrinsic.signedExtensions = change(extrinsic.signedExtensions);
    return codec.enc(decoded);
}
const isDigest = ({ identifier }: Extension) => identifier === 'CheckMetadataHash';
const others = (extensions: Extension[]) => extensions.filter((extension) => !isDigest(extension));

const network: NetworkConfig = {
    name: 'fixture',
    chainId: 'fixture',
    rpcEndpoint: 'ws://fixture.invalid',
    genesisHash: `0x${'16'.repeat(32)}`,
};
const PROFILE: CryptoProfile = 'mldsa65-fixed';
const seed = () => new Uint8Array(32).fill(41);

/** A payload as the wallet makes it: it names the digest of the metadata that the node gave. */
function requestOn(metadata: Uint8Array, address: string): SignPayloadRequest {
    node.metadataHex = toHex(metadata);
    return {
        address,
        blockHash: `0x${'22'.repeat(32)}`,
        blockNumber: '0x64',
        era: '0x4502',
        genesisHash: network.genesisHash,
        method: '0x000008aabb',
        nonce: '0x7',
        specVersion: '0x25a',
        tip: '0x0',
        transactionVersion: '0x3',
        signedExtensions: [],
        version: 4,
        mode: 1,
        metadataHash: computeMetadataHash(node.metadataHex),
        metadataRpc: node.metadataHex,
        withSignedTransaction: true,
    };
}

const alice = deriveDevKeyPair('alice');
const SIGNERS: [string, (metadata: Uint8Array) => Promise<unknown>][] = [
    ['a key of the wallet', (metadata) => signPayloadWithKey(alice, requestOn(metadata, alice.address), network)],
    [
        'a post-quantum key',
        async (metadata) => {
            const identity = await withCryptoKey(PROFILE, { kind: 'seed', bytes: seed() }, 0n, readCryptoIdentity);
            const context = {
                profile: PROFILE,
                ...identity,
                generation: 0n,
                genesisHash: network.genesisHash as `0x${string}`,
                loadSecret: () => ({ kind: 'seed' as const, bytes: seed() }),
                assertActive: () => {},
            };
            return signSubtensorPayload(context, requestOn(metadata, encodeAddress(identity.accountId, 42)), network);
        },
    ],
    [
        'a Ledger',
        async (metadata) => {
            const request = requestOn(metadata, alice.address);
            return createLedgerSigningPayload({ ...request, metadataBytesHex: request.metadataRpc }, network);
        },
    ],
    [
        'Polkadot Vault',
        async (metadata) => {
            const adapter = new QrSignerAdapter('sr25519');
            const signing = adapter.signPayload(requestOn(metadata, alice.address), network);
            await adapter.payloadReady;
            adapter.submitSignature(`0x01${'00'.repeat(64)}`);
            return signing;
        },
    ],
];

beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
});

describe.each(SIGNERS)('%s', (_, sign) => {
    it('signs with the digest of the metadata', async () => {
        await expect(sign(REAL)).resolves.toBeTruthy();
    });

    it('signs nothing when something else is signed after it', async () => {
        const digestFirst = withExtensions((all) => [...all.filter(isDigest), ...others(all)]);
        await expect(sign(digestFirst)).rejects.toThrow(CONTRADICTORY_NODE_ERROR);
    });

    it('signs nothing when the runtime leaves it out', async () => {
        await expect(sign(withExtensions(others))).rejects.toThrow();
    });
});

describe('a request, whatever the node gives once it is made', () => {
    const REORDERED = toHex(withExtensions((all) => [...others(all).reverse(), ...all.filter(isDigest)]));
    const asked = () => {
        const request = requestOn(REAL, alice.address);
        const { bytes } = bytesToSign(node.metadataHex, request);
        const plain = { ...request, mode: 0, metadataHash: null };
        const [laidOut, otherwise] = [node.metadataHex, REORDERED].map((hex) => toHex(bytesToSign(hex, plain).bytes));
        expect(otherwise).not.toBe(laidOut);
        return { request, bytes };
    };

    it('is laid out for a Ledger by its own metadata', async () => {
        const { request, bytes } = asked();
        node.metadataHex = REORDERED;
        const { payloadToSign } = await createLedgerSigningPayload(
            { ...request, metadataBytesHex: request.metadataRpc },
            network,
        );
        expect(toHex(payloadToSign)).toBe(toHex(bytes));
    });

    it('is laid out, named and proved for Polkadot Vault by its own metadata', async () => {
        const { request } = asked();
        const codeOf = async (metadataHex: string) => {
            const adapter = new QrSignerAdapter('sr25519');
            node.metadataHex = metadataHex;
            const signing = adapter.signPayload({ ...request, mode: 0, metadataHash: null }, network);
            await adapter.payloadReady;
            await adapter.regeneratePayload(true);
            const code = toHex(adapter.pendingUosPayload!);
            adapter.submitSignature(`0x01${'00'.repeat(64)}`);
            const { signedMode } = await signing;
            expect(signedMode).toEqual({ mode: 1, metadataHash: request.metadataHash });
            return code;
        };
        const code = await codeOf(request.metadataRpc!);
        expect(await codeOf(REORDERED)).toBe(code);
    });
});
