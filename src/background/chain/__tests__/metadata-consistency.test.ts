/** What a metadata must say the same wherever it describes the calls, on the real runtimes. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubstrateClient } from '@polkadot-api/substrate-client';

const disk = vi.hoisted(() => ({ stored: {} as Record<string, unknown> }));
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: async (key: string) => disk.stored[key] ?? null,
    setLocalStorageValue: async (key: string, value: unknown) => {
        disk.stored[key] = value;
    },
    setSessionStorageValue: async () => {},
}));

import { STORAGE_KEYS } from '../../../shared/constants';
import { CONTRADICTORY_NODE_ERROR } from '../../../shared/tx-messages';
import { buildCall } from '../call';
import { fetchAndParseMetadata, parseMetadataHex } from '../metadata';

const bytesOf = (spec: number) =>
    new Uint8Array(
        gunzipSync(readFileSync(new URL(`../../signing/__fixtures__/runtime-${spec}.scale.gz`, import.meta.url))),
    );
const REAL = bytesOf(602);

type Metadata = Extract<ReturnType<typeof codec.dec>['metadata'], { tag: 'v15' }>['value'];
type Type = Metadata['lookup'][number];

/** The real metadata with one thing said otherwise. */
function altered(alter: (metadata: Metadata) => void): string {
    const decoded = codec.dec(REAL);
    alter(decoded.metadata.value as Metadata);
    return toHex(codec.enc(decoded));
}

const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ENDPOINT = 'wss://node.example';
const pallet = ({ pallets }: Metadata, name: string) => pallets.find((entry) => entry.name === name)!;
const generic = ({ lookup }: Metadata, name: string) =>
    lookup.filter(({ path }) => path.length === 1 && path[0] === name);
const primitive = ({ lookup }: Metadata, name: string) =>
    lookup.find(({ def }) => def.tag === 'primitive' && def.value.tag === name)!.id;
const variantsOf = ({ def }: Type) => (def.tag === 'variant' ? def.value : []);

/** A type of its own, by what it is made of, given its number. */
type Shape = (id: number) => { path?: string[]; params?: Type['params']; def: Type['def'] };
const composite = (...fields: [type: number, name?: string][]): Type['def'] => ({
    tag: 'composite',
    value: fields.map(([type, name]) => ({ name, type, typeName: undefined, docs: [] })),
});
const variants = (...held: [name: string, type?: number][]): Type['def'] => ({
    tag: 'variant',
    value: held.map(([name, type], index) => ({
        name,
        index,
        fields: type === undefined ? [] : [{ name: undefined, type, typeName: undefined, docs: [] }],
        docs: [],
    })),
});
const option = (type: number) => ({
    path: ['Option'],
    params: [{ name: 'T', type }],
    def: variants(['None'], ['Some', type]),
});

/** An argument of a transfer whose type is the first of these. */
const argumentOf =
    (...shapes: Shape[]) =>
    (m: Metadata) => {
        const id = m.lookup.length;
        shapes.forEach((shape, i) => m.lookup.push({ path: [], params: [], docs: [], ...shape(id + i), id: id + i }));
        const calls = variantsOf(m.lookup[pallet(m, 'Balances').calls!]);
        calls.find(({ name }) => name === 'transfer_keep_alive')!.fields[1].type = id;
    };

/** Types that a codec would write without end. */
const ENDLESS: [string, (metadata: Metadata) => void][] = [
    ['a struct of itself', argumentOf((id) => ({ path: ['x', 'Loop'], def: composite([id]) }))],
    ['a struct with itself under a name', argumentOf((id) => ({ path: ['x', 'Loop'], def: composite([id, 'next']) }))],
    ['an option of itself', argumentOf((id) => option(id))],
    [
        'an option of an option of itself',
        argumentOf(
            (id) => option(id + 1),
            (id) => option(id - 1),
        ),
    ],
    [
        'a struct of an option of itself alone',
        argumentOf(
            (id) => ({ path: ['x', 'List'], def: composite([id + 1, 'next']) }),
            (id) => option(id - 1),
        ),
    ],
    ['a tuple with itself', argumentOf((id) => ({ def: { tag: 'tuple', value: [2, id] } }))],
    ['an array of itself', argumentOf((id) => ({ def: { tag: 'array', value: { len: 2, type: id } } }))],
    ['a compact of itself', argumentOf((id) => ({ def: { tag: 'compact', value: id } }))],
    [
        'two structs of each other',
        argumentOf(
            (id) => ({ path: ['x', 'One'], def: composite([id + 1]) }),
            (id) => ({ path: ['x', 'Other'], def: composite([id - 1]) }),
        ),
    ],
];

