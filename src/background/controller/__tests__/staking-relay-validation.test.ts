/**
 * Tests for relay account balance pre-validation in runStakingExecution (Path 3).
 *
 * Verifies that when compensateRelayFee is enabled, the relay account balance
 * is checked before proceeding with the transaction.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { startStake } from '../staking';

const GENESIS = `0x${'16'.repeat(32)}`;

const VALID_HOTKEY = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
import { fetchBalances } from '../../balance';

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

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn().mockResolvedValue({ txHash: '0xdirect' }),
    signAndSubmitEncrypted: vi.fn().mockResolvedValue({
        txHash: '0xencrypted',
        blockHash: '0xblock',
        innerTxHash: '0xinner',
    }),
    signEncryptAndSubmitViaRelay: vi.fn().mockResolvedValue({
        innerTxHash: '0xsigned_inner',
        relayResult: { success: true, submissionId: 'relay-sub-1', blockHash: '0xrelayblock' },
    }),
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(),
    QrSignerAdapter: vi.fn(),
}));

vi.mock('../../mev-verify', () => ({
    verifyInnerTransaction: vi.fn().mockResolvedValue({ found: true, success: true }),
    scanRecentBlocks: vi.fn().mockResolvedValue({ found: true, success: true }),
    waitAndVerifyInnerTransaction: vi.fn().mockResolvedValue({ found: true, success: true }),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn().mockReturnValue(vi.fn()),
}));

vi.mock('../../balance', () => ({
    fetchAlphaPrices: vi.fn().mockResolvedValue({}),
    fetchBalances: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn().mockReturnValue(''),
}));

vi.mock('../../../shared/ledger-errors', () => ({
    toLedgerUserError: vi.fn((e) => e),
}));

const BASE_PAYLOAD = {
    genesisHash: GENESIS,
    fromAddress: '5Test',
    hotkey: VALID_HOTKEY,
    netuid: 1,
    amountRao: '1000000000',
    limitPrice: '1050000000',
    password: 'pass',
    mevShield: true,
    useRelay: true,
    relayAddress: '5Relay',
    compensateRelayFee: true,
};

function makeMockCtx() {
    return {
        requireInitialized: vi.fn(),
        vault: {
            requireUnlockedState: vi.fn().mockReturnValue({
                settings: {
                    network: { rpcEndpoint: 'wss://test.com', genesisHash: GENESIS, name: 'test', ss58Format: 42 },
                },
                accounts: [
                    { address: '5Test', label: 'Test', signer: { kind: 'software' } },
                    { address: '5Relay', label: 'Relay', signer: { kind: 'software' } },
                ],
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
        createTxOperation: vi.fn().mockResolvedValue({ operationId: 'op-relay' }),
        updateTxOperation: vi.fn().mockResolvedValue(undefined),
    } as any;
}

describe('relay balance validation in runStakingExecution', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('throws when relay balance is below minimum with compensateRelayFee=true', async () => {
        vi.mocked(fetchBalances).mockResolvedValueOnce({ '5Relay': 0n });
        const ctx = makeMockCtx();
        const result = await startStake(ctx, BASE_PAYLOAD);
        expect(result.operationId).toBe('op-relay');
        await vi.waitFor(() => {
            const calls = ctx.updateTxOperation.mock.calls;
            const errorCall = calls.find((c: any[]) => c[1]?.phase === 'error');
            expect(errorCall).toBeTruthy();
            expect(errorCall![1].error).toContain('insufficient');
        });
    });

    it('proceeds when relay balance is > 0n', async () => {
        vi.mocked(fetchBalances).mockResolvedValueOnce({ '5Relay': 1_000_000_000n });
        const ctx = makeMockCtx();
        const result = await startStake(ctx, BASE_PAYLOAD);
        expect(result.operationId).toBe('op-relay');
        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
    });

    it('proceeds when relay balance fetch returns null (network failure)', async () => {
        vi.mocked(fetchBalances).mockResolvedValueOnce({ '5Relay': null } as any);
        const ctx = makeMockCtx();
        const result = await startStake(ctx, BASE_PAYLOAD);
        expect(result.operationId).toBe('op-relay');
        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
    });

    it('skips validation when compensateRelayFee=false', async () => {
        const ctx = makeMockCtx();
        await startStake(ctx, { ...BASE_PAYLOAD, compensateRelayFee: false });
        expect(fetchBalances).not.toHaveBeenCalled();
    });

    it('skips validation when relayAddress is undefined', async () => {
        const ctx = makeMockCtx();
        await startStake(ctx, { ...BASE_PAYLOAD, relayAddress: undefined });
        expect(fetchBalances).not.toHaveBeenCalled();
    });
});
