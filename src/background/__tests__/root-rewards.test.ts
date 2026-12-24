import { beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => ({ hasRuntimeApi: vi.fn(() => true), runtimeCall: vi.fn() }));
vi.mock('../chain', () => ({ getChainHandle: vi.fn(async () => chain) }));

import { getChainHandle } from '../chain';
import { fetchRootRewards } from '../root-rewards';

beforeEach(() => {
    vi.clearAllMocks();
    chain.hasRuntimeApi.mockReturnValue(true);
});

describe('fetchRootRewards', () => {
    it("sums what each validator's basket would pay, not the shares", async () => {
        chain.runtimeCall.mockImplementation(async (_api, _method, [address]) =>
            address === '5Alice'
                ? [
                      ['5HotA', 989_478_321n, 312_681_957n],
                      ['5HotB', 112n, 55n],
                  ]
                : [],
        );
        expect(await fetchRootRewards(['5Alice', '5Bob'], 'wss://rpc')).toEqual({ '5Alice': 0.312682012, '5Bob': 0 });
        expect(chain.runtimeCall).toHaveBeenCalledWith('BetaBasketRuntimeApi', 'get_root_basket_positions', ['5Alice']);
    });

    it('is unknown for the account it could not read, and for all without the node', async () => {
        chain.runtimeCall.mockImplementation(async (_api, _method, [address]) => {
            if (address === '5Alice') throw new Error('timeout');
            return [];
        });
        expect(await fetchRootRewards(['5Alice', '5Bob'], 'wss://rpc')).toEqual({ '5Alice': null, '5Bob': 0 });

        vi.mocked(getChainHandle).mockRejectedValueOnce(new Error('unreachable'));
        expect(await fetchRootRewards(['5Alice', '5Bob'], 'wss://rpc')).toEqual({ '5Alice': null, '5Bob': null });
    });

    it('is nothing on a chain without baskets', async () => {
        chain.hasRuntimeApi.mockReturnValue(false);
        expect(await fetchRootRewards(['5Alice'], 'wss://rpc')).toEqual({ '5Alice': 0 });
        expect(chain.runtimeCall).not.toHaveBeenCalled();
    });
});
