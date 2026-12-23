/**
 * Unit tests for lock-state module (src/background/__tests__/lock-state.test.ts).
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { parseMetadataHex } from '../chain/metadata';
import { RUNTIME_APIS, RUNTIME_API_METHODS, PALLETS, STORAGE } from '../chain/pallets';

// ── fetchLockForSubnet ──

/** RawLockState as decoded by PAPI: locked_mass=1000, conviction=500, last_update=42 */
const MOCK_RAW_LOCK = { locked_mass: 1000n, conviction: 500n, last_update: 42n };

/**
 * Builds a minimal mock ChainHandle for fetchLockForSubnet.
 * getStorage simulates DecayingLock: false = perpetual, true = decaying, undefined = absent.
 */
function makeMockChain(opts?: {
    runtimeCallResult?: { locked_mass: bigint; conviction: bigint; last_update: bigint } | undefined;
    getStorageResult?: boolean | undefined;
}) {
    return {
        getStorage: vi.fn().mockResolvedValue(opts?.getStorageResult),
        runtimeCall: vi.fn().mockResolvedValue(opts?.runtimeCallResult),
    };
}

describe('fetchLockForSubnet', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('returns null when runtime API returns None (undefined)', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue(makeMockChain({ runtimeCallResult: undefined })),
        }));
        const { fetchLockForSubnet } = await import('../lock-state');
        const result = await fetchLockForSubnet('ws://test', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1);
        expect(result).toBeNull();
    });

    it('returns LockInfo with perpetual=true when DecayingLock is false (0x00)', async () => {
        // PAPI decodes stored bool false (0x00) = "not decaying" = perpetual
        const mockChain = makeMockChain({ runtimeCallResult: MOCK_RAW_LOCK, getStorageResult: false });

        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue(mockChain),
        }));
        const { fetchLockForSubnet } = await import('../lock-state');
        const result = await fetchLockForSubnet('ws://test', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1);

        expect(result).not.toBeNull();
        expect(result!.lockedMassRao).toBe('1000');
        expect(result!.conviction).toBe('500');
        expect(result!.lastUpdate).toBe(42);
        expect(result!.perpetual).toBe(true);

        expect(mockChain.runtimeCall).toHaveBeenCalledWith(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getColdkeyLock,
            ['5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1],
        );
        expect(mockChain.getStorage).toHaveBeenCalledWith(
            PALLETS.SubtensorModule,
            STORAGE.SubtensorModule.DecayingLock,
            ['5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1],
        );
    });

    it('returns perpetual=false when DecayingLock key is absent (undefined)', async () => {
        // Absent key → undefined → decaying (not perpetual)
        const mockChain = makeMockChain({ runtimeCallResult: MOCK_RAW_LOCK, getStorageResult: undefined });

        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue(mockChain),
        }));
        const { fetchLockForSubnet } = await import('../lock-state');
        const result = await fetchLockForSubnet('ws://test', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1);

        expect(result).not.toBeNull();
        expect(result!.perpetual).toBe(false);
    });

    it('returns perpetual=false when DecayingLock is true (0x01 = is decaying)', async () => {
        // PAPI decodes stored bool true (0x01) = "is decaying" = not perpetual
        const mockChain = makeMockChain({ runtimeCallResult: MOCK_RAW_LOCK, getStorageResult: true });

        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue(mockChain),
        }));
        const { fetchLockForSubnet } = await import('../lock-state');
        const result = await fetchLockForSubnet('ws://test', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1);

        expect(result).not.toBeNull();
        expect(result!.perpetual).toBe(false);
    });

    it('returns null when rawLock has all-zero fields', async () => {
        const mockChain = makeMockChain({
            runtimeCallResult: { locked_mass: 0n, conviction: 0n, last_update: 0n },
        });

        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue(mockChain),
        }));
        const { fetchLockForSubnet } = await import('../lock-state');
        const result = await fetchLockForSubnet('ws://test', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 1);
        expect(result).toBeNull();
    });
});

// ── fetchLocksForPositions ──

