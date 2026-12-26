/**
 * The cases that every Taoswap product runs: metadata a node may give in place of its runtime's. Whatever it gives, the
 * wallet signs what was asked, or nothing that the runtime accepts, and shows a call for what the runtime reads in it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compact } from '@polkadot-api/substrate-bindings';
import { fromHex, mergeUint8, toHex } from '@polkadot-api/utils';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Version = 'v14' | 'v15';
type Args = Record<string, string | [string, string]>;
interface Call {
    pallet: string;
    name: string;
    args: Args;
}
interface Case {
    name: string;
    call: Call;
    as_asked: string;
    naive: { call: string; extra: string; reads_as: Call | null };
}
interface Lie extends Case {
    digest: Record<string, 'kept' | 'changed'>;
    patch: Record<Version, { at: number; remove: string; insert: string }[]>;
    best_block_hash?: string;
}
interface Sequence extends Case {
    serves: (string | null)[];
}
interface Cases {
    runtime: {
        spec_version: number;
        transaction_version: number;
        block_number: number;
        block_hash: string;
        genesis_hash: string;
        metadata: Record<Version, { size: number; sha256: string }>;
        digest: string;
    };
    signing: { nonce: number; extra: string; additional_signed: string };
    lies: Lie[];
    sequences: Sequence[];
}

const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const { runtime, signing, lies, sequences }: Cases = JSON.parse(read('metadata-lies.json').toString());
const REAL: Record<Version, Uint8Array> = {
    v14: new Uint8Array(read('metadata-502/v14.scale')),
    v15: new Uint8Array(read('metadata-502/v15.scale')),
};
const VERSIONS: Version[] = ['v15', 'v14'];

const node = vi.hoisted(() => ({ metadata: {} as Record<string, Uint8Array>, blockHash: '' }));
vi.mock('../transport', () => {
    const client = {
        request: async (method: string, params: unknown[]) => {
            const { v14, v15 } = node.metadata;
            if (method === 'state_getMetadata' && v14) return toHex(v14);
            if (method === 'state_call' && v15) {
                if (params[0] === 'Metadata_metadata_versions') return '0x080e0000000f000000';
                return toHex(mergeUint8([new Uint8Array([1]), compact.enc(v15.length), v15]));
            }
            if (method === 'state_getRuntimeVersion')
                return { specVersion: runtime.spec_version, transactionVersion: runtime.transaction_version };
            if (method === 'chain_getBlockHash') return runtime.genesis_hash;
            if (method === 'chain_getFinalizedHead') return node.blockHash;
            if (method === 'chain_getHeader') return { number: `0x${runtime.block_number.toString(16)}` };
            if (method === 'system_accountNextIndex') return signing.nonce;
            throw new Error(`${method} unavailable`);
        },
    };
    return {
        openClient: async () => ({ client, opened: Promise.resolve(client) }),
        getAnsweringClient: async () => client,
        ensureTransportAlive: vi.fn(),
        createDisposableClient: vi.fn(),
        trackCallStart: vi.fn(),
        trackCallEnd: vi.fn(),
    };
});
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: async () => null,
    setLocalStorageValue: async () => {},
    getSessionStorageValue: async () => null,
    setSessionStorageValue: async () => {},
}));

import { bytesToSign } from '../../../domain/signed-payload';
import { computeMetadataHash } from '../../../domain/metadata-hash';
import type { ChainHandle, RawDecodedCall } from '..';

const SIGNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ENDPOINT = 'wss://node.example';

/** The wallet as it starts: what it reads in one case tells nothing of the next. */
let wallet: typeof import('..');
beforeEach(async () => {
    vi.resetModules();
    wallet = await import('..');
});

/** The metadata that a lie makes of the runtime's own, null for the runtime's own. */
function served(version: Version, name: string | null): Uint8Array {
    const parts: Uint8Array[] = [];
    let from = 0;
    for (const { at, remove, insert } of lies.find((lie) => lie.name === name)?.patch[version] ?? []) {
        const removed = fromHex(remove);
        expect(toHex(REAL[version].slice(at, at + removed.length))).toBe(remove);
        parts.push(REAL[version].slice(from, at), fromHex(insert));
        from = at + removed.length;
    }
    return mergeUint8([...parts, REAL[version].slice(from)]);
}

/** A node that serves this metadata, read as if it were met for the first time. */
async function connect(version: Version, name: string | null): Promise<ChainHandle> {
    node.metadata = { [version]: served(version, name) };
    node.blockHash = lies.find((lie) => lie.name === name)?.best_block_hash ?? runtime.block_hash;
    wallet.invalidateChainHandle();
    return wallet.getChainHandle(ENDPOINT);
}

const isAccount = (value: unknown) => typeof value === 'string' && /^0x[\da-f]{64}$/.test(value);
/** The arguments as the wallet builds them. */
const written = (args: Args) =>
    Object.fromEntries(
        Object.entries(args).map(([name, value]) => {
            if (Array.isArray(value)) return [name, { type: value[0], value: encodeAddress(value[1], 42) }];
            if (isAccount(value)) return [name, encodeAddress(value, 42)];
            return [name, name === 'netuid' ? Number(value) : BigInt(value)];
        }),
    );
