import { describe, it, expect, vi, beforeEach } from 'vitest';
import { STORAGE_KEYS, SUBNET_METADATA_DISK_TTL_MS } from '../../shared/constants';

const diskStore: Record<string, unknown> = {};

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        runtimeCall: vi.fn(),
        batchGetStorage: vi.fn(),
        request: vi.fn(),
        endpoint: 'wss://test',
        genesisHash: '0xgenesis',
        specVersion: 1,
        transactionVersion: 1,
    };
    return { mockChainHandle: ch };
});

vi.mock('../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue(mockChainHandle),
    RUNTIME_APIS: { SubnetInfoRuntimeApi: 'SubnetInfoRuntimeApi' },
    RUNTIME_API_METHODS: {
        SubnetInfoRuntimeApi: {
            getAllDynamicInfo: 'get_all_dynamic_info',
        },
    },
    PALLETS: { AlphaAssets: 'AlphaAssets', SubtensorModule: 'SubtensorModule' },
    STORAGE: {
        AlphaAssets: { AlphaBurned: 'AlphaBurned' },
        SubtensorModule: { SubnetExcessTao: 'SubnetExcessTao', SubnetProtocolAlpha: 'SubnetProtocolAlpha' },
    },
}));

vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async (key: string) => (diskStore[key] as unknown) ?? null),
    setLocalStorageValue: vi.fn(async (key: string, value: unknown) => {
        diskStore[key] = value;
    }),
}));

import { getSubnetMetadataAll, clearSubnetMetadataCache } from '../subnet-metadata';
import { setLocalStorageValue } from '../../platform/storage';

function configureRuntimeCall(data: any[] | null) {
    mockChainHandle.runtimeCall.mockResolvedValue(data);
}

function makeDiskEntry(override: Partial<{ endpoint: string; fetchedAt: number; data: any[] }> = {}) {
    return {
        endpoint: 'wss://test',
        fetchedAt: Date.now() - 60_000, // 1 minute old, within 1-hour TTL
        data: [
            {
                netuid: 1,
                name: 'CachedSubnet',
                description: '',
                logoUrl: '',
                tokenSymbol: 'CSN',
                tempo: 100,
                taoIn: '1000',
                alphaIn: '0',
                alphaOut: '0',
                taoInEmission: '0',
                subnetVolume: '0',
                isActive: true,
                registeredAt: 1,
            },
        ],
        ...override,
    };
}

