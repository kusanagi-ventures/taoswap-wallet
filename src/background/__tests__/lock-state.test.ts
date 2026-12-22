/**
 * Unit tests for lock-state module (src/background/__tests__/lock-state.test.ts).
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it, vi, beforeEach } from 'vitest';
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

function makePosition(netuid: number, hotkey: string) {
    return { netuid, hotkey, alphaAmount: 1.0, taoValue: 1.0, alphaAmountRao: '1000000000' };
}

describe('fetchLocksWithHotkeys', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('returns empty array when fetchStakePositions returns null', async () => {
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn().mockResolvedValue(null) }));
        vi.doMock('../chain', () => ({ getChainHandle: vi.fn() }));
        const { fetchLocksWithHotkeys } = await import('../lock-state');
        expect(await fetchLocksWithHotkeys('ws://test', COLDKEY)).toEqual([]);
    });

    it('returns empty array when fetchStakePositions returns empty', async () => {
        vi.doMock('../balance', () => ({ fetchStakePositions: vi.fn().mockResolvedValue([]) }));
        vi.doMock('../chain', () => ({ getChainHandle: vi.fn() }));
        const { fetchLocksWithHotkeys } = await import('../lock-state');
        expect(await fetchLocksWithHotkeys('ws://test', COLDKEY)).toEqual([]);
    });

    it('uses batchGetStorage for DecayingLock + runtimeCall per netuid (no state_getKeys)', async () => {
        // batchGetStorage returns [false] for netuid 1: stored false (0x00) = perpetual
        const mockBatchGetStorage = vi.fn().mockResolvedValue([false]);
        const mockRuntimeCall = vi.fn().mockResolvedValue(MOCK_RAW_LOCK);

        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([makePosition(1, HOTKEY)]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: mockBatchGetStorage,
                runtimeCall: mockRuntimeCall,
            }),
        }));

        const { fetchLocksWithHotkeys } = await import('../lock-state');
        const result = await fetchLocksWithHotkeys('ws://test', COLDKEY);

        expect(result).toHaveLength(1);
        expect(result[0].netuid).toBe(1);
        expect(result[0].lock.lockedMassRao).toBe('1000');
        expect(result[0].lock.conviction).toBe('500');
        expect(result[0].lock.lastUpdate).toBe(42);
        expect(result[0].lock.perpetual).toBe(true); // false stored = perpetual
        expect(result[0].lock.hotkey).toBe(HOTKEY);

        // 1 batchGetStorage (DecayingLock batch) + 1 runtimeCall (get_coldkey_lock)
        expect(mockBatchGetStorage).toHaveBeenCalledTimes(1);
        expect(mockBatchGetStorage).toHaveBeenCalledWith(
            PALLETS.SubtensorModule,
            STORAGE.SubtensorModule.DecayingLock,
            [[COLDKEY, 1]],
        );
        expect(mockRuntimeCall).toHaveBeenCalledTimes(1);
        expect(mockRuntimeCall).toHaveBeenCalledWith(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getColdkeyLock,
            [COLDKEY, 1],
        );
    });

    it('resolves hotkey from positions by netuid (not from storage key)', async () => {
        // batchGetStorage returns [undefined]: key absent = decaying
        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([makePosition(5, HOTKEY_2)]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: vi.fn().mockResolvedValue([undefined]),
                runtimeCall: vi.fn().mockResolvedValue(MOCK_RAW_LOCK),
            }),
        }));

        const { fetchLocksWithHotkeys } = await import('../lock-state');
        const result = await fetchLocksWithHotkeys('ws://test', COLDKEY);

        expect(result).toHaveLength(1);
        expect(result[0].lock.hotkey).toBe(HOTKEY_2);
        // perpetual=false: DecayingLock absent = decaying
        expect(result[0].lock.perpetual).toBe(false);
    });

    it('deduplicates netuids — only 1 runtimeCall per unique netuid', async () => {
        const mockRuntimeCall = vi
            .fn()
            .mockResolvedValueOnce(MOCK_RAW_LOCK) // netuid 1: valid
            .mockResolvedValueOnce(undefined); // netuid 2: None

        // batchGetStorage returns [undefined, undefined] for both netuids
        const mockBatchGetStorage = vi.fn().mockResolvedValue([undefined, undefined]);

        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([
                makePosition(1, HOTKEY),
                makePosition(1, HOTKEY_2), // duplicate netuid 1
                makePosition(2, HOTKEY),
            ]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: mockBatchGetStorage,
                runtimeCall: mockRuntimeCall,
            }),
        }));

        const { fetchLocksWithHotkeys } = await import('../lock-state');
        const result = await fetchLocksWithHotkeys('ws://test', COLDKEY);

        // netuid 1 has a lock; netuid 2 returns None
        expect(result).toHaveLength(1);
        expect(result[0].netuid).toBe(1);
        // 1 batchGetStorage + 2 runtimeCalls (deduped: not 3)
        expect(mockBatchGetStorage).toHaveBeenCalledTimes(1);
        expect(mockRuntimeCall).toHaveBeenCalledTimes(2);
    });

    it('skips subnet when runtimeCall returns None (undefined)', async () => {
        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([makePosition(1, HOTKEY)]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: vi.fn().mockResolvedValue([undefined]),
                runtimeCall: vi.fn().mockResolvedValue(undefined),
            }),
        }));

        const { fetchLocksWithHotkeys } = await import('../lock-state');
        expect(await fetchLocksWithHotkeys('ws://test', COLDKEY)).toEqual([]);
    });

    it('propagates rate-limit error from runtimeCall to trigger retry', async () => {
        const rateLimitErr = new Error('Storage work rate limit exceeded');

        const mockBatchGetStorage = vi
            .fn()
            .mockResolvedValueOnce([undefined]) // First attempt: DecayingLock OK
            .mockResolvedValueOnce([undefined]); // Second attempt (retry): DecayingLock OK

        const mockRuntimeCall = vi
            .fn()
            .mockRejectedValueOnce(rateLimitErr) // First attempt: rate-limit
            .mockResolvedValueOnce(MOCK_RAW_LOCK); // Second attempt (retry): success

        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([makePosition(1, HOTKEY)]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: mockBatchGetStorage,
                runtimeCall: mockRuntimeCall,
            }),
        }));

        vi.useFakeTimers();
        try {
            const { fetchLocksWithHotkeys } = await import('../lock-state');
            const promise = fetchLocksWithHotkeys('ws://test', COLDKEY);
            const assertion = promise.then((r) => {
                expect(r).toHaveLength(1);
                expect(r[0].lock.lockedMassRao).toBe('1000');
            });
            await vi.runAllTimersAsync();
            await assertion;
            // 2 batchGetStorage (once per attempt) + 2 runtimeCall (reject then resolve)
            expect(mockBatchGetStorage).toHaveBeenCalledTimes(2);
            expect(mockRuntimeCall).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('throws after all retries are exhausted (persistent rate limit)', async () => {
        const rateLimitErr = new Error('Storage work rate limit exceeded');

        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([makePosition(1, HOTKEY)]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: vi.fn().mockResolvedValue([undefined]),
                runtimeCall: vi.fn().mockRejectedValue(rateLimitErr),
            }),
        }));

        vi.useFakeTimers();
        try {
            const { fetchLocksWithHotkeys } = await import('../lock-state');
            const promise = fetchLocksWithHotkeys('ws://test', COLDKEY);
            const assertion = expect(promise).rejects.toThrow('Storage work rate limit exceeded');
            await vi.runAllTimersAsync();
            await assertion;
        } finally {
            vi.useRealTimers();
        }
    });

    it('skips subnet on non-rate-limit RPC error (other netuids succeed)', async () => {
        const mockRuntimeCall = vi
            .fn()
            .mockRejectedValueOnce(new Error('Connection lost')) // netuid 1: transient error
            .mockResolvedValueOnce(MOCK_RAW_LOCK); // netuid 2: success

        vi.doMock('../balance', () => ({
            fetchStakePositions: vi.fn().mockResolvedValue([makePosition(1, HOTKEY), makePosition(2, HOTKEY_2)]),
        }));
        vi.doMock('../chain', () => ({
            getChainHandle: vi.fn().mockResolvedValue({
                batchGetStorage: vi.fn().mockResolvedValue([undefined, undefined]),
                runtimeCall: mockRuntimeCall,
            }),
        }));

        const { fetchLocksWithHotkeys } = await import('../lock-state');
        const result = await fetchLocksWithHotkeys('ws://test', COLDKEY);

        // netuid 1 skipped (transient error); netuid 2 returned
        expect(result).toHaveLength(1);
        expect(result[0].netuid).toBe(2);
        expect(result[0].lock.hotkey).toBe(HOTKEY_2);
    });
});