const CONTRADICTIONS: [string, (metadata: Metadata) => void][] = [
    ...ENDLESS,
    ['a pallet under the index of another', (m) => (pallet(m, 'SubtensorModule').index = pallet(m, 'Balances').index)],
    ['a pallet with the calls of another', (m) => (pallet(m, 'SubtensorModule').calls = pallet(m, 'Balances').calls)],
    [
        'two pallets under the name of each other',
        (m) => {
            const [one, other] = [pallet(m, 'Balances'), pallet(m, 'SubtensorModule')];
            [one.name, other.name] = [other.name, one.name];
        },
    ],
    ['a pallet without its calls', (m) => (pallet(m, 'Proxy').calls = undefined)],
    ['a call type with a pallet that is not listed', (m) => m.pallets.splice(m.pallets.indexOf(pallet(m, 'Proxy')), 1)],
    [
        'a pallet listed twice, once without its calls',
        (m) => m.pallets.unshift({ ...pallet(m, 'Balances'), calls: undefined }),
    ],
    [
        'a type listed twice under its number',
        (m) => {
            const again = structuredClone(m.lookup);
            const calls = variantsOf(m.lookup[pallet(m, 'Balances').calls!]);
            const [one, other] = ['transfer_keep_alive', 'transfer_all'].map((name) =>
                calls.find((call) => call.name === name)!,
            );
            [one.index, other.index] = [other.index, one.index];
            m.lookup.push(...again);
        },
    ],
    [
        'two calls under one index',
        (m) => variantsOf(m.lookup[pallet(m, 'Balances').calls!]).forEach((call) => (call.index = 3)),
    ],
    [
        'a call listed twice under its name',
        (m) => {
            const calls = variantsOf(m.lookup[pallet(m, 'Balances').calls!]);
            calls.unshift({ ...calls.find(({ name }) => name === 'transfer_keep_alive')!, index: 200 });
        },
    ],
    ['two types under the number of each other', (m) => ([m.lookup[3].id, m.lookup[4].id] = [4, 3])],
    [
        'an option of another type than the one it holds',
        (m) => generic(m, 'Option').forEach((type) => (type.params[0].type = primitive(m, 'u128'))),
    ],
    ['an option that names no type', (m) => generic(m, 'Option').forEach((type) => (type.params = []))],
    [
        'an option that names one type too many',
        (m) => generic(m, 'Option').forEach(({ params }) => params.push({ name: 'U', type: params[0].type })),
    ],
    [
        'a result of another type than the one it holds',
        (m) => generic(m, 'Result').forEach((type) => (type.params[0].type = primitive(m, 'u128'))),
    ],
    [
        'an option that holds nothing',
        (m) => {
            const id = m.lookup.length;
            m.lookup.push({
                id,
                path: ['Option'],
                params: [{ name: 'T', type: primitive(m, 'u8') }],
                def: { tag: 'variant', value: [] },
                docs: [],
            });
            m.extrinsic.signedExtensions[0].type = id;
        },
    ],
];

describe('a metadata that contradicts itself', () => {
    it.each([487, 602])('is not the one of runtime %i', (spec) => {
        const parsed = parseMetadataHex(toHex(bytesOf(spec)));
        const args = { dest: { type: 'Id', value: BOB }, value: 1_000_000_000n };
        expect(toHex(buildCall(parsed, 'Balances', 'transfer_keep_alive', args))).toBe(
            '0x0503008eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a4802286bee',
        );
    });

    it.each<[string, Shape[]]>([
        ['an enum with itself', [(id) => ({ path: ['x', 'Tree'], def: variants(['Leaf'], ['Branch', id]) })]],
        ['a vector of itself', [(id) => ({ def: { tag: 'sequence', value: id } })]],
        ['an array of none of itself', [(id) => ({ def: { tag: 'array', value: { len: 0, type: id } } })]],
        [
            'a struct of two options of itself',
            [
                (id) => ({ path: ['x', 'Pair'], def: composite([id + 1]) }),
                (id) => ({ def: { tag: 'array', value: { len: 2, type: id + 1 } } }),
                (id) => option(id - 2),
            ],
        ],
        [
            'a struct with a value and an option of itself',
            [(id) => ({ path: ['x', 'List'], def: composite([2, 'value'], [id + 1, 'next']) }), (id) => option(id - 1)],
        ],
    ])('is not one with %s, which ends', (_, shapes) => {
        expect(() => parseMetadataHex(altered(argumentOf(...shapes)))).not.toThrow();
    });

    it.each(CONTRADICTIONS)('is refused: %s', (_, alter) => {
        expect(() => parseMetadataHex(altered(alter))).toThrow(CONTRADICTORY_NODE_ERROR);
    });
});

