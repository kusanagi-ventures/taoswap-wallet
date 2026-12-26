/**
 * Unit tests for chain metadata disk caching in fetchAndParseMetadata.
 * Verifies that metadata is served from the disk cache when endpoint, genesisHash
 * and specVersion match and the TTL has not expired, and that the network is
 * consulted in all other cases.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { STORAGE_KEYS, CHAIN_METADATA_DISK_TTL_MS } from '../../../shared/constants';

const localStore: Record<string, unknown> = {};

/**
 * vi.hoisted lifts the mock reference above all imports so the vi.mock factory
 * below can capture it by reference — the idiomatic vitest pattern for when you
 * need to override a mock's behaviour per-test without vi.mocked().
 */
const { mockDecAnyMetadata } = vi.hoisted(() => ({
    mockDecAnyMetadata: vi.fn().mockReturnValue({}),
}));

vi.mock('@polkadot-api/substrate-bindings', () => ({
    decAnyMetadata: mockDecAnyMetadata,
    unifyMetadata: vi.fn().mockReturnValue({ version: 15, pallets: [], lookup: [] }),
}));

vi.mock('@polkadot-api/metadata-builders', () => ({
    getLookupFn: vi.fn(() => Object.assign(vi.fn(), { call: 0 })),
    getDynamicBuilder: vi.fn().mockReturnValue({}),
}));

vi.mock('@polkadot-api/utils', () => ({
    fromHex: vi.fn().mockReturnValue(new Uint8Array([1, 2, 3])),
    toHex: vi.fn().mockReturnValue('0x04'),
}));

vi.mock('../metadata-check', () => ({ assertSaysTheSame: vi.fn() }));

vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async (key: string) => (localStore[key] as unknown) ?? null),
    setLocalStorageValue: vi.fn(async (key: string, value: unknown) => {
        localStore[key] = value;
    }),
}));

import { fetchAndParseMetadata } from '../metadata';
import { setLocalStorageValue } from '../../../platform/storage';

const mockClient = { request: vi.fn() };
const ENDPOINT = 'wss://node.example';

function setClientMock(genesisHash = '0xgenesis', specVersion = 100) {
    mockClient.request.mockImplementation(async (method: string) => {
        if (method === 'chain_getBlockHash') return genesisHash;
        if (method === 'state_getRuntimeVersion') return { specVersion, transactionVersion: 1 };
        if (method === 'state_getMetadata') return '0xfakemeta';
        // state_call throws → fetchBestMetadata falls back to state_getMetadata
        throw new Error('state_call unavailable');
    });
}

