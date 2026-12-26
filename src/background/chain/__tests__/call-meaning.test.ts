/** A call is signed by a runtime that reads in it what the one that built it wrote, on the real runtime 602. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { blake2b } from '@noble/hashes/blake2b';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ metadataHex: '', specVersion: 602 }));
vi.mock('../transport', () => {
    const client = {
        request: async (method: string) => {
            switch (method) {
                case 'state_getMetadata':
                    return node.metadataHex;
                case 'state_getRuntimeVersion':
                    return { specVersion: node.specVersion, transactionVersion: 3 };
                case 'chain_getHeader':
                    return { number: '0x64' };
                case 'system_accountNextIndex':
                    return 7;
                case 'state_call':
                    throw new Error('state_call unavailable');
                default:
                    return `0x${'16'.repeat(32)}`;
            }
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
const session = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: async () => null,
    setLocalStorageValue: async () => {},
    getSessionStorageValue: async (key: string) => session[key] ?? null,
    setSessionStorageValue: async (key: string, value: unknown) => void (session[key] = value),
}));

import { CALL_MEANING_TTL_MS } from '../../../shared/constants';
import { getChainHandle, invalidateChainHandle } from '..';

const REAL = new Uint8Array(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-602.scale.gz', import.meta.url))),
);
type Metadata = Extract<ReturnType<typeof codec.dec>['metadata'], { tag: 'v15' }>['value'];
type Variant = Extract<Metadata['lookup'][number]['def'], { tag: 'variant' }>['value'][number];

/** The runtime 602 with some calls of a pallet changed. */
function changed<N extends string>(palletName: string, change: (calls: Record<N, Variant>) => void) {
    const decoded = codec.dec(REAL);
    const { lookup, pallets } = decoded.metadata.value as Metadata;
    const { def } = lookup[pallets.find(({ name }) => name === palletName)!.calls!];
    const calls = def.tag === 'variant' ? def.value : [];
    change(Object.fromEntries(calls.map((call) => [call.name, call])) as Record<N, Variant>);
    return toHex(codec.enc(decoded));
}
const swapIndexes = (one: Variant, other: Variant) => ([one.index, other.index] = [other.index, one.index]);
const RENUMBERED = changed<'transfer_keep_alive' | 'transfer_all'>('Balances', (calls) =>
    swapIndexes(calls.transfer_keep_alive, calls.transfer_all),
);
const REWORDED = changed<'transfer_keep_alive'>('Balances', ({ transfer_keep_alive: call }) => {
    call.docs = ['Another wording.'];
});
/** Another method that takes the same arguments. */
const ALLOWS_DEATH = changed<'transfer_keep_alive' | 'transfer_allow_death'>('Balances', (calls) =>
    swapIndexes(calls.transfer_keep_alive, calls.transfer_allow_death),
);
/** The same method, whose amount and price limit trade places. */
const REORDERED = changed<'add_stake_limit'>('SubtensorModule', ({ add_stake_limit: { fields } }) => {
    const [amount, price] = ['amount_staked', 'limit_price'].map((name) =>
        fields.find((field) => field.name === name)!,
    );
    [amount.name, price.name] = [price.name, amount.name];
});

const ENDPOINT = 'wss://node.example';
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const TO_BOB = { type: 'Id', value: BOB };
const CHANGED = 'accounts:messageAuthority.changed';

/** The node once it runs, or says that it runs, another runtime. */
async function afterChange(metadataHex: string) {
    node.metadataHex = metadataHex;
    node.specVersion += 1;
    invalidateChainHandle();
    return getChainHandle(ENDPOINT);
}

/** A transfer of an amount that no other case builds. */
async function transferBuiltOn(metadataHex: string, value: bigint) {
    const chain = await afterChange(metadataHex);
    return chain.buildCall('Balances', 'transfer_keep_alive', { dest: TO_BOB, value });
}

beforeEach(() => {
    node.specVersion = 602;
});

