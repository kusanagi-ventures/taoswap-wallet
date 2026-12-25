/**
 * Pre-flight unstake validation tests for startUnstake and startSwapStake.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StakePositionEntry } from '../../../shared/types';

const GENESIS = `0x${'16'.repeat(32)}`;

const VALID_HOTKEY = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
const VALID_HOTKEY_2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const mockPositions: StakePositionEntry[] = [
    { netuid: 1, hotkey: VALID_HOTKEY, alphaAmount: 100, taoValue: 100, alphaAmountRao: '100000000000' },
    { netuid: 1, hotkey: VALID_HOTKEY_2, alphaAmount: 50, taoValue: 50, alphaAmountRao: '50000000000' },
    { netuid: 2, hotkey: VALID_HOTKEY, alphaAmount: 200, taoValue: 200, alphaAmountRao: '200000000000' },
];

vi.mock('../../balance', () => ({
    fetchAlphaPrices: vi.fn().mockResolvedValue({}),
    fetchStakePositions: vi.fn(),
    invalidateStakePositions: vi.fn(),
    fetchBalances: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../lock-state', () => ({
    fetchStakeAvailability: vi.fn(),
}));

import { fetchStakePositions, invalidateStakePositions } from '../../balance';
import { fetchStakeAvailability } from '../../lock-state';

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue({
        buildCall: vi.fn(() => new Uint8Array([5, 1])),
        buildBatchAll: vi.fn(() => new Uint8Array([26, 0])),
        flattenBatch: vi.fn(() => new Uint8Array([26, 1])),
        getSignerPayload: vi.fn(async () => ({ payload: { method: '0x0501' } })),
        getFeeEstimate: vi.fn(async () => 100000n),
        decodeCall: vi.fn(() => ({ palletName: 'SubtensorModule', methodName: 'add_stake_limit', args: {} })),
        getMetadataHex: vi.fn(() => '0x'),
        getNonce: vi.fn(async () => 0),
        endpoint: 'wss://test.com',
    }),
    PALLETS: {
        Balances: 'Balances',
        SubtensorModule: 'SubtensorModule',
        Utility: 'Utility',
        Proxy: 'Proxy',
        MevShield: 'MevShield',
    },
    CALLS: {
        Balances: { transfer_keep_alive: 'transfer_keep_alive' },
        SubtensorModule: {
            add_stake: 'add_stake',
            add_stake_limit: 'add_stake_limit',
            remove_stake: 'remove_stake',
            remove_stake_limit: 'remove_stake_limit',
            remove_stake_full_limit: 'remove_stake_full_limit',
            swap_stake_limit: 'swap_stake_limit',
            move_stake: 'move_stake',
            move_stake_limit: 'move_stake_limit',
        },
        Proxy: { proxy: 'proxy', announce: 'announce' },
        MevShield: { submit_encrypted: 'submit_encrypted' },
    },
    STORAGE: { SubtensorModule: { SubtokenEnabled: 'SubtokenEnabled' } },
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn().mockResolvedValue({ txHash: '0xabc' }),
}));
vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(),
    QrSignerAdapter: vi.fn(),
}));
vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn().mockReturnValue(() => {}),
}));
vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn().mockReturnValue(''),
}));
vi.mock('../../../shared/ledger-errors', () => ({
    toLedgerUserError: vi.fn((e) => e),
}));

const mockCtx: any = {
    requireInitialized: vi.fn(),
    vault: {
        requireUnlockedState: vi.fn().mockReturnValue({
            settings: { network: { rpcEndpoint: 'wss://test.com', genesisHash: GENESIS, name: 'test' } },
            accounts: [{ address: '5Test', label: 'Test', signer: { kind: 'software' } }],
        }),
        touchActivity: vi.fn().mockResolvedValue(undefined),
    },
    resolveAccount: vi.fn().mockReturnValue({ address: '5Test', label: 'Test', signer: { kind: 'software' } }),
    verifyAuthForTransaction: vi.fn().mockResolvedValue(undefined),
    createAdapterFromUnlockedState: vi.fn().mockReturnValue({
        signerKind: 'software',
        isHardware: false,
        signingTimeoutMs: 60000,
    }),
    createTxOperation: vi.fn().mockResolvedValue({ operationId: 'op1' }),
    updateTxOperation: vi.fn().mockResolvedValue(undefined),
};

const ALPHA = 1_000_000_000;

/** What the chain says of the account: on each subnet, the alpha staked, locked and free to leave. */
function chainSays(rows: Record<number, [total: number, locked: number, available: number]>) {
    vi.mocked(fetchStakeAvailability).mockResolvedValue(
        Object.fromEntries(
            Object.entries(rows).map(([netuid, [total, locked, available]]) => [
                netuid,
                {
                    totalRao: String(total * ALPHA),
                    lockedRao: String(locked * ALPHA),
                    availableRao: String(available * ALPHA),
                },
            ]),
        ),
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchStakePositions).mockResolvedValue(mockPositions);
    chainSays({ 1: [150, 0, 150], 2: [200, 0, 200] });
    mockCtx.vault.requireUnlockedState.mockReturnValue({
        settings: { network: { rpcEndpoint: 'wss://test.com', genesisHash: GENESIS, name: 'test' } },
        accounts: [{ address: '5Test', label: 'Test', signer: { kind: 'software' } }],
    });
});