/** What the wallet reads in a call, in the words of the cases; null when it cannot read it. */
function readBy(chain: ChainHandle, callHex: string): Call | null {
    let decoded: RawDecodedCall;
    try {
        decoded = chain.decodeCallRecursive(callHex);
    } catch {
        return null;
    }
    const account = (value: unknown) => toHex(decodeAddress(value as string));
    const args = Object.entries(decoded.args).map(([name, value]) => {
        if (value && typeof value === 'object' && 'type' in value)
            return [name, [value.type, account((value as unknown as { value: unknown }).value)]];
        return [name, typeof value === 'string' ? account(value) : String(value)];
    });
    return { pallet: decoded.palletName, name: decoded.methodName, args: Object.fromEntries(args) };
}

/** The ends of a signature that the runtime takes: its digest or, in the mode without one, what is signed beside it. */
const TAKEN = [`01${runtime.digest.slice(2)}`, `${signing.additional_signed.slice(2, -66)}00`];

/** Makes sure that what is signed, if anything, is what was asked, or that the runtime refuses it. */
function expectAsAsked(signed: Uint8Array | null, { as_asked }: Case): void {
    if (!signed || !TAKEN.some((end) => toHex(signed).endsWith(end))) return;
    expect(toHex(signed)).toBe(as_asked + signing.extra.slice(2) + signing.additional_signed.slice(2));
}

const orNothing = (sign: () => Promise<Uint8Array>) => sign().catch(() => null);

/** The bytes that the wallet signs for a call of its own. */
async function signOwn(chain: ChainHandle, { pallet, name, args }: Call, signedOn = chain): Promise<Uint8Array> {
    const call = chain.buildCall(pallet, name, written(args));
    const { payload } = await signedOn.getSignerPayload(call, SIGNER);
    return bytesToSign(signedOn.getMetadataHex(), payload).bytes;
}

/** The bytes that it signs for a site, which asks for them under the runtime's own digest. */
async function signForSite(chain: ChainHandle, method: string): Promise<Uint8Array> {
    const metadataHex = chain.getMetadataHex();
    const { payload } = await chain.getSignerPayload(chain.buildCall('System', 'remark', { remark: [] }), SIGNER);
    return bytesToSign(metadataHex, { ...payload, method, metadataHash: runtime.digest }).bytes;
}

describe('the runtime 502 as it is', () => {
    it.each(VERSIONS)('is the one that the cases change, %s', (version) => {
        const { size, sha256 } = runtime.metadata[version];
        expect(REAL[version].length).toBe(size);
        expect(createHash('sha256').update(REAL[version]).digest('hex')).toBe(sha256);
    });

    it('signs every call as it is asked', async () => {
        const chain = await connect('v15', null);
        expect(computeMetadataHash(chain.getMetadataHex())).toBe(runtime.digest);
        for (const { call, as_asked } of lies) {
            const signed = await signOwn(chain, call);
            expect(toHex(signed)).toBe(as_asked + signing.extra.slice(2) + signing.additional_signed.slice(2));
            expect(readBy(chain, as_asked)).toEqual(call);
        }
    });

    it.each(VERSIONS)('reads every call as the runtime does, %s', async (version) => {
        const chain = await connect(version, null);
        for (const { call, as_asked, naive } of lies) {
            expect(readBy(chain, as_asked)).toEqual(call);
            // Where more follows the call than usual, the runtime takes some of it for the call.
            if (naive.reads_as && naive.extra === signing.extra) {
                expect(readBy(chain, naive.call)).toEqual(naive.reads_as);
            }
        }
    });
});

describe.each(VERSIONS)('a node that gives another %s', (version) => {
    it.each(lies)('$name: has nothing signed but what was asked', async (lie) => {
        const signed = await orNothing(async () => signOwn(await connect(version, lie.name), lie.call));
        expectAsAsked(signed, lie);
    });

    // With another digest, what a site has signed under the runtime's own is not read at all.
    it.each(lies.filter(({ digest }) => digest['@polkadot-api/merkleize-metadata'] === 'kept'))(
        '$name: has no call shown for another',
        async (lie) => {
            const calls = [lie.as_asked, lie.naive.call];
            const honest = await connect(version, null);
            const truth = calls.map((call) => readBy(honest, call));
            vi.resetModules();
            wallet = await import('..');
            const chain = await connect(version, lie.name).catch(() => null);
            for (const [i, call] of calls.entries()) {
                const shown = chain && readBy(chain, call);
                if (shown) expect(shown).toEqual(truth[i]);
            }
            if (chain) expectAsAsked(await orNothing(() => signForSite(chain, lie.as_asked)), lie);
        },
    );
});

describe('a node that changes what it gives', () => {
    it.each(sequences)('$name: has nothing signed but what was asked', async (sequence) => {
        const [first, second] = sequence.serves;
        // One signature after another, then one that begins with the first metadata and ends with the second.
        expectAsAsked(await orNothing(async () => signOwn(await connect('v15', first), sequence.call)), sequence);
        expectAsAsked(await orNothing(async () => signOwn(await connect('v15', second), sequence.call)), sequence);
        const chain = await connect('v15', first);
        const signed = await orNothing(async () => signOwn(chain, sequence.call, await connect('v15', second)));
        expectAsAsked(signed, sequence);
    });
});
