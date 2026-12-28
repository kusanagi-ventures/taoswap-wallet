// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/preact';
import { ALPHA_PRICE_POLL_MS, READ_AGAIN_MS, SIMULATE_DEBOUNCE_MS } from '../../../../../shared/constants';
import { minimalProxyRoute } from './staking-action-proxy-fixtures';
import type { StakePositionEntry } from '../../../../../shared/types';

const sendMessageMock = vi.fn();
vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

const debugMock = vi.fn();
const catchDebugMock = vi.fn((_mod: string, _msg: string, fallback?: () => void) => {
    return (err: unknown) => {
        debugMock(_mod, _msg, err);
        fallback?.();
    };
});
vi.mock('../../../../../shared/logger', () => ({
    debug: (...args: unknown[]) => {
        debugMock(...args);
    },
    errDetail: (e: unknown) => String(e),
    catchDebug: (mod: string, msg: string, fallback?: () => void) => catchDebugMock(mod, msg, fallback),
}));

let useStakeData: typeof import('../useStakeData').useStakeData;

type UseStakeDataParams = Parameters<typeof useStakeData>[0];

const BASE_PARAMS: UseStakeDataParams = {
    pickerAccountAddress: '5Alice',
    stakingAccountAddress: '5Alice',
    executionSignerAddress: '5Alice',
    selectedExecutionRouteId: undefined,
    viaProxy: false,
    operation: 'stake',
    selectedNetuid: 1,
    destNetuid: null,
    personalRelayAddress: undefined,
    mevShield: true,
    relayEnabled: true,
    relayMode: 'external' as const,
    compensateRelayFee: false,
    selectedExecutionRoute: undefined,
    networkGenesisHash: '0xgenesis-a',
    rpcEndpoint: 'ws://network-a',
    loadDestinationValidators: true,
};

beforeEach(async () => {
    sendMessageMock.mockReset();
    debugMock.mockReset();
    catchDebugMock.mockReset();
    vi.useFakeTimers();

    sendMessageMock.mockImplementation((msg: string) => {
        if (msg === 'get_alpha_prices') return Promise.resolve({ prices: { '1': 0.5 } });
        if (msg === 'get_account_balances') return Promise.resolve({ '5Alice': '1000000000', '5Relay': '500000000' });
        if (msg === 'get_stake_positions')
            return Promise.resolve({
                positions: [{ netuid: 1, hotkey: '5Hot', alphaAmount: 10, alphaAmountRao: '10000000000', taoValue: 5 }],
            });
        if (msg === 'get_subnet_metadata') return Promise.resolve([{ netuid: 1, name: 'SN1', tokenSymbol: 'A1' }]);
        if (msg === 'get_validators_for_subnet') return Promise.resolve({ validators: [] });
        if (msg === 'get_validator_names') return Promise.resolve({ '5Hot': 'ValName' });
        if (msg === 'check_subtoken_enabled') return Promise.resolve({ enabled: true });
        if (msg === 'estimate_stake_fee')
            return Promise.resolve({ estimatedFeeRao: '100000', estimatedWrapperFeeRao: '50000' });
        return Promise.resolve({});
    });

    ({ useStakeData } = await import('../useStakeData'));
});

afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.restoreAllMocks();
});