describe('startUnstake pre-flight lock check', () => {
    it('allows unstake when no lock exists', async () => {
        const { startUnstake } = await import('../staking');
        const result = await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '10000000000',
        });
        expect(result.operationId).toBe('op1');
    });

    it('blocks unstake when amount exceeds available (total - locked)', async () => {
        chainSays({ 1: [150, 140, 10] });
        const { startUnstake } = await import('../staking');

        // Total on subnet 1: 150B rao, locked: 140B, available: 10B
        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '20000000000',
            }),
        ).rejects.toThrow('α is available for unstaking');
    });

    it('lets nothing leave when the lock exceeds the stake', async () => {
        chainSays({ 1: [150, 160, 0] });
        const { startUnstake } = await import('../staking');

        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('Only 0 α is available for unstaking');
    });

    it('sums positions across multiple hotkeys on the same subnet', async () => {
        // Subnet 1 has two hotkeys: 100B + 50B = 150B total
        chainSays({ 1: [150, 100, 50] });
        const { startUnstake } = await import('../staking');

        // Available = 150B - 100B = 50B, requesting 40B should pass
        const result = await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '40000000000',
        });
        expect(result.operationId).toBe('op1');
    });

    it('says that all of the stake is locked', async () => {
        chainSays({ 1: [150, 150, 0] });
        const { startUnstake } = await import('../staking');

        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('Only 0 α is available for unstaking. 150 α is locked.');
    });

    const alpha = (amount: number) => String(amount * ALPHA);
    const sellFrom = async (hotkey: string, amount: number, more: { netuid?: number; unstakeAll?: boolean } = {}) => {
        const { startUnstake } = await import('../staking');
        return startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey,
            netuid: 1,
            amountRao: alpha(amount),
            ...more,
        });
    };

    it('sells the alpha that stays free beside a long backed by locked alpha', async () => {
        // 160 α are locked, 40 of which left the stake for the long: the coldkey lock alone would free nothing.
        chainSays({ 1: [150, 120, 30] });
        expect((await sellFrom(VALID_HOTKEY, 30)).operationId).toBe('op1');
        await expect(sellFrom(VALID_HOTKEY, 31)).rejects.toThrow(
            'Only 30 α is available for unstaking. 120 α is locked.',
        );
    });

    it('says what holds the stake that no lock explains', async () => {
        chainSays({ 1: [150, 40, 50] });
        await expect(sellFrom(VALID_HOTKEY, 60)).rejects.toThrow(
            'Only 50 α is available for unstaking. 40 α is locked. ' +
                '60 α is held as miner collateral, or the subnet is closing.',
        );
        vi.mocked(fetchStakePositions).mockResolvedValue([
            { netuid: 0, hotkey: VALID_HOTKEY, alphaAmount: 100, taoValue: 100, alphaAmountRao: '100000000000' },
        ]);
        chainSays({ 0: [100, 0, 50] });
        await expect(sellFrom(VALID_HOTKEY, 60, { netuid: 0 })).rejects.toThrow(
            'Only 50 τ is available for unstaking. 50 τ backs an open short.',
        );
    });

    it('asks the node for the whole account, whether the sale is refused or not', async () => {
        chainSays({ 1: [150, 140, 10], 2: [200, 0, 200] });
        await sellFrom(VALID_HOTKEY, 10);
        await expect(sellFrom(VALID_HOTKEY, 20)).rejects.toThrow('140 α is locked.');
        expect(vi.mocked(fetchStakeAvailability).mock.calls).toEqual(
            Array(2).fill(['wss://test.com', '5Test', { requireRuntime: true }]),
        );
    });

    it('empties a validator when the others cover what is held back', async () => {
        chainSays({ 1: [150, 100, 50] });
        expect((await sellFrom(VALID_HOTKEY_2, 50, { unstakeAll: true })).operationId).toBe('op1');
        await expect(sellFrom(VALID_HOTKEY, 100, { unstakeAll: true })).rejects.toThrow('Only 50 α is available');
    });

    it('measures a full sale by the stake the chain has now', async () => {
        const batchEntries = mockPositions
            .filter(({ netuid }) => netuid === 1)
            .map(({ hotkey, alphaAmountRao }) => ({ hotkey, amountRao: alphaAmountRao }));
        const { startUnstake } = await import('../staking');
        const sellAll = () =>
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                netuid: 1,
                amountRao: '0',
                batchEntries,
            });
        const sellOnly = () => sellFrom(VALID_HOTKEY, 200, { netuid: 2, unstakeAll: true });

        // Other people's trades round a stake by a rao.
        chainSays({ 1: [149.999999999, 0, 149.999999999], 2: [199.999999999, 0, 199.999999999] });
        expect((await sellAll()).operationId).toBe('op1');
        expect((await sellOnly()).operationId).toBe('op1');
        // Rewards have since covered a small lock, which the call would take with the rest.
        chainSays({ 1: [151, 0.5, 150.5], 2: [201, 0.5, 200.5] });
        await expect(sellAll()).rejects.toThrow('Only 150.5 α is available for unstaking. 0.5 α is locked.');
        await expect(sellOnly()).rejects.toThrow('Only 200.5 α is available for unstaking. 0.5 α is locked.');
    });

    it('reads the stakes again, since an order may just have changed them', async () => {
        // The first validator has just been emptied: the second now holds alone the 20 α that are locked.
        vi.mocked(invalidateStakePositions).mockImplementationOnce(() => {
            vi.mocked(fetchStakePositions).mockResolvedValue([mockPositions[1]]);
        });
        chainSays({ 1: [50, 20, 30] });
        await expect(sellFrom(VALID_HOTKEY_2, 50, { unstakeAll: true })).rejects.toThrow('Only 30 α is available');
        expect(invalidateStakePositions).toHaveBeenCalledExactlyOnceWith('5Test', 'wss://test.com');
    });

    it('refuses an amount the stake no longer covers', async () => {
        chainSays({ 1: [80, 0, 80], 2: [199.999999999, 0, 199.999999999] });
        await expect(sellFrom(VALID_HOTKEY, 90)).rejects.toThrow('Only 80 α is available for unstaking.');
        const { startSwapStake } = await import('../staking');
        const swap = {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            originNetuid: 2,
            destinationNetuid: 3,
        };
        await expect(startSwapStake(mockCtx, { ...swap, amountRao: alpha(200) })).rejects.toThrow(
            'Only 199.999999999 α is available for unstaking.',
        );
    });

    it('lets locked stake change validator within its subnet, not leave it', async () => {
        chainSays({ 1: [150, 80, 70] });
        const { startSwapStake } = await import('../staking');
        const move = (destinationNetuid: number, amount: number) =>
            startSwapStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                destinationHotkey: VALID_HOTKEY_2,
                originNetuid: 1,
                destinationNetuid,
                amountRao: alpha(amount),
            });
        expect((await move(1, 90)).operationId).toBe('op1');
        await expect(move(2, 90)).rejects.toThrow('Only 70 α is available for unstaking.');
        await expect(move(1, 101)).rejects.toThrow('Requested amount exceeds the 100 α staked on this validator.');
    });

    it('sells nothing on a subnet where the chain knows of no stake', async () => {
        chainSays({ 2: [200, 0, 200] });
        await expect(sellFrom(VALID_HOTKEY, 10)).rejects.toThrow('Unable to verify stake availability. Try again.');
    });

    it('throws when the chain cannot say what may leave', async () => {
        vi.mocked(fetchStakeAvailability).mockRejectedValue(new Error('RPC unavailable'));
        await expect(sellFrom(VALID_HOTKEY, 10)).rejects.toThrow('Unable to verify stake availability. Try again.');
    });

    it('throws when positions cannot be fetched', async () => {
        vi.mocked(fetchStakePositions).mockResolvedValue(null);
        const { startUnstake } = await import('../staking');

        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '10000000000',
            }),
        ).rejects.toThrow('Unable to verify stake availability');
    });

    it('handles batch unstake correctly', async () => {
        chainSays({ 1: [150, 100, 50] });
        const { startUnstake } = await import('../staking');

        // The batch empties both validators, whatever its amounts: 150 α, of which 50 are available.
        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                netuid: 1,
                amountRao: '0',
                batchEntries: [
                    { hotkey: VALID_HOTKEY, amountRao: '30000000000' },
                    { hotkey: VALID_HOTKEY_2, amountRao: '30000000000' },
                ],
            }),
        ).rejects.toThrow('α is available for unstaking');
    });
});