describe('a call built before the runtime changed', () => {
    it('is signed when the new one reads the same in it', async () => {
        const call = await transferBuiltOn(toHex(REAL), 1n);
        const chain = await afterChange(REWORDED);
        const { payload } = await chain.getSignerPayload(call, BOB);
        expect(payload.method).toBe(toHex(call));
    });

    it('is neither signed nor carried by another when it reads something else', async () => {
        const call = await transferBuiltOn(RENUMBERED, 2n);
        const chain = await afterChange(toHex(REAL));
        const other = chain.buildCall('System', 'remark', { remark: new Uint8Array([1]) });
        const proxied = { real: TO_BOB, force_proxy_type: undefined, call };
        await expect(chain.getSignerPayload(call, BOB)).rejects.toThrow(CHANGED);
        expect(() => chain.buildCall('Proxy', 'proxy', proxied)).toThrow(CHANGED);
        expect(() => chain.buildBatchAll([other, call])).toThrow(CHANGED);
        expect(() => chain.buildBatch([other, call])).toThrow(CHANGED);
        expect(() => chain.flattenBatch(call, other)).toThrow(CHANGED);
        expect(() => chain.flattenBatch(other, call)).toThrow(CHANGED);
        expect(() => chain.flattenBatch(chain.buildBatchAll([other]), call)).toThrow(CHANGED);
    });

    it.each([
        ['another method in it', ALLOWS_DEATH, 'Balances', 'transfer_keep_alive', { dest: TO_BOB, value: 5n }],
        [
            'other arguments in it',
            REORDERED,
            'SubtensorModule',
            'add_stake_limit',
            { hotkey: BOB, netuid: 1, amount_staked: 7n, limit_price: 9n, allow_partial: false },
        ],
    ])('is not signed when the new one reads %s', async (_, metadataHex, pallet, method, args) => {
        const call = (await afterChange(metadataHex)).buildCall(pallet, method, args);
        const chain = await afterChange(toHex(REAL));
        await expect(chain.getSignerPayload(call, BOB)).rejects.toThrow(CHANGED);
    });

    it('is not announced by its hash either, whichever runtime wrote the announcement', async () => {
        const call = await transferBuiltOn(RENUMBERED, 3n);
        const announcing = (named: Uint8Array) => ({ real: TO_BOB, call_hash: toHex(blake2b(named, { dkLen: 32 })) });
        const before = await afterChange(RENUMBERED);
        const announcement = before.buildCall('Proxy', 'announce', announcing(call));
        const inBatch = before.buildBatchAll([announcement]);
        const chain = await afterChange(toHex(REAL));
        await expect(chain.getSignerPayload(announcement, BOB)).rejects.toThrow(CHANGED);
        await expect(chain.getSignerPayload(inBatch, BOB)).rejects.toThrow(CHANGED);
        const again = { ...announcing(call), real: { type: 'Id', value: ALICE } };
        expect(() => chain.buildCall('Proxy', 'announce', again)).toThrow(CHANGED);
        expect(() => chain.buildCall('Proxy', 'announce', announcing(new Uint8Array([1])))).not.toThrow();
        // Nothing runs from the hash of an announcement that is taken back.
        expect(() => chain.buildCall('Proxy', 'remove_announcement', announcing(call))).not.toThrow();
    });

    it('is not taken for another that has the same bytes', async () => {
        // An amount of zero is written as `transfer_all` writes that the account may close.
        const call = await transferBuiltOn(RENUMBERED, 0n);
        const chain = await afterChange(toHex(REAL));
        const whole = { dest: TO_BOB, keep_alive: false };
        expect(() => chain.buildCall('Balances', 'transfer_all', whole)).toThrow(CHANGED);
        await expect(chain.getSignerPayload(call, BOB)).rejects.toThrow(CHANGED);
    });
});

describe('a call shown before the runtime changed', () => {
    const SHOWN = '0x0503008eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a4800';

    it('is refused when the new one reads something else in it', async () => {
        const chain = await afterChange(RENUMBERED);
        expect(chain.decodeCallRecursive(SHOWN).methodName).toBe('transfer_all');
        const later = await afterChange(toHex(REAL));
        expect(() => later.decodeCallRecursive(SHOWN)).toThrow(CHANGED);
        expect(() => later.decodeCall(SHOWN)).toThrow(CHANGED);
        expect(chain.decodeCall(SHOWN).methodName).toBe('transfer_all');
    });

    it('may be read anew once its review is long over', async () => {
        const old = SHOWN.replace('8eaf', '8ead');
        const chain = await afterChange(RENUMBERED);
        const start = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
        chain.decodeCall(old);
        const later = await afterChange(toHex(REAL));
        clock.mockReturnValue(start + CALL_MEANING_TTL_MS - 1);
        expect(() => later.decodeCall(old)).toThrow(CHANGED);
        clock.mockReturnValue(start + CALL_MEANING_TTL_MS);
        expect(later.decodeCall(old).methodName).toBe('transfer_keep_alive');
        clock.mockRestore();
    });

    it('is refused after the service worker restarts too, by the time it was last shown', async () => {
        const kept = SHOWN.replace('8eaf', '8eae');
        const first = await afterChange(RENUMBERED);
        const start = Date.now();
        const clock = vi.spyOn(Date, 'now');
        for (const shownAt of [start, start + CALL_MEANING_TTL_MS - 1]) {
            clock.mockReturnValue(shownAt);
            first.decodeCall(kept);
            await Promise.resolve();
        }
        vi.resetModules();
        const { getChainHandle: afterRestart } = await import('..');
        node.metadataHex = toHex(REAL);
        clock.mockReturnValue(start + CALL_MEANING_TTL_MS + 1);
        const chain = await afterRestart(ENDPOINT);
        expect(() => chain.decodeCall(kept)).toThrow(CHANGED);
        clock.mockRestore();
    });
});
