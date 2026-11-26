/**
 * Unit tests for proxy (src/background/__tests__/proxy.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const wsRpcCallMock = vi.fn();

vi.mock('../rpc', () => ({
    wsRpcCall: (...args: unknown[]) => wsRpcCallMock(...args),
    closeConnection: vi.fn(),
}));

vi.mock('../chain/transport', () => ({
    papiRpcCall: vi.fn(),
    closeTransport: vi.fn(),
    trackCallStart: vi.fn(),
    trackCallEnd: vi.fn(),
}));

const mockChainGetStorage = vi.fn();
const mockChainBuildStorageKey = vi.fn();
const mockChainRequest = vi.fn();

vi.mock('../chain', async () => {
    const { PALLETS, CALLS, STORAGE } = await vi.importActual<typeof import('../chain/pallets')>('../chain/pallets');
    return {
        getChainHandle: vi.fn().mockResolvedValue({
            runtimeCall: vi.fn().mockResolvedValue([]),
            getStorage: (...args: unknown[]) => mockChainGetStorage(...args),
            buildStorageKey: (...args: unknown[]) => mockChainBuildStorageKey(...args),
            request: (...args: unknown[]) => mockChainRequest(...args),
            genesisHash: '0xtest',
            specVersion: 100,
        }),
        PALLETS,
        CALLS,
        STORAGE,
        CONSTANTS: {},
        RPC_METHODS: { state_getStorage: 'state_getStorage' },
    };
});

vi.mock('@polkadot/util-crypto', () => ({
    blake2AsU8a: vi.fn((data: Uint8Array) => new Uint8Array(32).fill(data[0] ?? 0)),
    decodeAddress: vi.fn((addr: string) => new Uint8Array(32).fill(addr.charCodeAt(0))),
    encodeAddress: vi.fn((_bytes: Uint8Array, prefix: number) => `5Encoded_prefix${prefix}`),
    xxhashAsU8a: vi.fn((_data: unknown, bits: number) => new Uint8Array(bits / 8).fill(0x99)),
}));

vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../shared/constants')>()),
    BITTENSOR_SS58_PREFIX: 42,
}));

import {
    buildRealPaysFeeOptInCallData,
    queryChainProxies,
    queryRealPaysFee,
    parsePureCreatedEvent,
    findPureCreatedEventByPure,
} from '../proxy-chain';
import type { InclusionEvent } from '../chain';
import { _setCache } from '../proxy-filter';

beforeEach(() => {
    wsRpcCallMock.mockReset();
    mockChainGetStorage.mockReset();
    mockChainBuildStorageKey.mockReset();
    mockChainRequest.mockReset();
    _setCache({
        specVersion: 100,
        types: [
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Owner', index: 1, deprecated: false },
            { name: 'NonCritical', index: 2, deprecated: false },
            { name: 'NonTransfer', index: 3, deprecated: false },
            { name: 'Senate', index: 4, deprecated: true },
            { name: 'NonFungible', index: 5, deprecated: false },
            { name: 'Triumvirate', index: 6, deprecated: true },
            { name: 'Governance', index: 7, deprecated: true },
            { name: 'Staking', index: 8, deprecated: false },
            { name: 'Registration', index: 9, deprecated: false },
            { name: 'Transfer', index: 10, deprecated: false },
            { name: 'SmallTransfer', index: 11, deprecated: false },
            { name: 'RootWeights', index: 12, deprecated: true },
            { name: 'ChildKeys', index: 13, deprecated: false },
            { name: 'SudoUncheckedSetCode', index: 14, deprecated: false },
            { name: 'SwapHotkey', index: 15, deprecated: false },
            { name: 'SubnetLeaseBeneficiary', index: 16, deprecated: false },
            { name: 'RootClaim', index: 17, deprecated: false },
        ],
        filters: [],
    });
});

describe('queryChainProxies', () => {
    it('returns normalized proxies for valid real address', async () => {
        mockChainGetStorage.mockResolvedValueOnce([
            [
                { delegate: '5DelegateA', proxy_type: { type: 'Staking' }, delay: 10 },
                { delegate: '5DelegateB', proxy_type: { type: 'Any' }, delay: 0 },
            ],
            1000n,
        ]);

        const proxies = await queryChainProxies('wss://test', '5Real');
        expect(proxies).toHaveLength(2);
        expect(proxies[0].delegate).toBe('5DelegateA');
        expect(proxies[0].proxyType).toBe('Staking');
        expect(proxies[0].delay).toBe(10);
        expect(proxies[1].proxyType).toBe('Any');
        expect(proxies[1].delay).toBe(0);
    });

    it('returns empty array when storage returns undefined', async () => {
        mockChainGetStorage.mockResolvedValueOnce(undefined);
        const proxies = await queryChainProxies('wss://test', '5Real');
        expect(proxies).toEqual([]);
    });

    it('returns empty array for empty vec', async () => {
        mockChainGetStorage.mockResolvedValueOnce([[], 0n]);
        const proxies = await queryChainProxies('wss://test', '5Real');
        expect(proxies).toEqual([]);
    });

    it('handles unknown proxy type gracefully', async () => {
        mockChainGetStorage.mockResolvedValueOnce([
            [{ delegate: '5DelegateX', proxy_type: { type: 'Unknown(99)' }, delay: 0 }],
            0n,
        ]);
        const proxies = await queryChainProxies('wss://test', '5Real');
        expect(proxies[0].proxyType).toBe('Unknown(99)');
    });

    it('propagates RPC errors', async () => {
        mockChainGetStorage.mockRejectedValueOnce(new Error('RPC error'));
        await expect(queryChainProxies('wss://test', '5Real')).rejects.toThrow('RPC error');
    });
});

describe('buildRealPaysFeeOptInCallData', () => {
    // An unknown field name encodes as a missing bool, so a misspelled key would submit `pays_fee = false`.
    it('builds set_real_pays_fee with the runtime pays_fee field', () => {
        const callData = new Uint8Array([0x1e, 0x0b]);
        const chain = { buildCall: vi.fn(() => callData) };
        expect(buildRealPaysFeeOptInCallData(chain, '5Delegate')).toBe(callData);
        expect(chain.buildCall).toHaveBeenCalledWith('Proxy', 'set_real_pays_fee', {
            delegate: { Id: '5Delegate' },
            pays_fee: true,
        });
    });

    it('reports a missing call as a network version error', () => {
        const chain = {
            buildCall: vi.fn(() => {
                throw new Error('Runtime entry Proxy.set_real_pays_fee not found');
            }),
        };
        expect(() => buildRealPaysFeeOptInCallData(chain, '5Delegate')).toThrow(
            'setRealPaysFee is not available on this network version.',
        );
    });
});

describe('queryRealPaysFee', () => {
    it('reads the consent storage entry exposed by the runtime', async () => {
        mockChainBuildStorageKey.mockReturnValueOnce('0xstorage_key');
        mockChainRequest.mockResolvedValueOnce(null);
        await queryRealPaysFee('wss://test', '5Real', '5Delegate');
        expect(mockChainBuildStorageKey).toHaveBeenCalledWith('Proxy', 'RealPaysFeeConsentV1', ['5Real', '5Delegate']);
    });

    it('returns true when storage key exists', async () => {
        mockChainBuildStorageKey.mockReturnValueOnce('0xstorage_key');
        mockChainRequest.mockResolvedValueOnce('0x');
        const result = await queryRealPaysFee('wss://test', '5Real', '5Delegate');
        expect(result).toBe(true);
    });

    it('returns false when storage returns null', async () => {
        mockChainBuildStorageKey.mockReturnValueOnce('0xstorage_key');
        mockChainRequest.mockResolvedValueOnce(null);
        const result = await queryRealPaysFee('wss://test', '5Real', '5Delegate');
        expect(result).toBe(false);
    });

    it('returns false when RPC throws', async () => {
        mockChainBuildStorageKey.mockReturnValueOnce('0xstorage_key');
        mockChainRequest.mockRejectedValueOnce(new Error('Storage missing'));
        const result = await queryRealPaysFee('wss://test', '5Real', '5Delegate');
        expect(result).toBe(false);
    });
});

/** PureCreated event as decoded by ChainHandle.getBlockEvents (PAPI: named snake_case fields, enum variant). */
function pureCreatedEvent(dataOverrides: Record<string, unknown> = {}): InclusionEvent {
    const fields = {
        pure: '5PureAddress',
        who: '5SpawnerAddress',
        proxy_type: { type: 'Any', value: undefined },
        disambiguation_index: 0,
        ...dataOverrides,
    };
    return {
        phase: { isApplyExtrinsic: true, asApplyExtrinsic: 2 },
        event: {
            section: 'proxy',
            method: 'PureCreated',
            data: { ...fields, length: Object.keys(fields).length },
        },
    };
}