describe('startSwapStake pre-flight lock check', () => {
    it('adds up the amounts of a batch, which the calls carry', async () => {
        chainSays({ 1: [150, 100, 50] });
        const { startSwapStake } = await import('../staking');
        const swapEach = (amountRao: string) =>
            startSwapStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                originNetuid: 1,
                destinationNetuid: 3,
                amountRao: '0',
                batchEntries: [VALID_HOTKEY, VALID_HOTKEY_2].map((hotkey) => ({ hotkey, amountRao })),
            });
        expect((await swapEach('25000000000')).operationId).toBe('op1');
        await expect(swapEach('30000000000')).rejects.toThrow('Only 50 α is available for unstaking. 100 α is locked.');
    });

    it('blocks swap when amount exceeds available on source subnet', async () => {
        chainSays({ 2: [200, 190, 10] });
        const { startSwapStake } = await import('../staking');

        // Total on subnet 2: 200B, locked: 190B, available: 10B, requesting: 50B
        await expect(
            startSwapStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                originNetuid: 2,
                destinationNetuid: 3,
                amountRao: '50000000000',
            }),
        ).rejects.toThrow('α is available for unstaking');
    });

    it('allows swap when amount is within available', async () => {
        chainSays({ 2: [200, 100, 100] });
        const { startSwapStake } = await import('../staking');

        // Total on subnet 2: 200B, locked: 100B, available: 100B, requesting: 50B
        const result = await startSwapStake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            originNetuid: 2,
            destinationNetuid: 3,
            amountRao: '50000000000',
        });
        expect(result.operationId).toBe('op1');
    });
});

