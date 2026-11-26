/**
 * Unit tests for proxy-filter.ts (Phase 3).
 */
import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
    canProxyPerform,
    getProxyTypeName,
    getProxyTypeIndex,
    getProxyFilterData,
    _setCache,
    _getCache,
    _parseProxyFilterCallForTest,
    type CachedProxyFilterData,
    type ProxyFilterInfo,
} from '../proxy-filter';
import * as chainMetadata from '../chain/metadata';
import { SUBTENSOR_MODULE_PALLET } from '../../shared/constants';
import { PROXY_FILTER_CACHE_TTL_MS } from '../../shared/constants';
import { PROXY_CONDITION_KIND } from '../../shared/proxy-filter';
import {
    SMALL_TRANSFER_BALANCES_CALL_JSON,
    SMALL_TRANSFER_LIMIT_RAO,
    SMALL_TRANSFER_STAKE_CALL_JSON,
    SUDO_UNCHECKED_SET_CODE_CALL_JSON,
} from '../../shared/__tests__/fixtures/proxy-filter-conditions';
import {
    PROXY_FILTERS_RUNTIME_JSON,
    PROXY_TYPES_RUNTIME_JSON,
} from '../../shared/__tests__/fixtures/proxy-filters-432';

const BITTENSOR_TYPES: CachedProxyFilterData['types'] = [
    { name: 'Any', index: 0, deprecated: false },
    { name: 'Owner', index: 1, deprecated: false },
    { name: 'NonCritical', index: 2, deprecated: false },
    { name: 'NonTransfer', index: 3, deprecated: false },
    { name: 'Senate', index: 4, deprecated: true },
    { name: 'NonFungible', index: 5, deprecated: false },
    { name: 'Triumvirate', index: 6, deprecated: true },
    { name: 'Governance', index: 7, deprecated: true },
    { name: 'Staking', index: 8, deprecated: false },
];

beforeEach(() => {
    _setCache(null);
});

// ── canProxyPerform ──

