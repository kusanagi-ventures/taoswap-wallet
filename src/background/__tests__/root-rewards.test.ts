import { beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => ({
    hasRuntimeApi: vi.fn(() => true),
    runtimeCall: vi.fn(),
}));
vi.mock('../chain', () => ({ getChainHandle: vi.fn(async () => chain) }));

import { getChainHandle } from '../chain';
import { fetchRootClaims, fetchRootRewards } from '../root-rewards';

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

describe('fetchRootClaims', () => {
    const preview = (hotkey: string, accrued_tao: bigint, redeemable_tao: bigint, forfeited_tao_est = 0n) => ({
        hotkey,
        owed_shares: 1n,
        accrued_tao,
        redeemable_tao,
        forfeited_tao_est,
    });

    it('tells what a claim pays and leaves, apart from what the shares are worth, the largest first', async () => {
        chain.runtimeCall.mockResolvedValue([
            preview('5Dust', 2_175_764n, 0n),
            preview('5Small', 9_819_403n, 6_890_997n, 2_928_406n),
            preview('5Empty', 0n, 0n),
            preview('5Large', 12_402_291_737n, 12_398_121_785n),
        ]);
        expect(await fetchRootClaims('5Alice', 'wss://rpc')).toEqual([
            { hotkey: '5Large', accruedRao: '12402291737', claimableRao: '12398121785', forfeitedRao: '0' },
            { hotkey: '5Small', accruedRao: '9819403', claimableRao: '6890997', forfeitedRao: '2928406' },
            { hotkey: '5Dust', accruedRao: '2175764', claimableRao: '0', forfeitedRao: '0' },
        ]);
        expect(chain.runtimeCall).toHaveBeenCalledWith('BetaBasketRuntimeApi', 'get_root_basket_claim_previews', [
            '5Alice',
        ]);
    });

    it('is empty on a chain without baskets, and fails when the node does', async () => {
        chain.hasRuntimeApi.mockReturnValueOnce(false);
        expect(await fetchRootClaims('5Alice', 'wss://rpc')).toEqual([]);
        chain.runtimeCall.mockRejectedValue(new Error('timeout'));
        await expect(fetchRootClaims('5Alice', 'wss://rpc')).rejects.toThrow('timeout');
    });
});