describe('fetchLocksForPositions', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('fetches locks in parallel and deduplicates netuids', async () => {
        const mockRuntimeCall = vi
            .fn()
            .mockResolvedValueOnce(MOCK_RAW_LOCK) // netuid 1: valid lock
            .mockResolvedValueOnce(undefined); // netuid 2: None

        const mockGetStorage = vi.fn().mockResolvedValue(undefined); // DecayingLock absent = decaying

        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                getStorage: mockGetStorage,
                runtimeCall: mockRuntimeCall,
            }),
        }));
        const { fetchLocksForPositions } = await import('../lock-state');
        const result = await fetchLocksForPositions(
            'ws://test',
            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            [1, 2, 1], // netuid 1 duplicated
        );

        expect(Object.keys(result)).toEqual(['1']);
        expect(result[1].lockedMassRao).toBe('1000');
        // 2 unique netuids: 2 runtimeCall + 2 getStorage
        expect(mockRuntimeCall).toHaveBeenCalledTimes(2);
        expect(mockGetStorage).toHaveBeenCalledTimes(2);
    });

    it('returns empty object when all locks are None', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                getStorage: vi.fn().mockResolvedValue(undefined),
                runtimeCall: vi.fn().mockResolvedValue(undefined),
            }),
        }));
        const { fetchLocksForPositions } = await import('../lock-state');
        const result = await fetchLocksForPositions(
            'ws://test',
            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            [1, 2, 3],
        );
        expect(result).toEqual({});
    });
});

// ── fetchStakeAvailability ──

const COLDKEY_SA = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

/** PAPI-decoded BTreeMap<AccountId32, BTreeMap<NetUid, StakeAvailability>> for COLDKEY_SA. */
const MOCK_PAPI_AVAILABILITY: Array<[string, Array<[number, { total: bigint; locked: bigint; available: bigint }]>]> = [
    [
        COLDKEY_SA,
        [
            [3, { total: 800n, locked: 200n, available: 600n }],
            [5, { total: 1000n, locked: 0n, available: 1000n }],
        ],
    ],
];

describe('fetchStakeAvailability', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('returns availability decoded by runtimeCall', async () => {
        const mockRuntimeCall = vi.fn().mockResolvedValue(MOCK_PAPI_AVAILABILITY);
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ runtimeCall: mockRuntimeCall }),
        }));
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn() }));
        const { fetchStakeAvailability } = await import('../lock-state');
        const result = await fetchStakeAvailability('ws://test', COLDKEY_SA);
        expect(result[3]).toEqual({ totalRao: '800', lockedRao: '200', availableRao: '600' });
        expect(result[5]).toEqual({ totalRao: '1000', lockedRao: '0', availableRao: '1000' });
    });

    it('finds the account whatever the prefix its address is written with', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi
                .fn()
                .mockResolvedValue({ runtimeCall: vi.fn().mockResolvedValue(MOCK_PAPI_AVAILABILITY) }),
        }));
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn() }));
        const { fetchStakeAvailability } = await import('../lock-state');
        const onPolkadot = encodeAddress(COLDKEY_SA, 0);
        expect(onPolkadot).not.toBe(COLDKEY_SA);
        expect((await fetchStakeAvailability('ws://test', onPolkadot))[3]?.availableRao).toBe('600');
    });

    it('calls runtimeCall with correct API, method, and args', async () => {
        const mockRuntimeCall = vi.fn().mockResolvedValue(MOCK_PAPI_AVAILABILITY);
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ runtimeCall: mockRuntimeCall }),
        }));
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn() }));
        const { fetchStakeAvailability } = await import('../lock-state');
        await fetchStakeAvailability('ws://test', COLDKEY_SA);
        expect(mockRuntimeCall).toHaveBeenCalledWith(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getStakeAvailabilityForColdkeys,
            [[COLDKEY_SA], undefined],
        );
    });

    it('returns empty object when runtimeCall returns null', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ runtimeCall: vi.fn().mockResolvedValue(null) }),
        }));
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn() }));
        const { fetchStakeAvailability } = await import('../lock-state');
        expect(await fetchStakeAvailability('ws://test', COLDKEY_SA)).toEqual({});
    });

    it('returns empty object when runtimeCall returns an empty array', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ runtimeCall: vi.fn().mockResolvedValue([]) }),
        }));
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn() }));
        const { fetchStakeAvailability } = await import('../lock-state');
        expect(await fetchStakeAvailability('ws://test', COLDKEY_SA)).toEqual({});
    });

    it('falls back to fetchStakePositions when runtimeCall throws', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                runtimeCall: vi.fn().mockRejectedValue(new Error('Method not found')),
            }),
        }));
        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([
                { netuid: 2, hotkey: '5Hot1', alphaAmount: 10, taoValue: 10, alphaAmountRao: '500' },
                { netuid: 2, hotkey: '5Hot2', alphaAmount: 5, taoValue: 5, alphaAmountRao: '300' },
                { netuid: 7, hotkey: '5Hot1', alphaAmount: 20, taoValue: 20, alphaAmountRao: '1000' },
            ]),
        }));
        const { fetchStakeAvailability } = await import('../lock-state');
        const result = await fetchStakeAvailability('ws://test', COLDKEY_SA);
        expect(result[2]).toEqual({ totalRao: '800', lockedRao: '0', availableRao: '800' });
        expect(result[7]).toEqual({ totalRao: '1000', lockedRao: '0', availableRao: '1000' });
    });

    it('does not fall back when runtime availability is required', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                runtimeCall: vi.fn().mockRejectedValue(new Error('Method not found')),
            }),
        }));
        const fetchStakePositions = vi.fn();
        vi.doMock('../balance', () => ({ fetchStakePositions }));
        const { fetchStakeAvailability } = await import('../lock-state');

        await expect(fetchStakeAvailability('ws://test', COLDKEY_SA, { requireRuntime: true })).rejects.toThrow(
            'Method not found',
        );
        expect(fetchStakePositions).not.toHaveBeenCalled();
    });

    it('returns empty object when both runtimeCall and fallback fail', async () => {
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                runtimeCall: vi.fn().mockRejectedValue(new Error('RPC down')),
            }),
        }));
        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockRejectedValue(new Error('Also down')),
        }));
        const { fetchStakeAvailability } = await import('../lock-state');
        expect(await fetchStakeAvailability('ws://test', COLDKEY_SA)).toEqual({});
    });
});