describe('fetchAndParseMetadata', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        for (const k of Object.keys(localStore)) delete localStore[k];
        setClientMock();
        // Restore default success implementation cleared by vi.clearAllMocks()
        mockDecAnyMetadata.mockReturnValue({});
    });

    it('fetches from network and saves to disk when cache is absent', async () => {
        const result = await fetchAndParseMetadata(mockClient as any, ENDPOINT);

        expect(result.chainInfo).toEqual({ genesisHash: '0xgenesis', specVersion: 100, transactionVersion: 1 });
        const calledMethods = (mockClient.request.mock.calls as [string][]).map(([m]) => m);
        expect(calledMethods).toContain('state_getMetadata');

        // saveCachedMetadata is fire-and-forget — flush microtasks
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        expect(setLocalStorageValue).toHaveBeenCalledWith(
            STORAGE_KEYS.chainMetadataCache,
            expect.objectContaining({ key: `${ENDPOINT}|0xgenesis-100`, metadataHex: '0xfakemeta' }),
        );
    });

    it('returns from disk cache when key matches and TTL is valid', async () => {
        localStore[STORAGE_KEYS.chainMetadataCache] = {
            key: `${ENDPOINT}|0xgenesis-100`,
            metadataHex: '0xcachedmeta',
            savedAt: Date.now() - 1_000,
        };

        const result = await fetchAndParseMetadata(mockClient as any, ENDPOINT);

        expect(result.chainInfo.genesisHash).toBe('0xgenesis');
        // Only genesis + runtimeVersion should be called — no state_getMetadata
        const calledMethods = (mockClient.request.mock.calls as [string][]).map(([m]) => m);
        expect(calledMethods).not.toContain('state_getMetadata');
        expect(setLocalStorageValue).not.toHaveBeenCalled();
    });

    it('parses the copy on disk and asks for the version while the line opens', async () => {
        localStore[STORAGE_KEYS.chainMetadataCache] = {
            key: `${ENDPOINT}|0xgenesis-100`,
            metadataHex: '0xcachedmeta',
            savedAt: Date.now() - 1_000,
        };
        let open!: () => void;
        const read = fetchAndParseMetadata(
            mockClient as any,
            ENDPOINT,
            new Promise<void>((resolve) => (open = resolve)),
        );
        let served = false;
        void read.then(() => (served = true));

        await vi.waitFor(() => expect(mockDecAnyMetadata).toHaveBeenCalledTimes(1));
        expect(mockClient.request.mock.calls.map(([method]) => method)).toEqual([
            'chain_getBlockHash',
            'state_getRuntimeVersion',
        ]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(served).toBe(false);

        open();
        expect((await read).parsed.rawHex).toBe('0xcachedmeta');
        expect(mockDecAnyMetadata).toHaveBeenCalledTimes(1);
    });

    it('fails for the reason of the line, not of what was asked on it', async () => {
        mockClient.request.mockRejectedValue(new Error('destroyed'));
        const opened = Promise.reject(new Error('WebSocket connection timed out'));

        await expect(fetchAndParseMetadata(mockClient as any, ENDPOINT, opened)).rejects.toThrow('timed out');
    });

    it('leaves the copy of another node unparsed', async () => {
        localStore[STORAGE_KEYS.chainMetadataCache] = {
            key: 'wss://other.example|0xgenesis-100',
            metadataHex: '0xothermeta',
            savedAt: Date.now() - 1_000,
        };

        expect((await fetchAndParseMetadata(mockClient as any, ENDPOINT)).parsed.rawHex).toBe('0xfakemeta');
        expect(mockDecAnyMetadata).toHaveBeenCalledTimes(1);
    });

    it('fetches from network when disk cache specVersion does not match', async () => {
        setClientMock('0xgenesis', 101);
        localStore[STORAGE_KEYS.chainMetadataCache] = {
            key: `${ENDPOINT}|0xgenesis-100`, // stale specVersion
            metadataHex: '0xoldmeta',
            savedAt: Date.now() - 1_000,
        };

        await fetchAndParseMetadata(mockClient as any, ENDPOINT);

        const calledMethods = (mockClient.request.mock.calls as [string][]).map(([m]) => m);
        expect(calledMethods).toContain('state_getMetadata');
    });

    it('fetches from network when disk cache TTL is expired', async () => {
        localStore[STORAGE_KEYS.chainMetadataCache] = {
            key: `${ENDPOINT}|0xgenesis-100`,
            metadataHex: '0xoldmeta',
            savedAt: Date.now() - CHAIN_METADATA_DISK_TTL_MS - 1,
        };

        await fetchAndParseMetadata(mockClient as any, ENDPOINT);

        const calledMethods = (mockClient.request.mock.calls as [string][]).map(([m]) => m);
        expect(calledMethods).toContain('state_getMetadata');
    });

    it('falls back to network when cached metadata hex is corrupted', async () => {
        // First parse (cached hex) throws; second parse (fresh network hex) succeeds.
        // Uses mockImplementationOnce twice so the default is restored after this test.
        mockDecAnyMetadata
            .mockImplementationOnce(() => {
                throw new Error('corrupted');
            })
            .mockImplementationOnce(() => ({}));

        localStore[STORAGE_KEYS.chainMetadataCache] = {
            key: `${ENDPOINT}|0xgenesis-100`,
            metadataHex: '0xcorrupted',
            savedAt: Date.now() - 1_000,
        };

        const result = await fetchAndParseMetadata(mockClient as any, ENDPOINT);

        expect(result.chainInfo.genesisHash).toBe('0xgenesis');
        const calledMethods = (mockClient.request.mock.calls as [string][]).map(([m]) => m);
        expect(calledMethods).toContain('state_getMetadata');
    });
});