describe('parsePureCreatedEvent', () => {
    it('parses the PAPI event shape (snake_case fields, enum variant proxy_type)', () => {
        const result = parsePureCreatedEvent([pureCreatedEvent()]);
        expect(result).toEqual({
            pure: '5PureAddress',
            who: '5SpawnerAddress',
            proxyType: 'Any',
            disambiguationIndex: 0,
            extrinsicIndex: 2,
        });
    });

    it('accepts a plain-string proxy_type', () => {
        const result = parsePureCreatedEvent([pureCreatedEvent({ proxy_type: 'Staking' })]);
        expect(result?.proxyType).toBe('Staking');
    });

    it('filters by the expected spawner', () => {
        expect(parsePureCreatedEvent([pureCreatedEvent()], '5SomeoneElse')).toBeNull();
        expect(parsePureCreatedEvent([pureCreatedEvent()], '5SpawnerAddress')?.pure).toBe('5PureAddress');
    });

    it('returns null instead of corrupted values when proxy_type is missing', () => {
        expect(parsePureCreatedEvent([pureCreatedEvent({ proxy_type: undefined })])).toBeNull();
    });

    it('returns null instead of corrupted values when disambiguation_index is missing', () => {
        expect(parsePureCreatedEvent([pureCreatedEvent({ disambiguation_index: undefined })])).toBeNull();
    });

    it('returns null when no PureCreated event is present', () => {
        const other = {
            event: { section: 'system', method: 'ExtrinsicSuccess', data: {} },
        } as unknown as InclusionEvent;
        expect(parsePureCreatedEvent([other])).toBeNull();
        expect(parsePureCreatedEvent(undefined)).toBeNull();
    });
});

describe('findPureCreatedEventByPure', () => {
    it('returns the event whose pure address matches', () => {
        const events = [pureCreatedEvent({ pure: '5OtherPure' }), pureCreatedEvent()];
        expect(findPureCreatedEventByPure(events, '5PureAddress')?.who).toBe('5SpawnerAddress');
    });

    it('returns null when no event matches the pure address', () => {
        expect(findPureCreatedEventByPure([pureCreatedEvent()], '5Missing')).toBeNull();
    });
});
