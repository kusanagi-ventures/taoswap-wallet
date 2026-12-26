/**
 * How long a chain handle serves, and what ends it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ request: vi.fn(), specVersion: 602, reads: 0 }));

vi.mock('../transport', () => ({
    openClient: vi.fn(async () => ({ client: { request: node.request }, opened: Promise.resolve() })),
    getAnsweringClient: vi.fn(async () => ({ request: node.request })),
    ensureTransportAlive: vi.fn(),
    createDisposableClient: vi.fn(),
    trackCallStart: vi.fn(),
    trackCallEnd: vi.fn(),
}));

vi.mock('../metadata', () => ({
    parseMetadataHex: vi.fn(),
    fetchAndParseMetadata: vi.fn(async () => {
        node.reads += 1;
        return {
            parsed: { rawHex: '0x0602' },
            chainInfo: { genesisHash: '0x', specVersion: node.specVersion, transactionVersion: 1 },
        };
    }),
}));

vi.mock('../../../shared/logger', () => ({ debug: vi.fn(), errDetail: vi.fn() }));

import { CONTRADICTORY_NODE_ERROR } from '../../../shared/tx-messages';
import { getChainHandle, invalidateChainHandle, isRefusedNode } from '..';
import { fetchAndParseMetadata } from '../metadata';

const ENDPOINT = 'wss://node.example';
const later = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);

beforeEach(() => {
    vi.useFakeTimers();
    invalidateChainHandle();
    node.request.mockReset().mockImplementation(async () => ({ specVersion: node.specVersion }));
    node.specVersion = 602;
    node.reads = 0;
});

afterEach(() => {
    vi.useRealTimers();
});

describe('batchGetStorage', () => {
    it('leaves an absent key undefined, where a single read gives the fallback of its entry', async () => {
        const keys = { enc: (key: string) => `0x${key}` };
        const buildStorage = () => ({ keys, value: { dec: ([byte]: Uint8Array) => byte }, fallback: 'fallback' });
        vi.mocked(fetchAndParseMetadata).mockResolvedValueOnce({
            parsed: { builder: { buildStorage } },
            chainInfo: { genesisHash: '0x', specVersion: 602, transactionVersion: 1 },
        } as unknown as Awaited<ReturnType<typeof fetchAndParseMetadata>>);
        const handle = await getChainHandle(ENDPOINT);
        const held: Record<string, string | null> = { '0xaa': '0x07', '0xbb': null };
        node.request.mockImplementation(async (method: string, [asked]: [string | string[]]) =>
            method === 'state_getStorage'
                ? held[asked as string]
                : [{ changes: (asked as string[]).map((key) => [key, held[key]]) }],
        );
        expect(await handle.batchGetStorage('Pallet', 'Entry', [['bb'], ['aa']])).toEqual([undefined, 7]);
        expect(await handle.getStorage('Pallet', 'Entry', ['bb'])).toBe('fallback');
    });
});

describe('getChainHandle', () => {
    it('serves the same handle while the runtime runs, and asks for its version once a block at most', async () => {
        const handle = await getChainHandle(ENDPOINT);
        await later(11);
        expect(await getChainHandle(ENDPOINT)).toBe(handle);
        expect(node.request).not.toHaveBeenCalled();
        await later(1);
        for (let i = 0; i < 3; i++) expect(await getChainHandle(ENDPOINT)).toBe(handle);
        await later(1);
        expect(node.request.mock.calls).toEqual([['state_getRuntimeVersion', []]]);
        expect(node.reads).toBe(1);
    });

    it('reads the chain again a block after an upgrade', async () => {
        const handle = await getChainHandle(ENDPOINT);
        node.specVersion = 603;
        await later(12);
        expect(await getChainHandle(ENDPOINT)).toBe(handle);
        await later(1);
        expect((await getChainHandle(ENDPOINT)).specVersion).toBe(603);
    });

    it('keeps its handle when the version cannot be read', async () => {
        const handle = await getChainHandle(ENDPOINT);
        node.request.mockRejectedValue(new Error('offline'));
        await later(12);
        await getChainHandle(ENDPOINT);
        await later(1);
        expect(await getChainHandle(ENDPOINT)).toBe(handle);
    });

    it('knows a node whose metadata was refused, until it gives another', async () => {
        vi.mocked(fetchAndParseMetadata).mockRejectedValueOnce(new Error(CONTRADICTORY_NODE_ERROR));
        await expect(getChainHandle(ENDPOINT)).rejects.toThrow(CONTRADICTORY_NODE_ERROR);
        expect([ENDPOINT, 'wss://other.example'].map(isRefusedNode)).toEqual([true, false]);
        await getChainHandle(ENDPOINT);
        expect(isRefusedNode(ENDPOINT)).toBe(false);
        invalidateChainHandle();
        vi.mocked(fetchAndParseMetadata).mockRejectedValueOnce(new Error('offline'));
        await expect(getChainHandle(ENDPOINT)).rejects.toThrow('offline');
        expect(isRefusedNode(ENDPOINT)).toBe(false);
    });

    it('leaves alone the handle of a network chosen while the version was being read', async () => {
        await getChainHandle(ENDPOINT);
        let answer = (_: unknown) => {};
        node.request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        await later(12);
        await getChainHandle(ENDPOINT);
        const other = await getChainHandle('wss://other.example');
        answer({ specVersion: 603 });
        await later(1);
        expect(await getChainHandle('wss://other.example')).toBe(other);
    });

    it('downloads the metadata of a block only when another runtime ran there', async () => {
        const handle = await getChainHandle(ENDPOINT);
        const specVersions: Record<string, number> = { '0xnew': 602, '0xold': 601 };
        node.request.mockImplementation(async (method: string, [block]: string[]) =>
            method === 'state_getMetadata' ? '0x0601' : { specVersion: specVersions[block] },
        );
        expect(await handle.getMetadataAtBlock('0xnew')).toBe('0x0602');
        expect(await handle.getMetadataAtBlock('0xold')).toBe('0x0601');
        const downloads = node.request.mock.calls.filter(([method]) => method === 'state_getMetadata');
        expect(downloads).toEqual([['state_getMetadata', ['0xold']]]);
    });
});