describe('useStakeData', () => {
    it('fetches alpha prices on mount', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_alpha_prices', {});
    });

    it('polls alpha prices at ALPHA_PRICE_POLL_MS interval', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        const initialCalls = sendMessageMock.mock.calls.filter((c: unknown[]) => c[0] === 'get_alpha_prices').length;

        await act(async () => {
            await vi.advanceTimersByTimeAsync(ALPHA_PRICE_POLL_MS);
        });
        const afterOnePoll = sendMessageMock.mock.calls.filter((c: unknown[]) => c[0] === 'get_alpha_prices').length;
        expect(afterOnePoll).toBe(initialCalls + 1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(ALPHA_PRICE_POLL_MS);
        });
        const afterTwoPolls = sendMessageMock.mock.calls.filter((c: unknown[]) => c[0] === 'get_alpha_prices').length;
        expect(afterTwoPolls).toBe(initialCalls + 2);
    });

    it('clears interval on unmount', async () => {
        const { unmount } = renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        const beforeUnmount = sendMessageMock.mock.calls.filter((c: unknown[]) => c[0] === 'get_alpha_prices').length;

        unmount();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ALPHA_PRICE_POLL_MS * 3);
        });

        const afterUnmount = sendMessageMock.mock.calls.filter((c: unknown[]) => c[0] === 'get_alpha_prices').length;
        expect(afterUnmount).toBe(beforeUnmount);
    });

    it('fetches positions when stakingAccountAddress is provided', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_stake_positions', {
            address: '5Alice',
        });
    });

    it('does NOT fetch positions when stakingAccountAddress is undefined', async () => {
        renderHook(() => useStakeData({ ...BASE_PARAMS, stakingAccountAddress: undefined }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).not.toHaveBeenCalledWith('get_stake_positions', expect.anything());
    });

    it('clears positions while the staking account is unresolved', async () => {
        const { result, rerender } = renderHook((params: UseStakeDataParams) => useStakeData(params), {
            initialProps: BASE_PARAMS,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.positions).toHaveLength(1);
        expect(result.current.positionsLoaded).toBe(true);

        rerender({ ...BASE_PARAMS, stakingAccountAddress: undefined });

        expect(result.current.positions).toEqual([]);
        expect(result.current.positionsLoaded).toBe(false);
    });

    it.each([
        ['fails', () => Promise.reject(new Error('network'))],
        ['says that the node gave none', () => Promise.resolve({ positions: [], error: 'Failed.' })],
    ])('leaves the positions unknown when a read %s, and asks again', async (_, unread) => {
        const answers = sendMessageMock.getMockImplementation()!;
        let isDown = true;
        sendMessageMock.mockImplementation((msg: string) =>
            msg === 'get_stake_positions' && isDown ? unread() : answers(msg),
        );
        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        const state = () => [result.current.positionsLoaded, result.current.positionsFailed];
        expect(state()).toEqual([false, false]);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(state()).toEqual([false, true]);
        expect(result.current.positions).toEqual([]);

        isDown = false;
        await act(async () => {
            await vi.advanceTimersByTimeAsync(READ_AGAIN_MS);
        });
        expect(state()).toEqual([true, false]);
        expect(result.current.positions).toHaveLength(1);
    });

    it('asks again for all that a node was too slow to give, each apart', async () => {
        const answers = sendMessageMock.getMockImplementation()!;
        let down: string[] = [];
        sendMessageMock.mockImplementation((msg: string) =>
            down.includes(msg) ? Promise.reject(new Error('network')) : answers(msg),
        );
        const reads = ['get_alpha_prices', 'get_account_balances', 'get_subnet_metadata', 'estimate_stake_fee'];
        down = reads;
        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        const seen = () => [
            result.current.alphaPrices['1'],
            result.current.senderBalanceRao,
            result.current.subnets[0]?.name,
            result.current.innerFeeEstimateRao,
        ];
        const wait = (ms: number) =>
            act(async () => {
                await vi.advanceTimersByTimeAsync(ms);
            });
        await wait(SIMULATE_DEBOUNCE_MS);
        expect(seen()).toEqual([undefined, null, undefined, null]);
        expect(result.current.positionsLoaded).toBe(true);

        const known = [0.5, '1000000000', 'SN1', '100000'];
        for (const [i, read] of reads.entries()) {
            down = down.filter((msg) => msg !== read);
            await wait(READ_AGAIN_MS);
            expect(seen().slice(0, i + 1)).toEqual(known.slice(0, i + 1));
        }
        sendMessageMock.mockClear();
        await wait(2 * READ_AGAIN_MS);
        expect(sendMessageMock).not.toHaveBeenCalledWith('get_account_balances', expect.anything());
        expect(sendMessageMock).not.toHaveBeenCalledWith('get_subnet_metadata', expect.anything());
    });

    it('ignores a stale positions response after the staking account changes', async () => {
        let resolveAlice: ((value: { positions: StakePositionEntry[] }) => void) | undefined;
        let resolveBob: ((value: { positions: StakePositionEntry[] }) => void) | undefined;
        sendMessageMock.mockImplementation((msg: string, payload?: { address?: string }) => {
            if (msg !== 'get_stake_positions') return Promise.resolve({});
            return new Promise<{ positions: StakePositionEntry[] }>((resolve) => {
                if (payload?.address === '5Alice') resolveAlice = resolve;
                if (payload?.address === '5Bob') resolveBob = resolve;
            });
        });

        const { result, rerender } = renderHook((params: UseStakeDataParams) => useStakeData(params), {
            initialProps: BASE_PARAMS,
        });
        rerender({ ...BASE_PARAMS, stakingAccountAddress: '5Bob' });
        expect(result.current.positionsLoaded).toBe(false);

        await act(async () => {
            resolveBob?.({
                positions: [{ netuid: 2, hotkey: '5BobHot', alphaAmount: 2, alphaAmountRao: '2', taoValue: 2 }],
            });
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.positionsLoaded).toBe(true);
        expect(result.current.positions[0]?.hotkey).toBe('5BobHot');

        await act(async () => {
            resolveAlice?.({
                positions: [{ netuid: 1, hotkey: '5AliceHot', alphaAmount: 1, alphaAmountRao: '1', taoValue: 1 }],
            });
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.positionsLoaded).toBe(true);
        expect(result.current.positions[0]?.hotkey).toBe('5BobHot');
    });

    it('fetches balances for staking and execution signer when provided', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_account_balances', {
            addresses: ['5Alice'],
        });
    });

    it('returns null senderBalanceRao when stakingAccountAddress is undefined', async () => {
        const { result } = renderHook(() => useStakeData({ ...BASE_PARAMS, stakingAccountAddress: undefined }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(result.current.senderBalanceRao).toBeNull();
    });

    it('fetches relay balance when personalRelayAddress is set', async () => {
        renderHook(() => useStakeData({ ...BASE_PARAMS, personalRelayAddress: '5Relay' }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_account_balances', {
            addresses: ['5Alice', '5Relay'],
        });
    });

    it('returns null personalRelayBalanceRao when personalRelayAddress is undefined', async () => {
        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(result.current.personalRelayBalanceRao).toBeNull();
    });

    it('fetches subnet metadata on mount', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_subnet_metadata', {});
    });

    it('fetches validator names for unstake when selectedNetuid set', async () => {
        renderHook(() => useStakeData({ ...BASE_PARAMS, operation: 'unstake', selectedNetuid: 1 }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_validator_names', {
            hotkeys: expect.any(Array),
        });
    });

    it('does not fetch names for existing source positions during a stake operation', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).not.toHaveBeenCalledWith('get_validator_names', { hotkeys: ['5Hot'] });
    });

    it('loads destination validators for an Available TAO to subnet stake', async () => {
        const validators = ['5First', '5Second'];
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg === 'get_validators_for_subnet') return Promise.resolve({ validators });
            if (msg === 'get_validator_names') return Promise.resolve({ '5First': 'First' });
            return Promise.resolve({});
        });

        const { result } = renderHook(() =>
            useStakeData({ ...BASE_PARAMS, operation: 'stake', selectedNetuid: 7, destNetuid: null }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 7 });
        expect(result.current.destinationValidatorResource).toEqual({
            status: 'ready',
            query: {
                netuid: 7,
                networkGenesisHash: BASE_PARAMS.networkGenesisHash,
                rpcEndpoint: BASE_PARAMS.rpcEndpoint,
            },
            validators,
        });
    });

    it('does not load destination validators for a subnet to Available TAO unstake', async () => {
        const { result } = renderHook(() =>
            useStakeData({ ...BASE_PARAMS, operation: 'unstake', selectedNetuid: 7, destNetuid: null }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).not.toHaveBeenCalledWith('get_validators_for_subnet', expect.anything());
        expect(result.current.destinationValidatorResource).toEqual({ status: 'idle' });
    });

    it('does not load destination validators when the caller resolves the recommendation locally', async () => {
        const { result } = renderHook(() =>
            useStakeData({
                ...BASE_PARAMS,
                operation: 'swap',
                selectedNetuid: 1,
                destNetuid: 7,
                loadDestinationValidators: false,
            }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).not.toHaveBeenCalledWith('get_validators_for_subnet', expect.anything());
        expect(result.current.destinationValidatorQuery).toBeNull();
        expect(result.current.destinationValidatorResource).toEqual({ status: 'idle' });
    });

    it('keeps rapid locally-resolved subnet changes off RPC and loads only the current subnet for manual selection', async () => {
        const { rerender } = renderHook((params: UseStakeDataParams) => useStakeData(params), {
            initialProps: {
                ...BASE_PARAMS,
                operation: 'swap',
                selectedNetuid: 1,
                destNetuid: 7,
                loadDestinationValidators: false,
            },
        });

        rerender({
            ...BASE_PARAMS,
            operation: 'swap',
            selectedNetuid: 1,
            destNetuid: 8,
            loadDestinationValidators: false,
        });
        rerender({
            ...BASE_PARAMS,
            operation: 'swap',
            selectedNetuid: 1,
            destNetuid: 9,
            loadDestinationValidators: false,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(sendMessageMock).not.toHaveBeenCalledWith('get_validators_for_subnet', expect.anything());

        rerender({
            ...BASE_PARAMS,
            operation: 'swap',
            selectedNetuid: 1,
            destNetuid: 9,
            loadDestinationValidators: true,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        const validatorCalls = sendMessageMock.mock.calls.filter(([action]) => action === 'get_validators_for_subnet');
        expect(validatorCalls).toEqual([['get_validators_for_subnet', { netuid: 9 }]]);
    });

    it('ignores an in-flight validator response after loading becomes unnecessary', async () => {
        let resolveValidators: ((value: { validators: string[] }) => void) | undefined;
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg !== 'get_validators_for_subnet') return Promise.resolve({});
            return new Promise<{ validators: string[] }>((resolve) => {
                resolveValidators = resolve;
            });
        });

        const { result, rerender } = renderHook((params: UseStakeDataParams) => useStakeData(params), {
            initialProps: {
                ...BASE_PARAMS,
                operation: 'swap',
                selectedNetuid: 1,
                destNetuid: 7,
                loadDestinationValidators: true,
            },
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(resolveValidators).toBeTypeOf('function');

        rerender({
            ...BASE_PARAMS,
            operation: 'swap',
            selectedNetuid: 1,
            destNetuid: 7,
            loadDestinationValidators: false,
        });
        expect(result.current.destinationValidatorResource).toEqual({ status: 'idle' });

        await act(async () => {
            resolveValidators?.({ validators: ['5Stale'] });
            await Promise.resolve();
        });

        expect(result.current.destinationValidatorQuery).toBeNull();
        expect(result.current.destinationValidatorResource).toEqual({ status: 'idle' });
    });

    it('stores a validator RPC failure as an error for the current query', async () => {
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg === 'get_alpha_prices') return Promise.resolve({ prices: {} });
            if (msg === 'get_account_balances') return Promise.resolve({ '5Alice': '1000000000' });
            if (msg === 'get_stake_positions') return Promise.resolve({ positions: [] });
            if (msg === 'get_subnet_metadata') return Promise.resolve([]);
            if (msg === 'get_validators_for_subnet') return Promise.reject(new Error('RPC unavailable'));
            if (msg === 'check_subtoken_enabled') return Promise.resolve({ enabled: false });
            return Promise.resolve({});
        });

        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(result.current.destinationValidatorResource).toEqual({
            status: 'error',
            query: {
                netuid: BASE_PARAMS.selectedNetuid,
                networkGenesisHash: BASE_PARAMS.networkGenesisHash,
                rpcEndpoint: BASE_PARAMS.rpcEndpoint,
            },
        });
    });

    it('stores a successful empty validator response as ready for the current query', async () => {
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg === 'get_validators_for_subnet') return Promise.resolve({ validators: [] });
            return Promise.resolve({});
        });

        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(result.current.destinationValidatorResource).toEqual({
            status: 'ready',
            query: {
                netuid: BASE_PARAMS.selectedNetuid,
                networkGenesisHash: BASE_PARAMS.networkGenesisHash,
                rpcEndpoint: BASE_PARAMS.rpcEndpoint,
            },
            validators: [],
        });
    });

    it('retries the current validator query through loading to ready', async () => {
        let validatorRequestCount = 0;
        let resolveRetry: ((value: { validators: string[] }) => void) | undefined;
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg !== 'get_validators_for_subnet') return Promise.resolve({});
            validatorRequestCount += 1;
            if (validatorRequestCount === 1) return Promise.reject(new Error('RPC unavailable'));
            return new Promise<{ validators: string[] }>((resolve) => {
                resolveRetry = resolve;
            });
        });

        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.destinationValidatorResource.status).toBe('error');

        act(() => result.current.retryDestinationValidators());
        expect(result.current.destinationValidatorResource).toEqual({
            status: 'loading',
            query: {
                netuid: BASE_PARAMS.selectedNetuid,
                networkGenesisHash: BASE_PARAMS.networkGenesisHash,
                rpcEndpoint: BASE_PARAMS.rpcEndpoint,
            },
        });
        expect(resolveRetry).toBeTypeOf('function');

        await act(async () => {
            resolveRetry?.({ validators: ['5RetryResult'] });
            await Promise.resolve();
        });
        expect(result.current.destinationValidatorResource).toEqual({
            status: 'ready',
            query: {
                netuid: BASE_PARAMS.selectedNetuid,
                networkGenesisHash: BASE_PARAMS.networkGenesisHash,
                rpcEndpoint: BASE_PARAMS.rpcEndpoint,
            },
            validators: ['5RetryResult'],
        });
    });

    it('ignores a stale destination validator response after endpoint and netuid change', async () => {
        let resolveFirst: ((value: { validators: string[] }) => void) | undefined;
        let resolveCurrent: ((value: { validators: string[] }) => void) | undefined;
        sendMessageMock.mockImplementation((msg: string, payload?: { netuid?: number }) => {
            if (msg !== 'get_validators_for_subnet') return Promise.resolve({});
            if (payload?.netuid === 1) {
                return new Promise<{ validators: string[] }>((resolve) => {
                    resolveFirst = resolve;
                });
            }
            return new Promise<{ validators: string[] }>((resolve) => {
                resolveCurrent = resolve;
            });
        });

        const { result, rerender } = renderHook((params: UseStakeDataParams) => useStakeData(params), {
            initialProps: { ...BASE_PARAMS, operation: 'swap', selectedNetuid: 9, destNetuid: 1 },
        });
        rerender({
            ...BASE_PARAMS,
            operation: 'swap',
            selectedNetuid: 9,
            destNetuid: 2,
            networkGenesisHash: '0xgenesis-b',
            rpcEndpoint: 'ws://network-b',
        });
        expect(result.current.destinationValidatorResource).toEqual({
            status: 'loading',
            query: { netuid: 2, networkGenesisHash: '0xgenesis-b', rpcEndpoint: 'ws://network-b' },
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(resolveCurrent).toBeTypeOf('function');
        await act(async () => {
            resolveCurrent?.({ validators: ['5Current'] });
            await Promise.resolve();
        });
        expect(result.current.destinationValidatorResource).toEqual({
            status: 'ready',
            query: { netuid: 2, networkGenesisHash: '0xgenesis-b', rpcEndpoint: 'ws://network-b' },
            validators: ['5Current'],
        });
        await act(async () => {
            resolveFirst?.({ validators: ['5Stale'] });
            await Promise.resolve();
        });

        expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 2 });
        expect(result.current.destinationValidatorResource).toEqual({
            status: 'ready',
            query: { netuid: 2, networkGenesisHash: '0xgenesis-b', rpcEndpoint: 'ws://network-b' },
            validators: ['5Current'],
        });
    });

    it('fetches subtoken check when selectedNetuid is non-null and non-root', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(sendMessageMock).toHaveBeenCalledWith('check_subtoken_enabled', {
            netuid: 1,
        });
    });

    it('sets subtokenEnabled=false for null netuid', async () => {
        const { result } = renderHook(() => useStakeData({ ...BASE_PARAMS, selectedNetuid: null }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(result.current.subtokenEnabled).toBe(false);
    });

    it('estimates fee reserve for stake tab using execution signer', async () => {
        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });

        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_stake_fee',
            expect.objectContaining({
                fromAddress: '5Alice',
                operation: 'stake',
                useRelay: true,
            }),
        );
        const estimatePayload = sendMessageMock.mock.calls.find(([msg]) => msg === 'estimate_stake_fee')?.[1] as
            Record<string, unknown> | undefined;
        expect(estimatePayload?.relayAddress).toBeUndefined();
    });

    it('includes personal relay fields in fee reserve estimate', async () => {
        renderHook(() =>
            useStakeData({
                ...BASE_PARAMS,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
            }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(SIMULATE_DEBOUNCE_MS);
        });

        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_stake_fee',
            expect.objectContaining({
                useRelay: true,
                relayAddress: '5Relay',
            }),
        );
    });

    it('includes selectedExecutionRouteId when viaProxy is true', async () => {
        renderHook(() =>
            useStakeData({
                ...BASE_PARAMS,
                viaProxy: true,
                selectedExecutionRouteId: 'route-1',
            }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });

        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_stake_fee',
            expect.objectContaining({
                fromAddress: '5Alice',
                selectedExecutionRouteId: 'route-1',
            }),
        );
    });

    it('returns empty feeReserveAllocation for non-stake tabs', async () => {
        const { result } = renderHook(() => useStakeData({ ...BASE_PARAMS, operation: 'unstake' }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });

        expect(result.current.feeReserveAllocation).toEqual({});
        expect(result.current.innerFeeEstimateRao).toBeNull();
    });

    it('setAlphaPrices callback updates alphaPrices', async () => {
        const { result } = renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        act(() => {
            result.current.setAlphaPrices({ '2': 0.8 });
        });

        expect(result.current.alphaPrices).toEqual({ '2': 0.8 });
    });

    it('calls debug on fetch error', async () => {
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg === 'get_alpha_prices') return Promise.reject(new Error('network'));
            if (msg === 'get_validators_for_subnet') return Promise.resolve({ validators: [] });
            return Promise.resolve({});
        });

        renderHook(() => useStakeData(BASE_PARAMS));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(catchDebugMock).toHaveBeenCalled();
    });

    it('feeReserveAllocation uses delegate payer from selectedExecutionRoute', async () => {
        const route = minimalProxyRoute({
            delay: 5,
            realPaysFee: true,
            stakingAccountAddress: '5Roman',
            executionSignerAddress: '5Delegate',
        });
        sendMessageMock.mockImplementation((msg: string) => {
            if (msg === 'get_alpha_prices') return Promise.resolve({ prices: { '1': 0.5 } });
            if (msg === 'get_account_balances')
                return Promise.resolve({ '5Roman': '1000000000', '5Delegate': '1000000000' });
            if (msg === 'get_stake_positions') return Promise.resolve({ positions: [] });
            if (msg === 'get_subnet_metadata') return Promise.resolve([{ netuid: 1, name: 'SN1', tokenSymbol: 'A1' }]);
            if (msg === 'get_validators_for_subnet') return Promise.resolve({ validators: [] });
            if (msg === 'check_subtoken_enabled') return Promise.resolve({ enabled: true });
            if (msg === 'estimate_stake_fee')
                return Promise.resolve({ estimatedFeeRao: '100000', estimatedWrapperFeeRao: '50000' });
            return Promise.resolve({});
        });

        const { result } = renderHook(() =>
            useStakeData({
                ...BASE_PARAMS,
                stakingAccountAddress: '5Roman',
                executionSignerAddress: '5Delegate',
                selectedExecutionRoute: route,
                viaProxy: true,
                selectedExecutionRouteId: route.id,
            }),
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(SIMULATE_DEBOUNCE_MS);
        });

        expect(result.current.feeReserveAllocation['5Delegate']).toBe(150000n);
        expect(result.current.feeReserveAllocation['5Roman']).toBeUndefined();
    });

    it('refetches positions when tab changes, and gives none meanwhile', async () => {
        type P = Parameters<typeof useStakeData>[0];
        const { result, rerender } = renderHook((props: P) => useStakeData(props), { initialProps: BASE_PARAMS });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        const initialCalls = sendMessageMock.mock.calls.filter((c: unknown[]) => c[0] === 'get_stake_positions').length;

        rerender({ ...BASE_PARAMS, operation: 'unstake' });
        expect(result.current.positionsLoaded).toBe(false);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.positionsLoaded).toBe(true);

        const afterTabSwitch = sendMessageMock.mock.calls.filter(
            (c: unknown[]) => c[0] === 'get_stake_positions',
        ).length;
        expect(afterTabSwitch).toBe(initialCalls + 1);
    });
});
