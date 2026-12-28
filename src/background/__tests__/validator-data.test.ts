/**
 * Unit tests for validator-data (ChainHandle-based implementation).
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RECOMMENDED_IDENTITIES } from '../../shared/constants';

const mockRuntimeCall = vi.fn();
const mockGetStorage = vi.fn();

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        getStorage: vi.fn(),
        runtimeCall: vi.fn(),
        endpoint: 'wss://test',
    };
    return { mockChainHandle: ch };
});

// A batch gives what each of its keys would be read as alone.
mockChainHandle.batchGetStorage = vi.fn((pallet: string, entry: string, keys: unknown[][]) =>
    Promise.all(keys.map((key) => mockGetStorage(pallet, entry, key))),
);

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(() => Promise.resolve(mockChainHandle)),
}));

vi.mock('../chain/pallets', () => ({
    PALLETS: { SubtensorModule: 'SubtensorModule' },
    STORAGE: {
        SubtensorModule: {
            Owner: 'Owner',
            IdentitiesV2: 'IdentitiesV2',
        },
    },
    RUNTIME_APIS: { SubnetInfoRuntimeApi: 'SubnetInfoRuntimeApi' },
    RUNTIME_API_METHODS: {
        SubnetInfoRuntimeApi: { getSelectiveMechagraph: 'get_selective_mechagraph' },
    },
}));

const { fetchStakePositions } = vi.hoisted(() => ({ fetchStakePositions: vi.fn() }));
vi.mock('../balance', () => ({ fetchStakePositions }));

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

describe('fetchSubnetValidators', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        mockChainHandle.runtimeCall = mockRuntimeCall;
        mockChainHandle.getStorage = mockGetStorage;
    });

    it('returns validator hotkeys mapped from UIDs', async () => {
        mockRuntimeCall.mockResolvedValue({
            hotkeys: ['5HotA', '5HotB', '5HotC', '5HotD'],
            validators: [0, 2],
        });

        const { fetchSubnetValidators, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const result = await fetchSubnetValidators(1, 'wss://test');
        expect(result).toEqual(['5HotA', '5HotC']);
        expect(mockRuntimeCall).toHaveBeenCalledWith('SubnetInfoRuntimeApi', 'get_selective_mechagraph', [
            1,
            0,
            [52, 72],
        ]);
    });

    it('returns empty when result is null', async () => {
        mockRuntimeCall.mockResolvedValue(null);

        const { fetchSubnetValidators, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const result = await fetchSubnetValidators(1, 'wss://test');
        expect(result).toEqual([]);
    });

    it('filters out-of-bounds UIDs', async () => {
        mockRuntimeCall.mockResolvedValue({
            hotkeys: ['5HotA', '5HotB'],
            validators: [0, 5, -1, 1],
        });

        const { fetchSubnetValidators, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const result = await fetchSubnetValidators(1, 'wss://test');
        expect(result).toEqual(['5HotA', '5HotB']);
    });

    it('uses cache on second call', async () => {
        mockRuntimeCall.mockResolvedValue({
            hotkeys: ['5HotA'],
            validators: [0],
        });

        const { fetchSubnetValidators, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        await fetchSubnetValidators(1, 'wss://test');
        await fetchSubnetValidators(1, 'wss://test');
        expect(mockRuntimeCall).toHaveBeenCalledTimes(1);
    });

    it('throws when runtime call fails', async () => {
        mockRuntimeCall.mockRejectedValue(new Error('runtime unavailable'));

        const { fetchSubnetValidators, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        await expect(fetchSubnetValidators(1, 'wss://test')).rejects.toThrow('unavailable');
    });
});

describe('getValidatorNames', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        mockChainHandle.runtimeCall = mockRuntimeCall;
        mockChainHandle.getStorage = mockGetStorage;
    });

    it('resolves names via owner → identitiesV2', async () => {
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string, keys: unknown[]) => {
            const key = String(keys[0]);
            if (entry === 'Owner') {
                const ownerMap: Record<string, string> = { '5HotA': '5Cold1', '5HotB': '5Cold2' };
                return ownerMap[key] ?? '';
            }
            if (entry === 'IdentitiesV2') {
                const idMap: Record<string, Record<string, unknown>> = {
                    '5Cold1': { name: 'Alice' },
                    '5Cold2': { name: '0x426f62' },
                };
                return idMap[key] ?? null;
            }
            return null;
        });

        const { getValidatorNames, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const names = await getValidatorNames(['5HotA', '5HotB'], 'wss://test');
        expect(names['5HotA']).toBe('Alice');
        expect(names['5HotB']).toBe('Bob');
    });

    it('gives a name as every product prints it, and none for one that reads as an address', async () => {
        const written: Record<string, string> = {
            '5Cold1': 'safe\u202ereversed',
            '5Cold2': '5Grwva…utQY',
            '5Cold3': 'x'.repeat(40),
        };
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string, [key]: string[]) =>
            entry === 'Owner' ? key.replace('Hot', 'Cold') : { name: `0x${Buffer.from(written[key]).toString('hex')}` },
        );
        const { getValidatorNames, getColdkeyNames, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const printed = ['safereversed', '', `${'x'.repeat(31)}…`];
        const read = (keys: string[], names: Record<string, string>) => keys.map((key) => names[key]);
        const hotkeys = ['5Hot1', '5Hot2', '5Hot3'];
        expect(read(hotkeys, await getValidatorNames(hotkeys, 'wss://test'))).toEqual(printed);
        const coldkeys = Object.keys(written);
        expect(read(coldkeys, await getColdkeyNames(coldkeys, 'wss://test'))).toEqual(printed);
    });

    it('prints the name of a recommended validator on its own keys alone, and the address elsewhere', async () => {
        const [kusanagi, , foundation] = RECOMMENDED_IDENTITIES;
        const [HOTKEY, COLDKEY, LATER] = [1, 2, 3].map((byte) => encodeAddress(new Uint8Array(32).fill(byte), 42));
        const owners: Record<string, string> = {
            [kusanagi.hotkey]: LATER,
            [foundation.hotkey]: foundation.coldkey,
            [HOTKEY]: COLDKEY,
        };
        const written: Record<string, string> = {
            [LATER]: 'Kusanagi',
            [foundation.coldkey]: 'Openτensor Foundaτion',
            [COLDKEY]: 'Kusanagi Validator',
        };
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string, [key]: string[]) =>
            entry === 'Owner' ? owners[key] : { name: written[key] },
        );
        const { getValidatorNames, getColdkeyNames, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        expect(await getValidatorNames(Object.keys(owners), 'wss://test')).toEqual({
            [kusanagi.hotkey]: 'Kusanagi',
            [foundation.hotkey]: 'Openτensor Foundaτion',
            [HOTKEY]: '',
        });
        expect(await getColdkeyNames([foundation.coldkey, COLDKEY], 'wss://test')).toEqual({
            [foundation.coldkey]: 'Openτensor Foundaτion',
            [COLDKEY]: '',
        });
    });

    it('returns empty string for empty identities', async () => {
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string, keys: unknown[]) => {
            if (entry === 'Owner') return '5Cold1';
            if (entry === 'IdentitiesV2') return null;
            return null;
        });

        const { getValidatorNames, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const names = await getValidatorNames(['5HotA'], 'wss://test');
        expect(names['5HotA']).toBe('');
    });

    it('asks once for the owners and once for their names, and gives none to a hotkey without an owner', async () => {
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string, [key]: string[]) =>
            entry === 'Owner' ? { '5HotA': '5Cold1', '5HotC': '5Cold2' }[key] : { name: `Owner ${key}` },
        );
        const { getValidatorNames } = await import('../validator-data');
        expect(await getValidatorNames(['5HotA', '5HotB', '5HotC'], 'wss://test')).toEqual({
            '5HotA': 'Owner 5Cold1',
            '5HotB': '',
            '5HotC': 'Owner 5Cold2',
        });
        expect(mockChainHandle.batchGetStorage.mock.calls).toEqual([
            ['SubtensorModule', 'Owner', [['5HotA'], ['5HotB'], ['5HotC']]],
            ['SubtensorModule', 'IdentitiesV2', [['5Cold1'], ['5Cold2']]],
        ]);
    });

    it('asks again for a name that it could not read, and only for that one', async () => {
        const names = { '5Cold1': 'Alice', '5Cold2': 'Bob' };
        const answer = async (_pallet: string, entry: string, [key]: string[]) =>
            entry === 'Owner' ? key.replace('Hot', 'Cold') : { name: names[key as keyof typeof names] };
        const { getValidatorNames } = await import('../validator-data');
        mockGetStorage.mockImplementation(answer);
        expect(await getValidatorNames(['5Hot1'], 'wss://test')).toEqual({ '5Hot1': 'Alice' });
        mockGetStorage.mockRejectedValue(new Error('Connection lost'));
        expect(await getValidatorNames(['5Hot1', '5Hot2'], 'wss://test')).toEqual({ '5Hot1': 'Alice', '5Hot2': '' });
        mockGetStorage.mockReset().mockImplementation(answer);
        expect(await getValidatorNames(['5Hot1', '5Hot2'], 'wss://test')).toEqual({ '5Hot1': 'Alice', '5Hot2': 'Bob' });
        expect(mockGetStorage.mock.calls.map(([, entry, keys]) => [entry, ...keys])).toEqual([
            ['Owner', '5Hot2'],
            ['IdentitiesV2', '5Cold2'],
        ]);
    });

    it('keeps the names of a network to itself, for a day', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            const { getValidatorNames } = await import('../validator-data');
            const { VALIDATOR_NAME_CACHE_TTL_MS } = await import('../../shared/constants');
            const named = (name: string) =>
                mockGetStorage.mockImplementation(async (_pallet: string, entry: string) =>
                    entry === 'Owner' ? '5Cold1' : { name },
                );
            named('Alice');
            expect(await getValidatorNames(['5Hot1'], 'wss://a')).toEqual({ '5Hot1': 'Alice' });
            named('Bob');
            expect(await getValidatorNames(['5Hot1'], 'wss://b')).toEqual({ '5Hot1': 'Bob' });
            expect(await getValidatorNames(['5Hot1'], 'wss://a')).toEqual({ '5Hot1': 'Alice' });
            now.mockReturnValue(1_000_000 + VALIDATOR_NAME_CACHE_TTL_MS);
            expect(await getValidatorNames(['5Hot1'], 'wss://a')).toEqual({ '5Hot1': 'Bob' });
        } finally {
            now.mockRestore();
        }
    });

    it('returns empty for empty input', async () => {
        const { getValidatorNames } = await import('../validator-data');
        const names = await getValidatorNames([], 'wss://test');
        expect(names).toEqual({});
    });

    it('handles RPC error gracefully', async () => {
        mockGetStorage.mockRejectedValue(new Error('Connection lost'));

        const { getValidatorNames, clearValidatorCache } = await import('../validator-data');
        clearValidatorCache();
        const names = await getValidatorNames(['5HotA'], 'wss://test');
        expect(names['5HotA']).toBe('');
    });
});

describe('getOrderValidatorName', () => {
    const [HELD, ON_ROOT, ALSO_ON_ROOT, BEYOND, ACCOUNT] = [1, 2, 3, 4, 5].map((byte) =>
        encodeAddress(new Uint8Array(32).fill(byte), 42),
    );
    const RPC = 'wss://test';

    beforeEach(() => {
        vi.resetAllMocks();
        vi.resetModules();
        mockChainHandle.runtimeCall = mockRuntimeCall;
        mockChainHandle.getStorage = mockGetStorage;
        fetchStakePositions.mockResolvedValue([{ hotkey: HELD }, { hotkey: ON_ROOT }, { hotkey: HELD }]);
        // A member of the root network counts whether or not it validates there.
        mockRuntimeCall.mockResolvedValue({ hotkeys: [ON_ROOT, ALSO_ON_ROOT], validators: [0] });
        // Each hotkey is its own owner, who is named after it.
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string, [key]: string[]) =>
            entry === 'Owner' ? key : { name: `Named ${key.slice(-3)}` },
        );
    });

    /** What the node is asked, in a fresh worker, to name `hotkey`, and the name. */
    const nameOf = async (hotkey: string) => {
        vi.resetModules();
        const reads = [mockRuntimeCall, mockChainHandle.batchGetStorage, fetchStakePositions];
        for (const read of reads) read.mockClear();
        const { getOrderValidatorName } = await import('../validator-data');
        const name = await getOrderValidatorName(hotkey, ACCOUNT, RPC);
        return { name, asked: reads.map((read) => read.mock.calls) };
    };

    it('names a validator of the root network, or of the account, and never tells the node which one', async () => {
        const hotkeys = [ON_ROOT, ALSO_ON_ROOT, HELD, BEYOND];
        const answers = [];
        for (const hotkey of hotkeys) answers.push(await nameOf(hotkey));
        const named = [ON_ROOT, ALSO_ON_ROOT, HELD].map((hotkey) => `Named ${hotkey.slice(-3)}`);
        expect(answers.map(({ name }) => name)).toEqual([...named, '']);
        const read = [[ON_ROOT], [ALSO_ON_ROOT], [HELD]];
        for (const { asked } of answers) {
            expect(asked).toEqual([
                [['SubnetInfoRuntimeApi', 'get_selective_mechagraph', [0, 0, [52, 72]]]],
                [
                    ['SubtensorModule', 'Owner', read],
                    ['SubtensorModule', 'IdentitiesV2', read],
                ],
                [[ACCOUNT, RPC]],
            ]);
        }
    });

    it('shares its reads between the names asked for together, and forgets a read that failed', async () => {
        const { getOrderValidatorName } = await import('../validator-data');
        const both = () => Promise.all([ON_ROOT, HELD].map((hotkey) => getOrderValidatorName(hotkey, ACCOUNT, RPC)));
        mockRuntimeCall.mockRejectedValueOnce(new Error('offline'));
        await expect(both()).rejects.toThrow('unavailable');
        for (const read of [mockRuntimeCall, fetchStakePositions]) read.mockClear();
        expect(await both()).toEqual([ON_ROOT, HELD].map((hotkey) => `Named ${hotkey.slice(-3)}`));
        expect(mockRuntimeCall).toHaveBeenCalledTimes(1);
        expect(fetchStakePositions).toHaveBeenCalledTimes(1);
        expect(mockChainHandle.batchGetStorage).toHaveBeenCalledTimes(2);
    });

    it('knows a validator under another prefix, and names the root network alone when the stakes are unread', async () => {
        const alternate = encodeAddress(new Uint8Array(32).fill(1), 0);
        expect((await nameOf(alternate)).name).toBe(`Named ${HELD.slice(-3)}`);
        fetchStakePositions.mockResolvedValue(null);
        expect((await nameOf(HELD)).name).toBe('');
        expect((await nameOf(ON_ROOT)).name).toBe(`Named ${ON_ROOT.slice(-3)}`);
    });
});