// ── fetchUnlockRate ──

describe('fetchUnlockRate', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('returns decoded value from chain.getStorage', async () => {
        const mockGetStorage = vi.fn().mockResolvedValue(630_400n);
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ getStorage: mockGetStorage }),
        }));
        const { fetchUnlockRate } = await import('../lock-state');
        const rate = await fetchUnlockRate('ws://test');
        expect(rate).toBe(630_400);
    });

    it('returns 0 when getStorage returns undefined (key absent)', async () => {
        const mockGetStorage = vi.fn().mockResolvedValue(undefined);
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ getStorage: mockGetStorage }),
        }));
        const { fetchUnlockRate } = await import('../lock-state');
        const rate = await fetchUnlockRate('ws://test');
        expect(rate).toBe(0);
    });

    it('calls getStorage with correct pallet and entry constants', async () => {
        const mockGetStorage = vi.fn().mockResolvedValue(0n);
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({ getStorage: mockGetStorage }),
        }));
        const { fetchUnlockRate } = await import('../lock-state');
        await fetchUnlockRate('ws://test');
        expect(mockGetStorage).toHaveBeenCalledWith('SubtensorModule', 'UnlockRate');
    });
});

// ── fetchLocksWithHotkeys ──

const COLDKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const HOTKEY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const HOTKEY_2 = '5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL';

const { builder } = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-600.scale.gz', import.meta.url)))),
);
const RATE_LIMIT = new Error('Storage work rate limit exceeded');

/** A node that holds `locks` by subnet, `longs` whose locked alpha sits beside the stake, and the `perpetual` policies. */
function chainHolding({
    locks = {},
    longs = {},
    perpetual = [],
    lending = true,
    readLock = async () => MOCK_RAW_LOCK as unknown,
}: {
    locks?: Record<number, string>;
    longs?: Record<number, string>;
    perpetual?: number[];
    lending?: boolean;
    readLock?: (netuid: number) => Promise<unknown>;
}) {
    const key = (entry: string, args: unknown[]) =>
        builder.buildStorage(PALLETS.SubtensorModule, entry).keys.enc(...args);
    const chain = {
        getPalletIndex: vi.fn((pallet: string) => (pallet === PALLETS.Lending && !lending ? -1 : 0)),
        buildStorageKey: vi.fn((_: string, entry: string, args: unknown[]) => key(entry, args)),
        getRawStorageKeys: vi.fn(async (prefix: string) =>
            Object.entries(locks)
                .map(([netuid, hotkey]) => key('Lock', [COLDKEY, Number(netuid), hotkey]))
                .filter((full) => full.startsWith(prefix)),
        ),
        getStorage: vi.fn(async () => [
            [{ type: 'Short' }, 9],
            ...Object.keys(longs).map((netuid) => [{ type: 'BuyLong' }, Number(netuid)]),
        ]),
        batchGetStorage: vi.fn(async (_: string, entry: string, keys: unknown[][]) =>
            keys.map((args) =>
                entry === STORAGE.Lending.BuyLongLockedCollateral
                    ? longs[args[0] as number] && [longs[args[0] as number], MOCK_RAW_LOCK]
                    : perpetual.includes(args[1] as number)
                      ? false
                      : undefined,
            ),
        ),
        runtimeCall: vi.fn(async (_: string, __: string, [, netuid]: [string, number]) => readLock(netuid)),
    };
    vi.doMock('../chain', () => ({ getChainHandle: vi.fn().mockResolvedValue(chain) }));
    return chain;
}

