/**
 * How long a chain handle serves, and what ends it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ request: vi.fn(), specVersion: 602, reads: 0 }));

vi.mock('../transport', () => ({
    getClient: vi.fn(async () => ({ request: node.request })),
    ensureTransportAlive: vi.fn(),
    createDisposableClient: vi.fn(),
}));

vi.mock('../metadata', () => ({
    parseMetadataHex: vi.fn(),
    fetchAndParseMetadata: vi.fn(async () => {
        node.reads += 1;
        return {
            parsed: { rawHex: '0x' },
            chainInfo: { genesisHash: '0x', specVersion: node.specVersion, transactionVersion: 1 },
        };
    }),
}));

vi.mock('../../../shared/logger', () => ({ debug: vi.fn(), errDetail: vi.fn() }));

import { getChainHandle, invalidateChainHandle } from '..';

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
});