describe('getHotkeyOwners', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        mockChainHandle.runtimeCall = mockRuntimeCall;
        mockChainHandle.getStorage = mockGetStorage;
    });

    it('maps each hotkey to its owning coldkey via getStorage', async () => {
        mockGetStorage.mockImplementation(async (_pallet: string, _entry: string, keys: unknown[]) => {
            const map: Record<string, string> = { '5HotA': '5Cold1', '5HotB': '5Cold2' };
            return map[String(keys[0])] ?? '';
        });

        const { getHotkeyOwners } = await import('../validator-data');
        const owners = await getHotkeyOwners(['5HotA', '5HotB'], 'wss://test');
        expect(mockGetStorage).toHaveBeenCalledWith('SubtensorModule', 'Owner', ['5HotA']);
        expect(mockGetStorage).toHaveBeenCalledWith('SubtensorModule', 'Owner', ['5HotB']);
        expect(owners).toEqual({ '5HotA': '5Cold1', '5HotB': '5Cold2' });
    });

    it('deduplicates hotkeys before querying', async () => {
        mockGetStorage.mockResolvedValue('5Cold1');

        const { getHotkeyOwners } = await import('../validator-data');
        const owners = await getHotkeyOwners(['5HotA', '5HotA'], 'wss://test');
        expect(mockGetStorage).toHaveBeenCalledTimes(1);
        expect(owners).toEqual({ '5HotA': '5Cold1' });
    });

    it('returns empty for empty input without querying', async () => {
        const { getHotkeyOwners } = await import('../validator-data');
        const owners = await getHotkeyOwners([], 'wss://test');
        expect(owners).toEqual({});
        expect(mockGetStorage).not.toHaveBeenCalled();
    });

    it('handles RPC error gracefully', async () => {
        mockGetStorage.mockRejectedValue(new Error('Connection lost'));

        const { getHotkeyOwners } = await import('../validator-data');
        const owners = await getHotkeyOwners(['5HotA'], 'wss://test');
        expect(owners['5HotA']).toBe('');
    });
});