describe('the account of a call', () => {
    it('is written as an address, whatever was read before', () => {
        let id = 0;
        const { lookup, unified, builder, ...rest } = parseMetadataHex(
            altered((m) => {
                const hash = m.lookup.find(({ def }) => def.tag === 'array' && def.value.len === 32)!.id;
                id = m.lookup.length;
                const def: Type['def'] = {
                    tag: 'composite',
                    value: [{ name: undefined, type: hash, typeName: undefined, docs: [] }],
                };
                m.lookup.push({ id, path: ['elsewhere', 'AccountId32'], params: [], def, docs: [] });
            }),
        );
        builder.buildDefinition(id);
        const args = { hotkey: BOB, netuid: 0, amount_staked: 1n };
        expect(toHex(buildCall({ lookup, unified, builder, ...rest }, 'SubtensorModule', 'add_stake', args))).toContain(
            '8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48',
        );
    });
});

describe('the metadata a node gives', () => {
    const answer = (metadataHex: string) => {
        const request = vi.fn(async (method: string) => {
            if (method === 'chain_getBlockHash') return '0xgenesis';
            if (method === 'state_getRuntimeVersion') return { specVersion: 602, transactionVersion: 3 };
            if (method === 'state_getMetadata') return metadataHex;
            throw new Error('state_call unavailable');
        });
        return { request } as unknown as SubstrateClient & { request: typeof request };
    };
    const contradictory = altered(CONTRADICTIONS.at(-1)![1]);

    beforeEach(() => {
        disk.stored = {};
    });

    it.each([CONTRADICTIONS.at(-1)!, ...ENDLESS.slice(0, 3)])(
        'is refused, not kept, and read again at the next try: %s',
        async (_, alter) => {
            const refused = fetchAndParseMetadata(answer(altered(alter)), ENDPOINT);
            await expect(refused).rejects.toThrow(CONTRADICTORY_NODE_ERROR);
            expect(disk.stored).toEqual({});
            const node = answer(toHex(REAL));
            await fetchAndParseMetadata(node, ENDPOINT);
            expect(node.request).toHaveBeenCalledWith('state_getMetadata', []);
        },
    );

    it('is read again when the copy on disk contradicts itself', async () => {
        await fetchAndParseMetadata(answer(toHex(REAL)), ENDPOINT);
        const kept = disk.stored[STORAGE_KEYS.chainMetadataCache] as { metadataHex: string };
        kept.metadataHex = contradictory;
        const node = answer(toHex(REAL));
        const { parsed } = await fetchAndParseMetadata(node, ENDPOINT);
        expect(parsed.rawHex).toBe(toHex(REAL));
        expect(node.request).toHaveBeenCalledWith('state_getMetadata', []);
    });

    it('is asked again when it can sign nothing, being of version 14', async () => {
        const older = toHex(readFileSync(new URL('./fixtures/metadata-502/v14.scale', import.meta.url)));
        await fetchAndParseMetadata(answer(older), ENDPOINT);
        expect(disk.stored).toEqual({});
    });

    it('is kept for that node alone', async () => {
        await fetchAndParseMetadata(answer(toHex(REAL)), ENDPOINT);
        const same = answer(toHex(REAL));
        await fetchAndParseMetadata(same, ENDPOINT);
        expect(same.request).not.toHaveBeenCalledWith('state_getMetadata', []);
        const other = answer(toHex(REAL));
        await fetchAndParseMetadata(other, 'wss://other.example');
        expect(other.request).toHaveBeenCalledWith('state_getMetadata', []);
    });
});