describe('per-hotkey position cap', () => {
    it('blocks partial unstake when amount exceeds hotkey position even if subnet-wide available is sufficient', async () => {
        // No lock. Subnet 1 total: 150B (HotkeyA=100B + HotkeyB=50B). Available=150B.
        // Request 110B from HotkeyA — exceeds HotkeyA position (100B).
        const { startUnstake } = await import('../staking');
        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '110000000000',
            }),
        ).rejects.toThrow('exceeds the 100 α staked on this validator');
    });

    it('allows partial unstake when amount equals hotkey position exactly', async () => {
        // No lock. HotkeyA has 100B on subnet 1. Request exactly 100B.
        const { startUnstake } = await import('../staking');
        const result = await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '100000000000',
        });
        expect(result.operationId).toBe('op1');
    });

    it('blocks batch entry that exceeds individual hotkey position', async () => {
        // No lock. HotkeyB has 50B on subnet 1.
        // Batch: [{HotkeyA: 90B}, {HotkeyB: 60B}] = 150B total <= 150B available
        // But HotkeyB only has 50B.
        const { startUnstake } = await import('../staking');
        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                netuid: 1,
                amountRao: '0',
                batchEntries: [
                    { hotkey: VALID_HOTKEY, amountRao: '90000000000' },
                    { hotkey: VALID_HOTKEY_2, amountRao: '60000000000' },
                ],
            }),
        ).rejects.toThrow('exceeds the 50 α staked on this validator');
    });

    it('blocks swap when amount exceeds hotkey position on source subnet', async () => {
        // Subnet 2: HotkeyA=200B, HotkeyB=100B (total 300B). No lock. Request 210B from HotkeyA.
        vi.mocked(fetchStakePositions).mockResolvedValue([
            ...mockPositions,
            { netuid: 2, hotkey: VALID_HOTKEY_2, alphaAmount: 100, taoValue: 100, alphaAmountRao: '100000000000' },
        ]);
        chainSays({ 2: [300, 0, 300] });
        const { startSwapStake } = await import('../staking');
        await expect(
            startSwapStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                originNetuid: 2,
                destinationNetuid: 3,
                amountRao: '210000000000',
            }),
        ).rejects.toThrow('exceeds the 200 α staked on this validator');
    });

    it('does not apply position cap for unstakeAll (unstakeAll requests the whole position)', async () => {
        // UnstakeAll for HotkeyA on subnet 1: requested = position = 100B. Should pass.
        const { startUnstake } = await import('../staking');
        const result = await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '100000000000',
            unstakeAll: true,
        });
        expect(result.operationId).toBe('op1');
    });

    it('lock constraint takes precedence over position cap when lock is tighter', async () => {
        // Subnet 1: total=150B, lock=140B, available=10B. HotkeyA=100B.
        // Request 20B from HotkeyA. Lock constraint (10B available) fails first.
        chainSays({ 1: [150, 140, 10] });
        const { startUnstake } = await import('../staking');
        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '20000000000',
            }),
        ).rejects.toThrow('α is available for unstaking');
    });
});

describe('error message unit label', () => {
    it('uses τ symbol for root subnet (netuid 0)', async () => {
        const rootPositions: StakePositionEntry[] = [
            { netuid: 0, hotkey: VALID_HOTKEY, alphaAmount: 100, taoValue: 100, alphaAmountRao: '100000000000' },
        ];
        vi.mocked(fetchStakePositions).mockResolvedValue(rootPositions);
        chainSays({ 0: [100, 90, 10] });
        const { startUnstake } = await import('../staking');

        // Total=100B, locked=90B, available=10B, requesting=20B
        await expect(
            startUnstake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 0,
                amountRao: '20000000000',
            }),
        ).rejects.toThrow('τ is available for unstaking');
    });
});