describe('getColdkeyNames', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.resetModules();
        mockChainHandle.getStorage = mockGetStorage;
    });

    it('resolves coldkey identity directly and shares the validator owner identity cache', async () => {
        mockGetStorage.mockImplementation(async (_pallet: string, entry: string) =>
            entry === 'Owner' ? '5Cold1' : { name: '0x416c696365' },
        );
        const { getValidatorNames, getColdkeyNames } = await import('../validator-data');
        expect(await getValidatorNames(['5HotA'], 'wss://test')).toEqual({ '5HotA': 'Alice' });
        mockGetStorage.mockClear();
        expect(await getColdkeyNames(['5Cold1'], 'wss://test')).toEqual({ '5Cold1': 'Alice' });
        expect(mockGetStorage).not.toHaveBeenCalled();
    });

    it('does not resolve a coldkey through Owner or substitute a validator name', async () => {
        mockGetStorage.mockResolvedValue(null);
        const { getColdkeyNames } = await import('../validator-data');
        expect(await getColdkeyNames(['5Cold1'], 'wss://test')).toEqual({ '5Cold1': '' });
        expect(mockGetStorage).toHaveBeenCalledExactlyOnceWith('SubtensorModule', 'IdentitiesV2', ['5Cold1']);
    });

    it('isolates identities by endpoint, expires them and clears them with validator caches', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            mockGetStorage.mockResolvedValue({ name: 'Alice' });
            const { getColdkeyNames, clearValidatorCache } = await import('../validator-data');
            const { VALIDATOR_NAME_CACHE_TTL_MS } = await import('../../shared/constants');
            await getColdkeyNames(['5Cold1'], 'wss://a');
            mockGetStorage.mockResolvedValue({ name: 'Bob' });
            expect(await getColdkeyNames(['5Cold1'], 'wss://b')).toEqual({ '5Cold1': 'Bob' });
            expect(await getColdkeyNames(['5Cold1'], 'wss://a')).toEqual({ '5Cold1': 'Alice' });
            now.mockReturnValue(1_000_000 + VALIDATOR_NAME_CACHE_TTL_MS);
            expect(await getColdkeyNames(['5Cold1'], 'wss://a')).toEqual({ '5Cold1': 'Bob' });
            clearValidatorCache();
            mockGetStorage.mockClear();
            await getColdkeyNames(['5Cold1'], 'wss://a');
            expect(mockGetStorage).toHaveBeenCalledTimes(1);
        } finally {
            now.mockRestore();
        }
    });

    it('shares cached identity across SS58 prefixes', async () => {
        const { encodeAddress } = await import('@polkadot/util-crypto');
        const key = new Uint8Array(32).fill(11);
        const first = encodeAddress(key, 42);
        const alternate = encodeAddress(key, 0);
        mockGetStorage.mockResolvedValue({ name: 'Alice' });
        const { getColdkeyNames } = await import('../validator-data');
        expect(await getColdkeyNames([first, alternate, first], 'wss://test')).toEqual({
            [first]: 'Alice',
            [alternate]: 'Alice',
        });
        expect(await getColdkeyNames([alternate], 'wss://test')).toEqual({ [alternate]: 'Alice' });
        expect(mockGetStorage).toHaveBeenCalledTimes(1);
    });

    it.each([
        [null, ''],
        [{}, ''],
        [{ name: 'Alice' }, 'Alice'],
        [{ name: '0x416c696365' }, 'Alice'],
        [{ name: [65, 108, 105, 99, 101] }, 'Alice'],
    ])('decodes coldkey identity %j', async (identity, name) => {
        mockGetStorage.mockResolvedValue(identity);
        const { getColdkeyNames } = await import('../validator-data');
        expect(await getColdkeyNames(['5Cold1'], 'wss://test')).toEqual({ '5Cold1': name });
    });

    it('does not cache RPC failures', async () => {
        const { getColdkeyNames } = await import('../validator-data');
        expect(await getColdkeyNames([], 'wss://test')).toEqual({});
        mockGetStorage.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ name: 'Alice' });
        await expect(getColdkeyNames(['5Cold1'], 'wss://test')).rejects.toThrow('offline');
        expect(await getColdkeyNames(['5Cold1'], 'wss://test')).toEqual({ '5Cold1': 'Alice' });
    });
    it('keeps 64 concurrent endpoint identities isolated when storage resolves in reverse order', async () => {
        const pending: ((value: { name: string }) => void)[] = [];
        mockGetStorage.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
        const { getColdkeyNames } = await import('../validator-data');
        const requests = Array.from({ length: 64 }, (_, i) => getColdkeyNames(['5Cold1'], `wss://network-${i}`));
        await vi.waitFor(() => expect(pending).toHaveLength(64));
        for (let i = pending.length - 1; i >= 0; i--) pending[i]({ name: `Name ${i}` });
        const results = await Promise.all(requests);
        mockGetStorage.mockClear();
        for (let i = 0; i < requests.length; i++) {
            expect(results[i]).toEqual({ '5Cold1': `Name ${i}` });
            expect(await getColdkeyNames(['5Cold1'], `wss://network-${i}`)).toEqual(results[i]);
        }
        expect(mockGetStorage).not.toHaveBeenCalled();
    });
});