describe('canProxyPerform', () => {
    it('returns true when no filter matches the proxy type', () => {
        const filters: ProxyFilterInfo[] = [{ proxyType: 'Staking', mode: 'Allow', calls: [] }];
        expect(canProxyPerform(filters, 'Any', 'Balances', 'transferKeepAlive')).toBe(true);
    });

    it('AllowAll returns true for any call', () => {
        const filters: ProxyFilterInfo[] = [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }];
        expect(canProxyPerform(filters, 'Any', 'Balances', 'transferKeepAlive')).toBe(true);
        expect(canProxyPerform(filters, 'Any', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(true);
    });

    it('Allow mode with an empty list denies every call', () => {
        const filters: ProxyFilterInfo[] = [{ proxyType: 'Senate', mode: 'Allow', calls: [] }];
        expect(canProxyPerform(filters, 'Senate', 'Balances', 'transferKeepAlive')).toBe(false);
        expect(canProxyPerform(filters, 'Senate', 'System', 'remark')).toBe(false);
    });

    it('Allow mode returns true only for calls in the list', () => {
        const filters: ProxyFilterInfo[] = [
            {
                proxyType: 'Staking',
                mode: 'Allow',
                calls: [
                    { palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStake' },
                    { palletName: SUBTENSOR_MODULE_PALLET, callName: 'removeStake' },
                ],
            },
        ];
        expect(canProxyPerform(filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(true);
        expect(canProxyPerform(filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'removeStake')).toBe(true);
        expect(canProxyPerform(filters, 'Staking', 'Balances', 'transferKeepAlive')).toBe(false);
    });

    it('matches wildcard call rules for an entire pallet', () => {
        const filters: ProxyFilterInfo[] = [
            {
                proxyType: 'SmallTransfer',
                mode: 'Allow',
                calls: [{ palletName: 'Balances', callName: '*' }],
            },
        ];
        expect(canProxyPerform(filters, 'SmallTransfer', 'Balances', 'transferKeepAlive')).toBe(true);
        expect(canProxyPerform(filters, 'SmallTransfer', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(false);
    });

    it('returns true when filters array is empty', () => {
        expect(canProxyPerform([], 'Any', 'Balances', 'transfer')).toBe(true);
    });
});

describe('parseProxyFilterCall canonical names (A0)', () => {
    it('canonicalizes PascalCase runtime pallet/call to polkadot.js camelCase', () => {
        const parsed = _parseProxyFilterCallForTest({
            palletName: 'SubtensorModule',
            callName: 'add_stake_limit',
        });
        expect(parsed).toEqual({ palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStakeLimit' });
    });

    it('matches decoder meta.section form in canProxyPerform', () => {
        const filters: ProxyFilterInfo[] = [
            {
                proxyType: 'Staking',
                mode: 'Allow',
                calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStake' }],
            },
        ];
        expect(canProxyPerform(filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(true);
    });

    it('preserves wildcard call name', () => {
        const parsed = _parseProxyFilterCallForTest({ palletName: 'Balances', callName: null });
        expect(parsed?.callName).toBe('*');
    });
});

describe('parseProxyFilterCall condition (B2)', () => {
    it('parses ParamLessThan from live-node JSON fixture', () => {
        const parsed = _parseProxyFilterCallForTest(SMALL_TRANSFER_BALANCES_CALL_JSON);
        expect(parsed?.palletName).toBe('balances');
        expect(parsed?.callName).toBe('transferKeepAlive');
        expect(parsed?.condition).toEqual({
            kind: PROXY_CONDITION_KIND.paramLessThan,
            paramName: 'value',
            limitRao: SMALL_TRANSFER_LIMIT_RAO.toString(),
        });
    });

    it('parses ParamLessThan on alpha_amount for transfer_stake', () => {
        const parsed = _parseProxyFilterCallForTest(SMALL_TRANSFER_STAKE_CALL_JSON);
        expect(parsed?.palletName).toBe(SUBTENSOR_MODULE_PALLET);
        expect(parsed?.callName).toBe('transferStake');
        expect(parsed?.condition).toEqual({
            kind: PROXY_CONDITION_KIND.paramLessThan,
            paramName: 'alphaAmount',
            limitRao: SMALL_TRANSFER_LIMIT_RAO.toString(),
        });
    });

    it('parses NestedCallMustBe from live-node JSON fixture', () => {
        const parsed = _parseProxyFilterCallForTest({
            palletName: 'Sudo',
            callName: 'sudo_unchecked_weight',
            ...SUDO_UNCHECKED_SET_CODE_CALL_JSON,
        });
        expect(parsed?.condition).toEqual({
            kind: PROXY_CONDITION_KIND.nestedCallMustBe,
            palletName: 'system',
            callName: 'setCode',
        });
    });

    it('maps unrecognized condition variant to Unsupported', () => {
        const parsed = _parseProxyFilterCallForTest({
            palletName: 'Balances',
            callName: 'transfer',
            constraint: { futureVariant: { foo: 1 } },
        });
        expect(parsed?.condition?.kind).toBe(PROXY_CONDITION_KIND.unsupported);
    });

    it('omits condition when constraint is null', () => {
        const parsed = _parseProxyFilterCallForTest({
            palletName: 'Balances',
            callName: 'transfer',
            constraint: null,
        });
        expect(parsed?.condition).toBeUndefined();
    });

    it('stores limitRao as decimal string for chrome.runtime messaging', () => {
        const parsed = _parseProxyFilterCallForTest(SMALL_TRANSFER_BALANCES_CALL_JSON);
        expect(parsed?.condition?.kind).toBe(PROXY_CONDITION_KIND.paramLessThan);
        if (parsed?.condition?.kind === PROXY_CONDITION_KIND.paramLessThan) {
            expect(typeof parsed.condition.limitRao).toBe('string');
            expect(parsed.condition.limitRao).toBe(SMALL_TRANSFER_LIMIT_RAO.toString());
        }
        expect(() =>
            JSON.stringify({
                filters: [{ proxyType: 'SmallTransfer', mode: 'Allow', calls: [parsed] }],
            }),
        ).not.toThrow();
    });
});

// ── getProxyTypeName ──

describe('getProxyTypeName', () => {
    it('returns name from cache', () => {
        _setCache({ specVersion: 100, types: BITTENSOR_TYPES, filters: [] });
        expect(getProxyTypeName(0)).toBe('Any');
        expect(getProxyTypeName(8)).toBe('Staking');
        expect(getProxyTypeName(4)).toBe('Senate');
    });

    it('returns Unknown(N) when cache is empty', () => {
        expect(getProxyTypeName(0)).toBe('Unknown(0)');
        expect(getProxyTypeName(99)).toBe('Unknown(99)');
    });

    it('returns Unknown(N) for index not in cache', () => {
        _setCache({ specVersion: 100, types: BITTENSOR_TYPES, filters: [] });
        expect(getProxyTypeName(99)).toBe('Unknown(99)');
    });
});

// ── getProxyTypeIndex ──

describe('getProxyTypeIndex', () => {
    it('returns correct index from cache', () => {
        _setCache({ specVersion: 100, types: BITTENSOR_TYPES, filters: [] });
        expect(getProxyTypeIndex('Any')).toBe(0);
        expect(getProxyTypeIndex('Staking')).toBe(8);
        expect(getProxyTypeIndex('Governance')).toBe(7);
    });

    it('throws on unknown type', () => {
        _setCache({ specVersion: 100, types: BITTENSOR_TYPES, filters: [] });
        expect(() => getProxyTypeIndex('InvalidType')).toThrow('Unknown ProxyType "InvalidType"');
    });

    it('throws when cache is not populated', () => {
        expect(() => getProxyTypeIndex('Any')).toThrow('Proxy filter cache not populated');
    });
});

// ── getProxyFilterData ──

describe('getProxyFilterData', () => {
    const mockChromeStorage = {
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
    };

    beforeEach(() => {
        vi.useRealTimers();
        vi.stubGlobal('chrome', {
            storage: { local: mockChromeStorage },
        });
        mockChromeStorage.get.mockResolvedValue({});
        mockChromeStorage.set.mockResolvedValue(undefined);
    });

    function makeChain(opts?: {
        specVersion?: number;
        genesisHash?: string;
        hasGetProxyFilters?: boolean;
        hasGetProxyTypes?: boolean;
        proxyTypes?: string[];
    }) {
        const specVersion = opts?.specVersion ?? 100;
        const genesisHash = opts?.genesisHash ?? '0xtest';
        const proxyTypes = opts?.proxyTypes ?? ['Any', 'Owner', 'NonCritical', 'Staking'];

        const runtimeCallMock = vi.fn(async (apiName: string, method: string, _args?: unknown[]) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                if (!opts?.hasGetProxyFilters) throw new Error('RuntimeApi not available');
                return [
                    { proxyType: 0, name: 'Any', deprecated: false, filterMode: { allowAll: null } },
                    {
                        proxyType: 8,
                        name: 'Staking',
                        deprecated: false,
                        filterMode: {
                            allow: [
                                { palletName: 'SubtensorModule', callName: 'addStakeLimit', constraint: null },
                                { palletName: 'SubtensorModule', callName: 'removeStakeLimit', constraint: null },
                            ],
                        },
                    },
                    {
                        proxyType: 3,
                        name: 'NonTransfer',
                        deprecated: false,
                        filterMode: {
                            allow: [{ palletName: 'SubtensorModule', callName: 'add_stake', constraint: null }],
                        },
                    },
                ];
            }
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_types') {
                if (!opts?.hasGetProxyTypes && !opts?.hasGetProxyFilters) {
                    return proxyTypes.map((name, i) => ({
                        name,
                        index: i,
                        deprecated: false,
                    }));
                }
                if (opts?.hasGetProxyTypes) {
                    return proxyTypes.map((name, i) => ({
                        name,
                        index: i,
                        deprecated: name === 'Senate',
                    }));
                }
                throw new Error('RuntimeApi not available');
            }
            throw new Error(`Unexpected runtime call: ${apiName}.${method}`);
        });

        return {
            genesisHash,
            specVersion,
            runtimeCall: runtimeCallMock,
        } as any;
    }

    it('fetches types from getProxyTypes fallback with empty filters', async () => {
        const chain = makeChain({ proxyTypes: ['Any', 'Owner', 'Staking'] });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.specVersion).toBe(100);
        expect(data.types).toHaveLength(3);
        expect(data.types[0]).toEqual({ name: 'Any', index: 0, deprecated: false });
        expect(data.types[1]).toEqual({ name: 'Owner', index: 1, deprecated: false });
        expect(data.types[2]).toEqual({ name: 'Staking', index: 2, deprecated: false });
        expect(data.filters).toEqual([]);
    });

    it('fetches types from getProxyTypes with deprecated flags and empty filters', async () => {
        const chain = makeChain({
            hasGetProxyTypes: true,
            proxyTypes: ['Any', 'Owner', 'Senate', 'Staking'],
        });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.specVersion).toBe(100);
        expect(data.types).toHaveLength(4);
        expect(data.types[2]).toEqual({ name: 'Senate', index: 2, deprecated: true });
        expect(data.filters).toEqual([]);
        expect(chain.runtimeCall).toHaveBeenCalledWith('ProxyFilterRuntimeApi', 'get_proxy_types');
    });

    it('builds types and filters from getProxyFilters in a single pass', async () => {
        const chain = makeChain({ hasGetProxyFilters: true });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(chain.runtimeCall).toHaveBeenCalledWith('ProxyFilterRuntimeApi', 'get_proxy_filters', [undefined]);
        expect(canProxyPerform(data.filters, 'Any', 'balances', 'transferKeepAlive')).toBe(true);
        expect(canProxyPerform(data.filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStakeLimit')).toBe(true);
        expect(canProxyPerform(data.filters, 'Staking', 'balances', 'transferKeepAlive')).toBe(false);
        expect(canProxyPerform(data.filters, 'NonTransfer', 'balances', 'transferKeepAlive')).toBe(false);
    });

    it('normalizes runtime proxy filter call names from snake_case to camelCase method names', async () => {
        const chain = makeChain({ hasGetProxyFilters: true });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                return [
                    {
                        proxyType: 8,
                        name: 'Staking',
                        deprecated: false,
                        filterMode: {
                            allow: [
                                { palletName: 'SubtensorModule', callName: 'add_stake_limit', constraint: null },
                                {
                                    palletName: 'SubtensorModule',
                                    callName: 'remove_stake_full_limit',
                                    constraint: null,
                                },
                            ],
                        },
                    },
                ];
            }
            throw new Error(`Unexpected runtime call: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(canProxyPerform(data.filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStakeLimit')).toBe(true);
        expect(canProxyPerform(data.filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'removeStakeFullLimit')).toBe(true);
    });

    it('accepts RuntimeApi proxy type indexes encoded as strings', async () => {
        const chain = makeChain({ hasGetProxyTypes: true, proxyTypes: ['Any', 'Owner', 'Staking'] });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                throw new Error('RuntimeApi not available');
            }
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_types') {
                return [
                    { name: 'Any', index: '0', deprecated: false },
                    { name: 'Owner', index: '1', deprecated: false },
                    { name: 'Staking', index: '8', deprecated: false },
                ];
            }
            throw new Error(`Unexpected: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toEqual([
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Owner', index: 1, deprecated: false },
            { name: 'Staking', index: 8, deprecated: false },
        ]);
    });

    it('decodes PAPI byte-object names ({0: byte, ...}) from get_proxy_types', async () => {
        const chain = makeChain({ hasGetProxyTypes: true, proxyTypes: ['Any', 'Owner', 'Staking'] });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                throw new Error('RuntimeApi not available');
            }
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_types') {
                return [
                    { name: { 0: 65, 1: 110, 2: 121 }, index: 0, deprecated: false },
                    { name: { 0: 79, 1: 119, 2: 110, 3: 101, 4: 114 }, index: 1, deprecated: false },
                    {
                        name: { 0: 83, 1: 116, 2: 97, 3: 107, 4: 105, 5: 110, 6: 103 },
                        index: 8,
                        deprecated: false,
                    },
                ];
            }
            throw new Error(`Unexpected: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toEqual([
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Owner', index: 1, deprecated: false },
            { name: 'Staking', index: 8, deprecated: false },
        ]);
    });

    it('parses PAPI snake_case get_proxy_filters with byte-object names and enum variants', async () => {
        const chain = makeChain({ hasGetProxyFilters: true });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                return [
                    {
                        proxy_type: 0,
                        name: { 0: 65, 1: 110, 2: 121 },
                        deprecated: false,
                        filter_mode: { type: 'AllowAll' },
                    },
                    {
                        proxy_type: 8,
                        name: { 0: 83, 1: 116, 2: 97, 3: 107, 4: 105, 5: 110, 6: 103 },
                        deprecated: false,
                        filter_mode: {
                            type: 'Allow',
                            value: [
                                {
                                    pallet_name: {
                                        0: 83,
                                        1: 117,
                                        2: 98,
                                        3: 116,
                                        4: 101,
                                        5: 110,
                                        6: 115,
                                        7: 111,
                                        8: 114,
                                        9: 77,
                                        10: 111,
                                        11: 100,
                                        12: 117,
                                        13: 108,
                                        14: 101,
                                    },
                                    pallet_index: 7,
                                    call_name: { 0: 97, 1: 100, 2: 100, 3: 95, 4: 115, 5: 116, 6: 97, 7: 107, 8: 101 },
                                    call_index: 0,
                                    constraint: null,
                                },
                            ],
                        },
                    },
                ];
            }
            throw new Error(`Unexpected: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toContainEqual({ name: 'Any', index: 0, deprecated: false });
        expect(data.types).toContainEqual({ name: 'Staking', index: 8, deprecated: false });
        expect(canProxyPerform(data.filters, 'Any', 'balances', 'transferKeepAlive')).toBe(true);
        expect(canProxyPerform(data.filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(true);
        expect(canProxyPerform(data.filters, 'Staking', 'balances', 'transferKeepAlive')).toBe(false);
    });

    it('parses PAPI ParamLessThan constraint with snake_case fields', () => {
        const parsed = _parseProxyFilterCallForTest({
            pallet_name: { 0: 66, 1: 97, 2: 108, 3: 97, 4: 110, 5: 99, 6: 101, 7: 115 },
            call_name: {
                0: 116,
                1: 114,
                2: 97,
                3: 110,
                4: 115,
                5: 102,
                6: 101,
                7: 114,
                8: 95,
                9: 107,
                10: 101,
                11: 101,
                12: 112,
                13: 95,
                14: 97,
                15: 108,
                16: 105,
                17: 118,
                18: 101,
            },
            constraint: {
                type: 'ParamLessThan',
                value: { param_name: { 0: 118, 1: 97, 2: 108, 3: 117, 4: 101 }, limit: 500000000 },
            },
        });
        expect(parsed?.palletName).toBe('balances');
        expect(parsed?.callName).toBe('transferKeepAlive');
        expect(parsed?.condition).toEqual({
            kind: PROXY_CONDITION_KIND.paramLessThan,
            paramName: 'value',
            limitRao: '500000000',
        });
    });

    it('decodes RuntimeApi proxy type names encoded as UTF-8 hex strings', async () => {
        const chain = makeChain({ hasGetProxyTypes: true, proxyTypes: ['Any', 'Owner', 'Staking'] });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                throw new Error('RuntimeApi not available');
            }
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_types') {
                return [
                    { name: '0x416e79', index: '0', deprecated: false },
                    { name: '0x4f776e6572', index: '1', deprecated: false },
                    { name: '0x5374616b696e67', index: '8', deprecated: false },
                ];
            }
            throw new Error(`Unexpected: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toEqual([
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Owner', index: 1, deprecated: false },
            { name: 'Staking', index: 8, deprecated: false },
        ]);
    });

    it('returns memory cache when genesisHash and specVersion match within TTL', async () => {
        const chain = makeChain();
        const first = await getProxyFilterData(chain, 'wss://test.node');
        const second = await getProxyFilterData(chain, 'wss://test.node');
        expect(first).toBe(second);
    });

    it('reuses memory cache across different endpoints for the same genesisHash and specVersion', async () => {
        const chain = makeChain({ genesisHash: '0xsame-chain', proxyTypes: ['Any', 'Owner'] });
        const first = await getProxyFilterData(chain, 'wss://first.node');
        const second = await getProxyFilterData(chain, 'wss://second.node');

        expect(first).toBe(second);
        expect(_getCache()).toMatchObject({ genesisHash: '0xsame-chain', specVersion: 100 });
    });

    it('does not reuse memory cache for a different genesisHash with the same specVersion', async () => {
        const firstChain = makeChain({ genesisHash: '0xchain-a', proxyTypes: ['Any', 'Owner'] });
        await getProxyFilterData(firstChain, 'wss://chain-a.node');

        const secondChain = makeChain({ genesisHash: '0xchain-b', proxyTypes: ['Any', 'Owner', 'Staking'] });
        const data = await getProxyFilterData(secondChain, 'wss://chain-b.node');

        expect(data.types).toHaveLength(3);
    });

    it('does not reuse memory cache after TTL expiry', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-07T00:00:00.000Z'));
        const chain = makeChain({ proxyTypes: ['Any', 'Owner'] });
        await getProxyFilterData(chain, 'wss://test.node');

        vi.setSystemTime(Date.now() + PROXY_FILTER_CACHE_TTL_MS + 1);
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toHaveLength(2);
    });

    it('re-fetches when specVersion changes', async () => {
        const chain1 = makeChain({ specVersion: 100, proxyTypes: ['Any', 'Owner'] });
        await getProxyFilterData(chain1, 'wss://test.node');

        const chain2 = makeChain({ specVersion: 200, proxyTypes: ['Any', 'Owner', 'Staking'] });
        const data = await getProxyFilterData(chain2, 'wss://test.node');
        expect(data.types).toHaveLength(3);
    });

    it('persists to chrome.storage.local', async () => {
        const chain = makeChain();
        await getProxyFilterData(chain, 'wss://test.node');
        expect(mockChromeStorage.set).toHaveBeenCalledWith(
            expect.objectContaining({
                'tao_wallet_proxy_filter_cache_v2:0xtest:100': expect.objectContaining({
                    genesisHash: '0xtest',
                    specVersion: 100,
                    fetchedAt: expect.any(Number),
                    data: expect.objectContaining({ specVersion: 100 }),
                }),
            }),
        );
    });

    it('restores from chrome.storage.local when genesisHash, specVersion and TTL are valid', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-07T00:00:00.000Z'));
        const cached: CachedProxyFilterData = {
            specVersion: 100,
            types: [{ name: 'Any', index: 0, deprecated: false }],
            filters: [],
        };
        const record = {
            genesisHash: '0xtest',
            specVersion: 100,
            fetchedAt: Date.now(),
            data: cached,
        };
        mockChromeStorage.get.mockResolvedValue({ 'tao_wallet_proxy_filter_cache_v2:0xtest:100': record });

        const chain = makeChain({ specVersion: 100 });
        const data = await getProxyFilterData(chain, 'wss://test.node');
        expect(data.types).toEqual(cached.types);
        expect(chain.runtimeCall).not.toHaveBeenCalled();
    });

    it('ignores stale persisted cache after TTL expiry', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-07T00:00:00.000Z'));
        const record = {
            genesisHash: '0xtest',
            specVersion: 100,
            fetchedAt: Date.now() - PROXY_FILTER_CACHE_TTL_MS - 1,
            data: {
                specVersion: 100,
                types: [{ name: 'Any', index: 0, deprecated: false }],
                filters: [],
            },
        };
        mockChromeStorage.get.mockResolvedValue({ 'tao_wallet_proxy_filter_cache_v2:0xtest:100': record });

        const chain = makeChain({ specVersion: 100, proxyTypes: ['Any', 'Owner'] });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toHaveLength(2);
        expect(chain.runtimeCall).toHaveBeenCalled();
    });

    it('ignores old persisted cache shape without chain identity', async () => {
        const oldShape: CachedProxyFilterData = {
            specVersion: 100,
            types: [{ name: 'Any', index: 0, deprecated: false }],
            filters: [],
        };
        mockChromeStorage.get.mockResolvedValue({ 'tao_wallet_proxy_filter_cache_v2:0xtest:100': oldShape });

        const chain = makeChain({ specVersion: 100, proxyTypes: ['Any', 'Owner'] });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toHaveLength(2);
        expect(chain.runtimeCall).toHaveBeenCalled();
    });

    it('normalizes cached RuntimeApi proxy type names that were stored as UTF-8 hex strings', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-07T00:00:00.000Z'));
        const cached: CachedProxyFilterData = {
            specVersion: 100,
            types: [
                { name: '0x416e79', index: 0, deprecated: false },
                { name: '0x5374616b696e67', index: 8, deprecated: false },
            ],
            filters: [{ proxyType: '0x416e79', mode: 'AllowAll', calls: [] }],
        };
        mockChromeStorage.get.mockResolvedValue({
            'tao_wallet_proxy_filter_cache_v2:0xtest:100': {
                genesisHash: '0xtest',
                specVersion: 100,
                fetchedAt: Date.now(),
                data: cached,
            },
        });

        const chain = makeChain({ specVersion: 100 });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toEqual([
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Staking', index: 8, deprecated: false },
        ]);
        expect(data.filters[0].proxyType).toBe('Any');
        expect(chain.runtimeCall).not.toHaveBeenCalled();
    });

    it('populates in-memory cache for getProxyTypeName/getProxyTypeIndex', async () => {
        const chain = makeChain({ proxyTypes: ['Any', 'Owner', 'Staking'] });
        await getProxyFilterData(chain, 'wss://test.node');

        expect(getProxyTypeName(0)).toBe('Any');
        expect(getProxyTypeName(2)).toBe('Staking');
        expect(getProxyTypeIndex('Owner')).toBe(1);
    });

    it('getProxyTypes fallback: deprecated is false and filters stay empty', async () => {
        const chain = makeChain({ proxyTypes: ['Any', 'Senate', 'Governance'] });
        const data = await getProxyFilterData(chain, 'wss://test.node');

        for (const t of data.types) {
            expect(t.deprecated).toBe(false);
        }
        expect(data.filters).toEqual([]);
    });

    it('parses the spec 432 golden getProxyFilters dump (enum filterMode + constraints)', async () => {
        const chain = makeChain({ hasGetProxyFilters: true });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                return PROXY_FILTERS_RUNTIME_JSON.map((entry) => structuredClone(entry));
            }
            throw new Error(`Unexpected: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.types).toContainEqual({ name: 'Any', index: 0, deprecated: false });
        expect(data.types).toContainEqual({ name: 'Senate', index: 4, deprecated: true });
        expect(data.types).toContainEqual({ name: 'SmallTransfer', index: 11, deprecated: false });
        expect(data.types).toContainEqual({ name: 'SudoUncheckedSetCode', index: 14, deprecated: false });

        expect(canProxyPerform(data.filters, 'Any', 'balances', 'transferKeepAlive')).toBe(true);
        expect(canProxyPerform(data.filters, 'Senate', 'balances', 'transferKeepAlive')).toBe(false);
        expect(canProxyPerform(data.filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(true);
        expect(
            canProxyPerform(data.filters, 'SmallTransfer', 'balances', 'transferKeepAlive', {
                args: { value: (SMALL_TRANSFER_LIMIT_RAO - 1n).toString() },
            }),
        ).toBe(true);
        expect(
            canProxyPerform(data.filters, 'SmallTransfer', 'balances', 'transferKeepAlive', {
                args: { value: SMALL_TRANSFER_LIMIT_RAO.toString() },
            }),
        ).toBe(false);

        const smallTransfer = data.filters.find((f) => f.proxyType === 'SmallTransfer');
        expect(smallTransfer?.calls[0].condition).toEqual({
            kind: PROXY_CONDITION_KIND.paramLessThan,
            paramName: 'value',
            limitRao: SMALL_TRANSFER_LIMIT_RAO.toString(),
        });

        const sudo = data.filters.find((f) => f.proxyType === 'SudoUncheckedSetCode');
        expect(sudo?.calls[0].condition).toEqual({
            kind: PROXY_CONDITION_KIND.nestedCallMustBe,
            palletName: 'system',
            callName: 'setCode',
        });
    });

    it('exposes proxy type indices from the spec 432 getProxyTypes dump', async () => {
        const chain = makeChain({ hasGetProxyTypes: true });
        chain.runtimeCall.mockImplementation(async (apiName: string, method: string) => {
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_filters') {
                throw new Error('RuntimeApi not available');
            }
            if (apiName === 'ProxyFilterRuntimeApi' && method === 'get_proxy_types') {
                return PROXY_TYPES_RUNTIME_JSON.map((entry) => ({ ...entry }));
            }
            throw new Error(`Unexpected: ${apiName}.${method}`);
        });

        const data = await getProxyFilterData(chain, 'wss://test.node');

        expect(data.filters).toEqual([]);
        expect(getProxyTypeIndex('SudoUncheckedSetCode')).toBe(14);
        expect(getProxyTypeName(11)).toBe('SmallTransfer');
    });

    it.each([
        ['legacy', 'legacy'],
        ['current', 'release487'],
    ] as const)('derives %s nested rules from metadata and heals cached filters', async (metadataKind, expected) => {
        const chain = makeChain({ hasGetProxyFilters: true, specVersion: 487 });
        chain.getMetadataHex = () => metadataKind;
        const parse = vi.spyOn(chainMetadata, 'parseMetadataHex').mockReturnValue({
            unified: {
                pallets: [
                    {
                        name: 'Proxy',
                        storage: { items: metadataKind === 'current' ? [{ name: 'AnnouncementValidFrom' }] : [] },
                    },
                ],
            },
        } as any);
        try {
            const fresh = await getProxyFilterData(chain, 'wss://test.node');
            expect(fresh.filters.length).toBeGreaterThan(0);
            expect(fresh.filters.every((filter) => filter.nestedProxyRules === expected)).toBe(true);
            _setCache({ ...fresh, filters: fresh.filters.map(({ nestedProxyRules: _rules, ...filter }) => filter) });
            const cached = await getProxyFilterData(chain, 'wss://test.node');
            expect(cached.filters.every((filter) => filter.nestedProxyRules === expected)).toBe(true);
            expect(chain.runtimeCall).toHaveBeenCalledTimes(1);
        } finally {
            parse.mockRestore();
        }
    });

    it('does not trust stale legacy rules when runtime metadata cannot be read', async () => {
        const chain = makeChain({ specVersion: 487 });
        _setCache({
            specVersion: 487,
            types: [],
            filters: [{ proxyType: 'NonTransfer', nestedProxyRules: 'legacy', mode: 'AllowAll', calls: [] }],
        });
        const data = await getProxyFilterData(chain, 'wss://test.node');
        expect(data.filters[0].nestedProxyRules).toBeUndefined();
    });
});
