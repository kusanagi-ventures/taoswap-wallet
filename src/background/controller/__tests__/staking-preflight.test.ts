/**
 * Pre-flight unstake validation tests for startUnstake and startSwapStake.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StakePositionEntry, LockInfo } from '../../../shared/types';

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
    fetchBalances: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../lock-state', () => ({
    fetchLockForSubnet: vi.fn(),
}));

import { fetchStakePositions } from '../../balance';
import { fetchLockForSubnet } from '../../lock-state';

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
            settings: { network: { rpcEndpoint: 'wss://test.com', name: 'test' } },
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

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchStakePositions).mockResolvedValue(mockPositions);
    vi.mocked(fetchLockForSubnet).mockResolvedValue(null);
    mockCtx.vault.requireUnlockedState.mockReturnValue({
        settings: { network: { rpcEndpoint: 'wss://test.com', name: 'test' } },
        accounts: [{ address: '5Test', label: 'Test', signer: { kind: 'software' } }],
    });
});

describe('startUnstake pre-flight lock check', () => {
    it('allows unstake when no lock exists', async () => {
        const { startUnstake } = await import('../staking');
        const result = await startUnstake(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '10000000000',
        });
        expect(result.operationId).toBe('op1');
    });

    it('blocks unstake when amount exceeds available (total - locked)', async () => {
        const lock: LockInfo = { lockedMassRao: '140000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');

        // Total on subnet 1: 150B rao, locked: 140B, available: 10B
        await expect(
            startUnstake(mockCtx, {
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '20000000000',
            }),
        ).rejects.toThrow('α is available for unstaking');
    });

    it('clamps available stake to zero when lock exceeds fetched positions', async () => {
        const lock: LockInfo = { lockedMassRao: '160000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');

        await expect(
            startUnstake(mockCtx, {
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('Only 0 α is available for unstaking');
    });

    it('sums positions across multiple hotkeys on the same subnet', async () => {
        // Subnet 1 has two hotkeys: 100B + 50B = 150B total
        const lock: LockInfo = { lockedMassRao: '100000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');

        // Available = 150B - 100B = 50B, requesting 40B should pass
        const result = await startUnstake(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '40000000000',
        });
        expect(result.operationId).toBe('op1');
    });

    it('shows perpetual-specific error when lock is perpetual', async () => {
        const lock: LockInfo = { lockedMassRao: '150000000000', conviction: '1', lastUpdate: 100, perpetual: true };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');

        await expect(
            startUnstake(mockCtx, {
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('permanently locked');
    });

    it('does not error when lock is null', async () => {
        vi.mocked(fetchLockForSubnet).mockResolvedValue(null);
        const { startUnstake } = await import('../staking');

        const result = await startUnstake(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '10000000000',
        });
        expect(result.operationId).toBe('op1');
    });

    it('throws when positions cannot be fetched', async () => {
        vi.mocked(fetchStakePositions).mockResolvedValue(null);
        const { startUnstake } = await import('../staking');

        await expect(
            startUnstake(mockCtx, {
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '10000000000',
            }),
        ).rejects.toThrow('Unable to verify stake availability');
    });

    it('handles batch unstake correctly', async () => {
        const lock: LockInfo = { lockedMassRao: '100000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');

        // Total on subnet 1: 150B, locked: 100B, available: 50B
        // Batch total: 30B + 30B = 60B > available 50B
        await expect(
            startUnstake(mockCtx, {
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
    it('blocks swap when amount exceeds available on source subnet', async () => {
        const lock: LockInfo = { lockedMassRao: '190000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startSwapStake } = await import('../staking');

        // Total on subnet 2: 200B, locked: 190B, available: 10B, requesting: 50B
        await expect(
            startSwapStake(mockCtx, {
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                originNetuid: 2,
                destinationNetuid: 3,
                amountRao: '50000000000',
            }),
        ).rejects.toThrow('α is available for unstaking');
    });

    it('allows swap when amount is within available', async () => {
        const lock: LockInfo = { lockedMassRao: '100000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startSwapStake } = await import('../staking');

        // Total on subnet 2: 200B, locked: 100B, available: 100B, requesting: 50B
        const result = await startSwapStake(mockCtx, {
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
        const { startSwapStake } = await import('../staking');
        await expect(
            startSwapStake(mockCtx, {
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
        const lock: LockInfo = { lockedMassRao: '140000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');
        await expect(
            startUnstake(mockCtx, {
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
        const lock: LockInfo = { lockedMassRao: '90000000000', conviction: '1', lastUpdate: 100, perpetual: false };
        vi.mocked(fetchLockForSubnet).mockResolvedValue(lock);
        const { startUnstake } = await import('../staking');

        // Total=100B, locked=90B, available=10B, requesting=20B
        await expect(
            startUnstake(mockCtx, {
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                netuid: 0,
                amountRao: '20000000000',
            }),
        ).rejects.toThrow('τ is available for unstaking');
    });
});