describe('getSubnetMetadataAll', () => {
    beforeEach(() => {
        clearSubnetMetadataCache();
        vi.clearAllMocks();
        for (const key of Object.keys(diskStore)) delete diskStore[key];
        mockChainHandle.request.mockResolvedValue('0xhead');
        mockChainHandle.batchGetStorage.mockImplementation(async (_pallet: string, _entry: string, keys: unknown[]) =>
            keys.map(() => undefined),
        );
    });

    const CHUTES = {
        netuid: 64,
        subnet_name: [67],
        token_symbol: [67],
        subnet_identity: null,
        moving_price: 238_724_192n,
        network_registered_at: 4_531_295n,
    };

    it('reads every figure of a subnet at one block', async () => {
        configureRuntimeCall([CHUTES]);
        mockChainHandle.batchGetStorage.mockImplementation(async (_pallet: string, entry: string) => [
            { AlphaBurned: 280n, SubnetProtocolAlpha: 691n, SubnetExcessTao: 28n }[entry],
        ]);

        const subnets = await getSubnetMetadataAll('wss://test');
        expect(subnets.find((s) => s.netuid === 64)).toMatchObject({
            movingPrice: 238_724_192 / 2 ** 32,
            registeredAt: 4_531_295,
            alphaBurned: '280',
            protocolAlpha: '691',
            excessTao: '28',
        });
        expect(mockChainHandle.request).toHaveBeenCalledExactlyOnceWith('chain_getBlockHash', []);
        const blocks = [mockChainHandle.runtimeCall, mockChainHandle.batchGetStorage].flatMap((read) =>
            read.mock.calls.map((call: unknown[]) => call[3]),
        );
        expect(blocks).toEqual(['0xhead', '0xhead', '0xhead', '0xhead']);
    });

    it('leaves a figure it could not read unknown, keeps the others, and reads again when asked for figures', async () => {
        configureRuntimeCall([CHUTES]);
        let refused = true;
        mockChainHandle.batchGetStorage.mockImplementation(async (_pallet: string, entry: string) => {
            if (entry === 'SubnetExcessTao' && refused) throw new Error('Storage work rate limit exceeded');
            return [5n];
        });
        const read = async (figures: boolean) =>
            (await getSubnetMetadataAll('wss://test', { figures })).find((s) => s.netuid === 64);
        expect(await read(true)).toMatchObject({ alphaBurned: '5', excessTao: null });

        refused = false;
        expect(await read(false)).toMatchObject({ excessTao: null });
        expect(await read(true)).toMatchObject({ alphaBurned: '5', excessTao: '5' });
        const { length } = mockChainHandle.runtimeCall.mock.calls;
        await read(true);
        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(length);
    });

    it('takes figures from the network, and the disk only when it does not answer', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        configureRuntimeCall([CHUTES]);
        const read = await getSubnetMetadataAll('wss://test', { figures: true });
        expect(read.map((s) => s.netuid)).toEqual([0, 64]);

        clearSubnetMetadataCache();
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        mockChainHandle.runtimeCall.mockRejectedValueOnce(new Error('timeout'));
        const kept = await getSubnetMetadataAll('wss://test', { figures: true });
        expect(kept.map((s) => s.name)).toContain('CachedSubnet');
    });

    it('does not serve a copy written before the fields it reads', async () => {
        const { registeredAt: _, ...former } = makeDiskEntry().data[0];
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry({ data: [former] });
        configureRuntimeCall([CHUTES]);
        const subnets = await getSubnetMetadataAll('wss://test');
        expect(subnets.map((s) => s.netuid)).toEqual([0, 64]);
    });

    it('parses top-level subnetName as number[] and identity logo as hex', async () => {
        const logoHex = '0x' + Buffer.from('https://example.com/logo.png').toString('hex');
        const descHex = '0x' + Buffer.from('A description').toString('hex');
        configureRuntimeCall([
            {
                netuid: 1,
                subnetName: [65, 108, 112, 104, 97],
                tokenSymbol: [65, 76, 80],
                subnetIdentity: { logo: logoHex, description: descHex },
            },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        const s1 = result.find((s) => s.netuid === 1)!;
        expect(s1).toEqual({
            netuid: 1,
            name: 'Alpha',
            description: 'A description',
            logoUrl: 'https://example.com/logo.png',
            tokenSymbol: 'ALP',
            tempo: 0,
            taoIn: '0',
            alphaIn: '0',
            alphaOut: '0',
            taoInEmission: '0',
            subnetVolume: '0',
            isActive: false,
            movingPrice: 0,
            registeredAt: 0,
            alphaBurned: '0',
            protocolAlpha: '0',
            excessTao: '0',
        });
    });

    it('gives a name as every product prints it, a copy on disk included', async () => {
        const names = ['safe\u202ereversed', '5Grwva…utQY', ''];
        const printed = ['Root subnet', 'safereversed', 'Subnet 2', 'Subnet 3'];
        configureRuntimeCall(names.map((name, i) => ({ netuid: i + 1, subnetName: [...Buffer.from(name)] })));
        expect((await getSubnetMetadataAll('wss://test')).map((s) => s.name)).toEqual(printed);

        clearSubnetMetadataCache();
        const [entry] = makeDiskEntry().data;
        const data = names.map((name, i) => ({ ...entry, netuid: i + 1, name }));
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry({ data });
        expect((await getSubnetMetadataAll('wss://test')).map((s) => s.name)).toEqual(printed.slice(1));
    });

    it('uses identity subnetName as fallback when top-level is empty', async () => {
        const nameHex = '0x' + Buffer.from('Beta').toString('hex');
        configureRuntimeCall([
            {
                netuid: 2,
                subnetName: [],
                tokenSymbol: [],
                subnetIdentity: { subnetName: nameHex, description: '0x' },
            },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result.find((s) => s.netuid === 2)!.name).toBe('Beta');
    });

    it('falls back to "Subnet N" when no name available', async () => {
        configureRuntimeCall([{ netuid: 5, subnetIdentity: null }]);
        const result = await getSubnetMetadataAll('wss://test');
        const s5 = result.find((s) => s.netuid === 5)!;
        expect(s5.name).toBe('Subnet 5');
        expect(s5.description).toBe('');
        expect(s5.logoUrl).toBe('');
        expect(s5.tokenSymbol).toBe('');
    });

    it('returns cached data on second call with same endpoint', async () => {
        configureRuntimeCall([{ netuid: 2, subnetName: [84], tokenSymbol: [84], subnetIdentity: {} }]);
        await getSubnetMetadataAll('wss://test');
        await getSubnetMetadataAll('wss://test');
        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(1);
    });

    it('refetches when endpoint changes', async () => {
        configureRuntimeCall([{ netuid: 2, subnetName: [84], tokenSymbol: [84], subnetIdentity: {} }]);
        await getSubnetMetadataAll('wss://endpoint-a');
        clearSubnetMetadataCache();
        await getSubnetMetadataAll('wss://endpoint-b');
        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(2);
    });

    it('skips null items in the array', async () => {
        configureRuntimeCall([null, { netuid: 3, subnetName: [88], tokenSymbol: [89], subnetIdentity: {} }]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result.find((s) => s.netuid === 3)).toBeDefined();
    });

    it('handles snake_case identity field names', async () => {
        const logoHex = '0x' + Buffer.from('http://logo.io').toString('hex');
        const nameHex = '0x' + Buffer.from('Gamma').toString('hex');
        configureRuntimeCall([
            {
                netuid: 7,
                subnetName: [],
                tokenSymbol: [71],
                subnetIdentity: { logo_url: logoHex, subnet_name: nameHex, description: '0x' },
            },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        const s7 = result.find((s) => s.netuid === 7)!;
        expect(s7.logoUrl).toBe('http://logo.io');
        expect(s7.name).toBe('Gamma');
    });

    it('marks subnet as active when tempo > 0 and taoIn > 0', async () => {
        configureRuntimeCall([
            { netuid: 1, subnetName: [65], tokenSymbol: [84], subnetIdentity: {}, tempo: 100, taoIn: 5000 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        const s1 = result.find((s) => s.netuid === 1)!;
        expect(s1.isActive).toBe(true);
        expect(s1.tempo).toBe(100);
        expect(s1.taoIn).toBe('5000');
    });

    it('marks subnet as inactive when tempo is 0', async () => {
        configureRuntimeCall([
            { netuid: 2, subnetName: [66], tokenSymbol: [84], subnetIdentity: {}, tempo: 0, taoIn: 5000 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result.find((s) => s.netuid === 2)!.isActive).toBe(false);
    });

    it('marks subnet as inactive when both taoIn and alphaIn are 0', async () => {
        configureRuntimeCall([
            { netuid: 3, subnetName: [67], tokenSymbol: [84], subnetIdentity: {}, tempo: 100, taoIn: 0, alphaIn: 0 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result.find((s) => s.netuid === 3)!.isActive).toBe(false);
    });

    it('marks subnet as active when tempo > 0 and alphaIn > 0 (even taoIn = 0)', async () => {
        configureRuntimeCall([
            { netuid: 4, subnetName: [68], tokenSymbol: [84], subnetIdentity: {}, tempo: 50, taoIn: 0, alphaIn: 100 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result.find((s) => s.netuid === 4)!.isActive).toBe(true);
    });

    it('root subnet (netuid 0) is always active', async () => {
        configureRuntimeCall([
            { netuid: 0, subnetName: [82], tokenSymbol: [84], subnetIdentity: {}, tempo: 0, taoIn: 0 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result[0].isActive).toBe(true);
    });

    it('defaults tempo/taoIn to 0 when missing', async () => {
        configureRuntimeCall([{ netuid: 10, subnetName: [65], tokenSymbol: [84], subnetIdentity: {} }]);
        const result = await getSubnetMetadataAll('wss://test');
        const s10 = result.find((s) => s.netuid === 10)!;
        expect(s10.tempo).toBe(0);
        expect(s10.taoIn).toBe('0');
        expect(s10.isActive).toBe(false);
    });

    it('injects root subnet when RPC does not return it', async () => {
        configureRuntimeCall([
            { netuid: 5, subnetName: [65], tokenSymbol: [84], subnetIdentity: {}, tempo: 100, taoIn: 1000 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        const root = result.find((s) => s.netuid === 0);
        expect(root).toBeDefined();
        expect(root!.isActive).toBe(true);
        expect(root!.name).toBe('Root subnet');
        expect(result[0].netuid).toBe(0);
    });

    it('does not duplicate root subnet when RPC already returns it', async () => {
        configureRuntimeCall([
            { netuid: 0, subnetName: [82], tokenSymbol: [84], subnetIdentity: {}, tempo: 0, taoIn: 0 },
            { netuid: 1, subnetName: [65], tokenSymbol: [84], subnetIdentity: {}, tempo: 100, taoIn: 1000 },
        ]);
        const result = await getSubnetMetadataAll('wss://test');
        expect(result.filter((s) => s.netuid === 0)).toHaveLength(1);
    });

    // ── Cascade fix ─────────────────────────────────────────────────────────

    it('rethrows when runtimeCall throws and does NOT write to disk cache', async () => {
        mockChainHandle.runtimeCall.mockRejectedValueOnce(new Error('Storage work rate limit exceeded'));
        await expect(getSubnetMetadataAll('wss://test')).rejects.toThrow('Storage work rate limit exceeded');
        expect(setLocalStorageValue).not.toHaveBeenCalled();
    });

    // ── Disk cache ───────────────────────────────────────────────────────────

    it('serves fresh disk data and writes to memory cache without calling network (sync path)', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        configureRuntimeCall([{ netuid: 99, subnetName: [78], tokenSymbol: [78], subnetIdentity: {} }]);

        const result = await getSubnetMetadataAll('wss://test');

        // Result is from disk (netuid=1), not from network (netuid=99)
        expect(result.find((s) => s.netuid === 1)).toBeDefined();
        expect(result.find((s) => s.netuid === 99)).toBeUndefined();
    });

    it('triggers a background refresh when serving fresh disk data (SWR)', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        configureRuntimeCall([{ netuid: 2, subnetName: [65], tokenSymbol: [65], subnetIdentity: {} }]);

        await getSubnetMetadataAll('wss://test');

        // Wait for bg refresh to complete
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(1);
    });

    it('does not start duplicate background refresh for the same endpoint', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        configureRuntimeCall([{ netuid: 2, subnetName: [65], tokenSymbol: [65], subnetIdentity: {} }]);

        // Two concurrent calls with fresh disk — only one bg refresh should start
        await Promise.all([getSubnetMetadataAll('wss://test'), getSubnetMetadataAll('wss://test')]);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(1);
    });

    it('fetches from network when disk cache is expired (> 1 hour)', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry({
            fetchedAt: Date.now() - SUBNET_METADATA_DISK_TTL_MS - 1,
        });
        configureRuntimeCall([{ netuid: 2, subnetName: [65], tokenSymbol: [65], subnetIdentity: {} }]);

        await getSubnetMetadataAll('wss://test');

        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(1);
    });

    it('serves stale disk data when network fails and disk is expired', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry({
            fetchedAt: Date.now() - SUBNET_METADATA_DISK_TTL_MS - 1, // expired
        });
        mockChainHandle.runtimeCall.mockRejectedValueOnce(new Error('timeout'));

        const result = await getSubnetMetadataAll('wss://test');

        expect(result.find((s) => s.netuid === 1)).toBeDefined(); // stale disk fallback
    });

    it('throws when network fails and no disk data exists', async () => {
        mockChainHandle.runtimeCall.mockRejectedValueOnce(new Error('timeout'));
        await expect(getSubnetMetadataAll('wss://test')).rejects.toThrow('timeout');
    });

    it('clearSubnetMetadataCache also forgets the read under way for test isolation', async () => {
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        configureRuntimeCall([{ netuid: 2, subnetName: [65], tokenSymbol: [65], subnetIdentity: {} }]);
        await getSubnetMetadataAll('wss://test');

        clearSubnetMetadataCache();

        // After clear, a new bg refresh can be started
        diskStore[STORAGE_KEYS.subnetMetadataCache] = makeDiskEntry();
        mockChainHandle.runtimeCall.mockResolvedValue([
            { netuid: 3, subnetName: [65], tokenSymbol: [65], subnetIdentity: {} },
        ]);
        await getSubnetMetadataAll('wss://test');
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        // Two separate bg refreshes should have fired (one before clear, one after)
        expect(mockChainHandle.runtimeCall).toHaveBeenCalledTimes(2);
    });
});