describe('fetchLocksWithHotkeys', () => {
    const read = async () => (await import('../lock-state')).fetchLocksWithHotkeys('ws://test', COLDKEY);

    beforeEach(() => {
        vi.resetModules();
        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn(async () => [1, 64].map((netuid) => ({ netuid, hotkey: HOTKEY }))),
        }));
    });

    it('names the validator the chain keeps the lock under, whoever holds the first position', async () => {
        chainHolding({ locks: { 64: HOTKEY_2, 1: HOTKEY }, perpetual: [64] });
        expect(await read()).toEqual([
            {
                netuid: 1,
                lock: { lockedMassRao: '1000', conviction: '500', lastUpdate: 42, perpetual: false, hotkey: HOTKEY },
            },
            {
                netuid: 64,
                lock: { lockedMassRao: '1000', conviction: '500', lastUpdate: 42, perpetual: true, hotkey: HOTKEY_2 },
            },
        ]);
    });

    it('lists a lock that is wholly behind a long', async () => {
        chainHolding({ locks: { 1: HOTKEY }, longs: { 51: HOTKEY_2, 1: HOTKEY } });
        expect((await read()).map(({ netuid, lock }) => [netuid, lock.hotkey])).toEqual([
            [1, HOTKEY],
            [51, HOTKEY_2],
        ]);
    });

    it('reads the locks of a chain without lending', async () => {
        const chain = chainHolding({ locks: { 1: HOTKEY_2 }, lending: false });
        expect((await read()).map(({ lock }) => lock.hotkey)).toEqual([HOTKEY_2]);
        expect(chain.getStorage).not.toHaveBeenCalled();
    });

    it('asks for the keys once, the policies once and each lock once', async () => {
        const chain = chainHolding({ locks: { 1: HOTKEY, 64: HOTKEY_2 } });
        await read();
        expect(chain.getRawStorageKeys).toHaveBeenCalledTimes(1);
        expect(chain.batchGetStorage.mock.calls).toEqual([
            [
                PALLETS.SubtensorModule,
                STORAGE.SubtensorModule.DecayingLock,
                [
                    [COLDKEY, 1],
                    [COLDKEY, 64],
                ],
            ],
        ]);
        expect(chain.runtimeCall.mock.calls.map(([, , args]) => args)).toEqual([
            [COLDKEY, 1],
            [COLDKEY, 64],
        ]);
    });

    it('reads nothing more without a lock', async () => {
        const chain = chainHolding({});
        expect(await read()).toEqual([]);
        expect(chain.runtimeCall).not.toHaveBeenCalled();
    });

    it('leaves out a lock the runtime no longer counts', async () => {
        const readLock = async (netuid: number) => (netuid === 1 ? undefined : MOCK_RAW_LOCK);
        chainHolding({ locks: { 1: HOTKEY, 64: HOTKEY_2 }, readLock });
        expect((await read()).map(({ netuid }) => netuid)).toEqual([64]);
    });

    it('fails with a lock it cannot read, rather than leave it out', async () => {
        const readLock = async (netuid: number) => {
            if (netuid === 51) throw new Error('Connection lost');
            return MOCK_RAW_LOCK;
        };
        chainHolding({ locks: { 51: HOTKEY, 64: HOTKEY_2 }, readLock });
        await expect(read()).rejects.toThrow('Connection lost');
    });

    it.each([
        ['tries again after a rate limit', 1],
        ['gives up after the last retry', Infinity],
    ])('%s', async (_, refusals) => {
        let refused = 0;
        chainHolding({
            locks: { 1: HOTKEY },
            readLock: async () => {
                if (refused++ < refusals) throw RATE_LIMIT;
                return MOCK_RAW_LOCK;
            },
        });
        const { fetchLocksWithHotkeys } = await import('../lock-state');
        vi.useFakeTimers();
        try {
            const told = fetchLocksWithHotkeys('ws://test', COLDKEY).then(
                (locks) => locks.length,
                (err: Error) => err.message,
            );
            await vi.runAllTimersAsync();
            expect(await told).toBe(refusals === 1 ? 1 : RATE_LIMIT.message);
        } finally {
            vi.useRealTimers();
        }
    });
});
