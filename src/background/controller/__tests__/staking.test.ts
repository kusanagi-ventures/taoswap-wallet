import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import {
    estimateStakeFee,
    estimateSwapStakeFee,
    estimateTransferStakeFee,
    startStake,
    startUnstake,
    startSwapStake,
    startTransferStake,
    startLockStake,
    startMoveLock,
    startSetPerpetualLock,
    estimateClaimRootFee,
    getRootClaims,
    startClaimRoot,
    getAlphaPrices,
} from '../staking';
import { fetchRootClaims } from '../../root-rewards';
import { getValidatorNames } from '../../validator-data';
import { getProxyFilterData } from '../../proxy-filter';
import { fetchStakePositions, invalidateStakePositions } from '../../balance';
import { fetchStakeAvailability } from '../../lock-state';
import {
    prepareEncryptedFeeQuote,
    signAndSendExtrinsic,
    signAndSubmitEncrypted,
    signEncryptAndSubmitViaRelay,
} from '../../signing/engine-papi';
import { followTransaction, verifyInnerTransaction } from '../../mev-verify';
import { persistAnnouncementFromApproval } from '../extrinsic';
import { debug, errDetail } from '../../../shared/logger';
import { toLedgerUserError } from '../../../shared/ledger-errors';
import { SUBTENSOR_MODULE_PALLET } from '../../../shared/constants';
import { expectOwnClock } from '../../../test-helpers/order-clock';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';

const GENESIS = `0x${'16'.repeat(32)}`;

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

const VALID_HOTKEY = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
const VALID_DESTINATION_COLDKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ROUTE_ID = 'proxy-route-1';
const CLAIM = { hotkey: VALID_HOTKEY, accruedRao: '2000000', claimableRao: '1000000', forfeitedRao: '900000' };

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        buildCall: vi.fn(() => new Uint8Array([5, 1])),
        buildBatchAll: vi.fn(() => new Uint8Array([26, 0])),
        flattenBatch: vi.fn(() => new Uint8Array([26, 1])),
        getSignerPayload: vi.fn(async () => ({ payload: { method: '0x0501' } })),
        getFeeEstimate: vi.fn(async () => 100000n),
        decodeCall: vi.fn(() => ({ palletName: 'SubtensorModule', methodName: 'add_stake_limit', args: {} })),
        getMetadataHex: vi.fn(() => '0x'),
        getNonce: vi.fn(async () => 0),
        ensureAlive: vi.fn(async () => {}),
        assembleSignedExtrinsic: vi.fn(async () => ({
            signedTxBytes: new Uint8Array([1]),
            signedTxHex: '0x01',
            txHash: '0xabc',
        })),
        submitAndWatch: vi.fn(async () => ({
            txHash: '0xabc',
            blockHash: '0xblock',
            blockNumber: '1',
            events: [],
        })),
        submitExtrinsic: vi.fn(async () => '0xabc'),
        subscribe: vi.fn(),
        request: vi.fn(async () => '0xhead'),
        getStorage: vi.fn(),
        getBlockEvents: vi.fn(async () => []),
        runtimeCall: vi.fn(),
        disconnect: vi.fn(),
        endpoint: 'wss://test.com',
        genesisHash: '0x',
        specVersion: 1,
        transactionVersion: 1,
        getConstant: vi.fn(() => 0n),
        decodeModuleError: vi.fn(),
    };
    return { mockChainHandle: ch };
});

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue(mockChainHandle),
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
            transfer_stake: 'transfer_stake',
        },
        Proxy: { proxy: 'proxy', announce: 'announce', proxy_announced: 'proxy_announced' },
        MevShield: { submit_encrypted: 'submit_encrypted' },
    },
    STORAGE: {
        SubtensorModule: {
            SubtokenEnabled: 'SubtokenEnabled',
            TransferToggle: 'TransferToggle',
            MinerCollateral: 'MinerCollateral',
            ColdkeyMinerCollateral: 'ColdkeyMinerCollateral',
        },
    },
}));

vi.mock('../extrinsic', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../extrinsic')>()),
    persistAnnouncementFromApproval: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../signing/engine-papi', () => ({
    prepareEncryptedFeeQuote: vi.fn().mockResolvedValue({ innerPayload: { method: '0x0501' }, wrapperFee: 50000n }),
    signAndSendExtrinsic: vi.fn().mockResolvedValue({ txHash: '0xabc' }),
    signAndSubmitEncrypted: vi.fn().mockResolvedValue({ txHash: '0xabc', innerTxHash: '0xinner' }),
    signEncryptAndSubmitViaRelay: vi.fn().mockResolvedValue({
        innerTxHash: '0xinner',
        relayResult: { success: true },
    }),
    signAndSubmitWrapperOnly: vi.fn().mockResolvedValue({ txHash: '0xabc' }),
}));

vi.mock('../../mev-verify', () => {
    const verifyInnerTransaction = vi.fn().mockResolvedValue({ found: true, success: true });
    const followTransaction = vi.fn(async (chain, hash, _window) => verifyInnerTransaction(chain, undefined, hash));
    return { verifyInnerTransaction, followTransaction };
});

vi.mock('../../signing', () => ({
    QrSignerAdapter: vi.fn(),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn().mockReturnValue(() => {}),
}));

vi.mock('../../balance', () => ({
    assertColdkey: vi.fn(),
    invalidateStakePositions: vi.fn(),
    fetchAlphaPrices: vi.fn().mockResolvedValue({ '1': 0.5, '2': 1.0 }),
    fetchStakePositions: vi.fn().mockResolvedValue([
        {
            netuid: 1,
            hotkey: '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj',
            alphaAmount: 1000,
            taoValue: 1000,
            alphaAmountRao: '1000000000000',
        },
        {
            netuid: 2,
            hotkey: '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj',
            alphaAmount: 1000,
            taoValue: 1000,
            alphaAmountRao: '1000000000000',
        },
    ]),
    fetchBalances: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../root-rewards', () => ({ fetchRootClaims: vi.fn() }));
vi.mock('../../validator-data', () => ({ getValidatorNames: vi.fn() }));

vi.mock('../../lock-state', () => ({
    fetchStakeAvailability: vi.fn().mockResolvedValue({
        1: { totalRao: '1000000000000', lockedRao: '0', availableRao: '1000000000000' },
        2: { totalRao: '1000000000000', lockedRao: '0', availableRao: '1000000000000' },
    }),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn().mockReturnValue(''),
}));

vi.mock('../../../shared/ledger-errors', () => ({
    toLedgerUserError: vi.fn((e) => e),
}));

vi.mock('../../proxy-filter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../proxy-filter')>();
    return {
        ...actual,
        getProxyFilterData: vi.fn().mockResolvedValue({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [
                {
                    proxyType: 'Staking',
                    mode: 'Allow',
                    calls: [{ palletName: 'subtensorModule', callName: '*' }],
                },
            ],
        }),
    };
});

const mockCtx: any = {
    requireInitialized: vi.fn(),
    vault: {
        requireUnlockedState: vi.fn().mockReturnValue({
            settings: {
                network: { rpcEndpoint: 'wss://test.com', genesisHash: GENESIS, name: 'test', ss58Format: 42 },
            },
            accounts: [
                { address: '5Test', label: 'Test', signer: { kind: 'software' } },
                { address: '5Real', label: 'Real', signer: { kind: 'software' } },
                { address: '5Delegate', label: 'Delegate', signer: { kind: 'software' } },
            ],
            proxyRelationships: [
                {
                    id: ROUTE_ID,
                    kind: 'proxy',
                    realAddress: '5Real',
                    delegateAddress: '5Delegate',
                    proxyType: 'Staking',
                    delay: 5,
                    createdAt: '2026-06-05T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        }),
        touchActivity: vi.fn().mockResolvedValue(undefined),
        getPureProxyChainStatuses: vi.fn().mockReturnValue({}),
    },
    resolveAccount: vi.fn().mockReturnValue({ address: '5Test', label: 'Test', signer: { kind: 'software' } }),
    verifyAuthForTransaction: vi.fn().mockResolvedValue(undefined),
    createAdapterFromUnlockedState: vi.fn().mockReturnValue({
        signerKind: 'software',
        isHardware: false,
        signingTimeoutMs: 60000,
        signPayload: vi.fn().mockResolvedValue({ signature: '0x' + '00'.repeat(64) }),
    }),
    createTxOperation: vi.fn().mockResolvedValue({ operationId: 'op-123' }),
    updateTxOperation: vi.fn().mockResolvedValue(undefined),
};
const defaultUnlockedState = { ...mockCtx.vault.requireUnlockedState(), pendingAnnouncements: [] };

describe('estimateStakeFee', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        mockChainHandle.getStorage.mockResolvedValue(undefined);
        mockChainHandle.getFeeEstimate.mockResolvedValue(100000n);
    });

    it('estimates fee for stake on root (netuid=0)', async () => {
        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 0,
            amountRao: '1000000000',
            operation: 'stake',
        });
        expect(result.estimatedFeeRao).toBe('100000');
        expect(result.callJson).toEqual({
            section: 'SubtensorModule',
            method: 'add_stake_limit',
            args: {},
        });
    });

    it('keeps the arguments of a proxied call readable', async () => {
        mockChainHandle.decodeCall.mockReturnValueOnce({
            palletName: 'Proxy',
            methodName: 'proxy',
            args: { real: { type: 'Id', value: '5Real' }, call: { type: 'SubtensorModule', value: { netuid: 7 } } },
        });
        const { callJson } = await estimateStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 7,
            amountRao: '1000000000',
            operation: 'stake',
        });
        expect(callJson).toEqual({
            section: 'Proxy',
            method: 'proxy',
            args: { real: '5Real', call: 'SubtensorModule(netuid: 7)' },
        });
    });

    it('estimates fee for unstake on non-root', async () => {
        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '500000000',
            operation: 'unstake',
            limitPrice: '900000000',
        });
        expect(result.estimatedFeeRao).toBe('100000');
    });

    it('estimates fee for unstakeAll with removeStakeFullLimit', async () => {
        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1',
            operation: 'unstake',
            limitPrice: '900000000',
            unstakeAll: true,
        });
        expect(result.estimatedFeeRao).toBe('100000');
    });

    it('estimates fee for delayed proxy staking by building a proxy announcement for the delegate signer', async () => {
        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Delegate',
            selectedExecutionRouteId: ROUTE_ID,
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1000000000',
            operation: 'stake',
            limitPrice: '1050000000',
        });

        expect(result.estimatedFeeRao).toBe('100000');
        expect(mockChainHandle.getSignerPayload).toHaveBeenCalled();
        expect(mockChainHandle.getFeeEstimate).toHaveBeenCalled();
    });

    it.each([
        ['cannot carry a batch', 0, 'removeStakeFullLimit', 'batchAll'],
        ['cannot run the calls of a batch', 0, 'batchAll', 'removeStakeFullLimit'],
        ['announces each call of a batch', 5, 'removeStakeFullLimit', null],
    ])('asks of a proxy the batch it signs: a type that %s', async (_, delay, granted, refused) => {
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            proxyRelationships: [{ ...defaultUnlockedState.proxyRelationships[0], delay }],
        });
        const palletName = granted === 'batchAll' ? 'utility' : SUBTENSOR_MODULE_PALLET;
        vi.mocked(getProxyFilterData).mockResolvedValueOnce({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [{ proxyType: 'Staking', mode: 'Allow', calls: [{ palletName, callName: granted }] }],
        });
        const estimate = estimateStakeFee(mockCtx, {
            fromAddress: '5Delegate',
            selectedExecutionRouteId: ROUTE_ID,
            netuid: 1,
            amountRao: '0',
            operation: 'unstake',
            batchEntries: [
                { hotkey: VALID_HOTKEY, amountRao: '1000000000' },
                { hotkey: VALID_DESTINATION_COLDKEY, amountRao: '1000000000' },
            ],
        });
        if (refused) await expect(estimate).rejects.toThrow(`Proxy type "Staking" cannot execute ${refused}.`);
        else expect((await estimate).estimatedFeeRao).toBe('100000');
    });

    it('rejects frontend-provided proxyFor even when a route id is present', async () => {
        await expect(
            estimateStakeFee(mockCtx, {
                fromAddress: '5Delegate',
                selectedExecutionRouteId: ROUTE_ID,
                proxyFor: { realAddress: '5Real', proxyType: 'Staking', delay: 5 },
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
                operation: 'stake',
                limitPrice: '1050000000',
            }),
        ).rejects.toThrow('Frontend-provided proxyFor is not accepted for staking proxy execution.');
    });

    it('rejects route mismatch when transaction sender is not the proxy delegate', async () => {
        await expect(
            estimateStakeFee(mockCtx, {
                fromAddress: '5Real',
                selectedExecutionRouteId: ROUTE_ID,
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
                operation: 'stake',
                limitPrice: '1050000000',
            }),
        ).rejects.toThrow('Proxy route signer must match transaction sender.');
    });

    it('rejects self-proxy relationships on submit lookup', async () => {
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            proxyRelationships: [
                {
                    id: 'self-proxy',
                    kind: 'proxy',
                    realAddress: '5Delegate',
                    delegateAddress: '5Delegate',
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2026-06-05T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        });

        await expect(
            estimateStakeFee(mockCtx, {
                fromAddress: '5Delegate',
                selectedExecutionRouteId: 'self-proxy',
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
                operation: 'stake',
                limitPrice: '1050000000',
            }),
        ).rejects.toThrow('Selected staking proxy route was not found.');
    });

    it('rejects unsupported proxy type for the exact staking call', async () => {
        vi.mocked(getProxyFilterData).mockResolvedValueOnce({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [
                {
                    proxyType: 'Staking',
                    mode: 'Allow',
                    calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'removeStake' }],
                },
            ],
        });

        await expect(
            estimateStakeFee(mockCtx, {
                fromAddress: '5Delegate',
                selectedExecutionRouteId: ROUTE_ID,
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
                operation: 'stake',
                limitPrice: '1050000000',
            }),
        ).rejects.toThrow('Proxy type "Staking" cannot execute addStakeLimit.');
    });

    it('supports delegate-first proxy route when the real account is not a wallet account', async () => {
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            accounts: [{ address: '5Delegate', label: 'Delegate', signer: { kind: 'software' } }],
            proxyRelationships: [
                {
                    id: 'external-real-route',
                    kind: 'proxy',
                    realAddress: '5ExternalReal',
                    delegateAddress: '5Delegate',
                    proxyType: 'Staking',
                    delay: 0,
                    createdAt: '2026-06-05T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        });

        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Delegate',
            selectedExecutionRouteId: 'external-real-route',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1000000000',
            operation: 'stake',
            limitPrice: '1050000000',
        });

        expect(result.estimatedFeeRao).toBe('100000');
    });

    it('rejects staking proxy payloads without selected proxy route id', async () => {
        await expect(
            estimateStakeFee(mockCtx, {
                fromAddress: '5Real',
                stakingAccountAddress: '5Real',
                executionSignerAddress: '5Delegate',
                proxyFor: { realAddress: '5Real', proxyType: 'Any', delay: 0 },
                hotkey: VALID_HOTKEY,
                netuid: 1,
                amountRao: '1000000000',
                operation: 'stake',
                limitPrice: '1050000000',
            }),
        ).rejects.toThrow('Selected staking proxy route is required for proxy staking.');
    });

    it('fails open for staking via proxy when runtime proxy permissions are unavailable', async () => {
        vi.mocked(getProxyFilterData).mockResolvedValueOnce({
            specVersion: 1,
            types: [],
            filters: [],
        });

        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Delegate',
            selectedExecutionRouteId: ROUTE_ID,
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1000000000',
            operation: 'stake',
            limitPrice: '1050000000',
        });

        expect(result.estimatedFeeRao).toBe('100000');
    });

    it('estimates wrapper fee from relay address when personal relay is active', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValueOnce(100000n).mockResolvedValueOnce(50000n);

        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1000000000',
            operation: 'stake',
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
        });

        expect(result.estimatedWrapperFeeRao).toBe('50000');
    });

    it('quotes the external service batch without a wallet-owned wrapper fee', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValueOnce(100000n).mockResolvedValueOnce(50000n);

        const result = await estimateStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1000000000',
            operation: 'stake',
            mevShield: true,
            useRelay: true,
        });

        expect(result.estimatedWrapperFeeRao).toBeUndefined();
        expect(result.estimatedFeeRao).toBe('50000');
        expect(prepareEncryptedFeeQuote).not.toHaveBeenCalled();
    });
});

describe('the deposit of a delayed proxy', () => {
    const order = {
        fromAddress: '5Delegate',
        selectedExecutionRouteId: ROUTE_ID,
        hotkey: VALID_HOTKEY,
        netuid: 1,
        amountRao: '1000000000',
        limitPrice: '1050000000',
    };
    const swap = {
        ...order,
        originHotkey: VALID_HOTKEY,
        destinationHotkey: VALID_HOTKEY,
        originNetuid: 1,
        destinationNetuid: 2,
    };
    const entry = { hotkey: VALID_HOTKEY, amountRao: '1' };
    let announcements: unknown;

    beforeEach(() => {
        announcements = null;
        mockChainHandle.getStorage.mockImplementation(async (pallet: string) =>
            pallet === 'Proxy' ? announcements : null,
        );
        mockChainHandle.getConstant.mockImplementation((_: string, name: string) =>
            name === 'AnnouncementDepositBase' ? 36_000_000n : 68_000_000n,
        );
    });
    afterEach(() => {
        mockChainHandle.getStorage.mockReset();
        mockChainHandle.getConstant.mockReset();
    });

    it('is what the chain reserves on the proxy for one more announcement', async () => {
        const first = await estimateStakeFee(mockCtx, { ...order, operation: 'stake' });
        expect(first.announcementDepositRao).toBe('104000000');
        expect(mockChainHandle.getStorage).toHaveBeenCalledWith('Proxy', 'Announcements', ['5Delegate'], '0xhead');

        announcements = [[{}, {}], 172_000_000n];
        const third = await estimateSwapStakeFee(mockCtx, swap);
        expect(third.announcementDepositRao).toBe('68000000');
    });

    it('counts an announcement for each position of a batch', async () => {
        const batchEntries = [entry, entry, entry];
        const sale = await estimateStakeFee(mockCtx, { ...order, operation: 'unstake', batchEntries });
        expect(sale.announcementDepositRao).toBe('240000000');
        const swaps = await estimateSwapStakeFee(mockCtx, { ...swap, batchEntries });
        expect(swaps.announcementDepositRao).toBe('240000000');
    });

    it('is not asked of an account that signs for itself', async () => {
        const result = await estimateStakeFee(mockCtx, {
            ...order,
            fromAddress: '5Test',
            selectedExecutionRouteId: undefined,
            operation: 'stake',
        });
        expect(result.announcementDepositRao).toBeUndefined();
    });
});

describe('estimateSwapStakeFee', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        mockChainHandle.getFeeEstimate.mockResolvedValue(100000n);
    });

    it('estimates wrapper fee from relay address when personal relay is active', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValueOnce(100000n).mockResolvedValueOnce(50000n);

        const result = await estimateSwapStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            originNetuid: 1,
            destinationNetuid: 2,
            amountRao: '1000000000',
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
        });

        expect(result.estimatedWrapperFeeRao).toBe('50000');
    });

    it('estimates wrapper fee from execution signer when personal relay is inactive', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValueOnce(100000n).mockResolvedValueOnce(50000n);

        const result = await estimateSwapStakeFee(mockCtx, {
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            originNetuid: 1,
            destinationNetuid: 2,
            amountRao: '1000000000',
            mevShield: true,
        });

        expect(result.estimatedWrapperFeeRao).toBe('50000');
    });
});

describe('a move to another validator', () => {
    const OTHER_HOTKEY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const payload = {
        destinationHotkey: OTHER_HOTKEY,
        originNetuid: 1,
        amountRao: '1000000000',
        limitPrice: '470000000',
        allowPartial: true,
    };
    const viaProxy = { fromAddress: '5Delegate', selectedExecutionRouteId: ROUTE_ID };
    const routes = {
        direct: { from: { fromAddress: '5Test' }, delay: 0, carrier: null },
        proxied: { from: viaProxy, delay: 0, carrier: 'proxy' },
        announced: { from: viaProxy, delay: 5, carrier: 'announce' },
    } as const;

    beforeEach(() => {
        vi.clearAllMocks();
        mockChainHandle.getFeeEstimate.mockResolvedValue(100000n);
    });

    it.each(
        (Object.keys(routes) as Array<keyof typeof routes>).flatMap((route) => [
            [route, 'one stake', { hotkey: VALID_HOTKEY }],
            [route, 'every stake', { batchEntries: [{ hotkey: VALID_HOTKEY, amountRao: payload.amountRao }] }],
        ]) as Array<[keyof typeof routes, string, object]>,
    )('takes the reviewed limit to another subnet, %s, %s', async (route, _, stake) => {
        const { from, delay, carrier } = routes[route];
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            proxyRelationships: [{ ...defaultUnlockedState.proxyRelationships[0], delay }],
        });
        const order = { ...payload, ...stake, ...from, destinationNetuid: 2 };
        const moved = [
            'SubtensorModule',
            'move_stake_limit',
            [VALID_HOTKEY, OTHER_HOTKEY, 1, 2, '1000000000', '470000000', true],
        ];
        const calls = () => mockChainHandle.buildCall.mock.calls;

        await estimateSwapStakeFee(mockCtx, order);
        expect(calls()).toContainEqual(moved);
        mockChainHandle.buildCall.mockClear();
        await startSwapStake(mockCtx, { ...order, genesisHash: GENESIS, password: 'pass' });
        await vi.waitFor(() => expect(calls()).toHaveLength(carrier ? 2 : 1));
        expect(calls()[0]).toEqual(moved);
        if (carrier) expect(calls()[1].slice(0, 2)).toEqual(['Proxy', carrier]);
    });

    it('asks of a proxy the call it signs', async () => {
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        vi.mocked(getProxyFilterData).mockResolvedValue({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [
                {
                    proxyType: 'Staking',
                    mode: 'Allow',
                    calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'moveStake' }],
                },
            ],
        });
        const move = (destinationNetuid: number) =>
            estimateSwapStakeFee(mockCtx, { ...payload, ...viaProxy, hotkey: VALID_HOTKEY, destinationNetuid });
        try {
            await expect(move(2)).rejects.toThrow('Proxy type "Staking" cannot execute moveStakeLimit.');
            expect((await move(1)).estimatedFeeRao).toBe('100000');
        } finally {
            vi.mocked(getProxyFilterData).mockResolvedValue({
                specVersion: 1,
                types: [{ name: 'Staking', index: 8, deprecated: false }],
                filters: [
                    {
                        proxyType: 'Staking',
                        mode: 'Allow',
                        calls: [{ palletName: 'subtensorModule', callName: '*' }],
                    },
                ],
            });
        }
    });
});

describe('estimateTransferStakeFee', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        mockChainHandle.getFeeEstimate.mockResolvedValue(100000n);
    });

    it('estimates the exact transfer_stake call', async () => {
        const result = await estimateTransferStakeFee(mockCtx, {
            fromAddress: '5Test',
            destinationColdkey: VALID_DESTINATION_COLDKEY,
            hotkey: VALID_HOTKEY,
            originNetuid: 1,
            destinationNetuid: 1,
            amountRao: '1000000000',
        });

        expect(result.estimatedFeeRao).toBe('100000');
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('SubtensorModule', 'transfer_stake', [
            VALID_DESTINATION_COLDKEY,
            VALID_HOTKEY,
            1,
            1,
            '1000000000',
        ]);
    });

    it('rejects an empty sender before constructing the fee payload', async () => {
        await expect(
            estimateTransferStakeFee(mockCtx, {
                fromAddress: '',
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('Sender address is required.');

        expect(mockChainHandle.getSignerPayload).not.toHaveBeenCalled();
    });

    it('rejects a proxy type that cannot execute transferStake', async () => {
        vi.mocked(getProxyFilterData).mockResolvedValueOnce({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [
                {
                    proxyType: 'Staking',
                    mode: 'Allow',
                    calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'moveStake' }],
                },
            ],
        });

        await expect(
            estimateTransferStakeFee(mockCtx, {
                fromAddress: '5Delegate',
                selectedExecutionRouteId: ROUTE_ID,
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('Proxy type "Staking" cannot execute transferStake.');
    });

    it('rejects the staking account as the destination coldkey', async () => {
        await expect(
            estimateTransferStakeFee(mockCtx, {
                fromAddress: VALID_DESTINATION_COLDKEY,
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 2,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow('Destination coldkey must differ from the staking account.');
    });
});

describe('startStake', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns operationId', async () => {
        const result = await startStake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            amountRao: '1000000000',
            limitPrice: '1050000000',
            password: 'pass',
        });
        expect(result.operationId).toBe('op-123');
        expect(mockCtx.createTxOperation).toHaveBeenCalledWith(expect.objectContaining({ kind: 'stake' }));
    });
});

describe('startUnstake', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns operationId for partial unstake', async () => {
        const result = await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 2,
            amountRao: '500000000',
            limitPrice: '950000000',
            password: 'pass',
        });
        expect(result.operationId).toBe('op-123');
    });

    it('returns operationId for full unstake', async () => {
        const result = await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 2,
            amountRao: '1',
            unstakeAll: true,
            limitPrice: '950000000',
            password: 'pass',
        });
        expect(result.operationId).toBe('op-123');
    });
});

describe('startSwapStake', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns operationId', async () => {
        const result = await startSwapStake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            originNetuid: 1,
            destinationNetuid: 2,
            amountRao: '1000000000',
            limitPrice: '470000000',
            password: 'pass',
        });
        expect(result.operationId).toBe('op-123');
    });
});

describe('startTransferStake', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string) =>
            storage === 'TransferToggle' ? true : undefined,
        );
    });

    it('rejects a transfer when the origin subnet disables transfers', async () => {
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string) =>
            storage === 'TransferToggle' ? false : undefined,
        );

        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '1000000000',
                password: 'pass',
            }),
        ).rejects.toThrow('Stake transfers are disabled on subnet 1.');

        expect(mockCtx.createTxOperation).not.toHaveBeenCalled();
    });

    it('rejects a cross-subnet transfer when the destination subnet disables transfers', async () => {
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string, keys?: unknown[]) =>
            storage === 'TransferToggle' ? keys?.[0] !== 2 : undefined,
        );

        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 2,
                amountRao: '1000000000',
                password: 'pass',
            }),
        ).rejects.toThrow('Stake transfers are disabled on subnet 2.');

        expect(mockCtx.createTxOperation).not.toHaveBeenCalled();
    });

    it('rejects a proxy route that cannot submit transferStake', async () => {
        vi.mocked(getProxyFilterData).mockResolvedValueOnce({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [
                {
                    proxyType: 'Staking',
                    mode: 'Allow',
                    calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'moveStake' }],
                },
            ],
        });

        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Delegate',
                selectedExecutionRouteId: ROUTE_ID,
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '1000000000',
                password: 'pass',
            }),
        ).rejects.toThrow('Proxy type "Staking" cannot execute transferStake.');
    });

    it('allows same-subnet transfer of locked alpha because the lock follows the stake', async () => {
        const result = await startTransferStake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            destinationColdkey: VALID_DESTINATION_COLDKEY,
            hotkey: VALID_HOTKEY,
            originNetuid: 1,
            destinationNetuid: 1,
            amountRao: '500000000000',
            password: 'pass',
        });

        expect(result.operationId).toBe('op-123');
        expect(fetchStakeAvailability).not.toHaveBeenCalled();
    });

    it('uses coldkey-wide runtime availability for cross-subnet transfer', async () => {
        vi.mocked(fetchStakePositions).mockResolvedValueOnce([
            {
                netuid: 1,
                hotkey: VALID_HOTKEY,
                alphaAmount: 30,
                taoValue: 30,
                alphaAmountRao: '30000000000',
            },
            {
                netuid: 1,
                hotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspgNXZz4u1S49Y5G',
                alphaAmount: 70,
                taoValue: 70,
                alphaAmountRao: '70000000000',
            },
        ]);
        vi.mocked(fetchStakeAvailability).mockResolvedValueOnce({
            1: { totalRao: '100000000000', lockedRao: '50000000000', availableRao: '50000000000' },
        });

        const result = await startTransferStake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            destinationColdkey: VALID_DESTINATION_COLDKEY,
            hotkey: VALID_HOTKEY,
            originNetuid: 1,
            destinationNetuid: 2,
            amountRao: '30000000000',
            password: 'pass',
        });

        expect(result.operationId).toBe('op-123');
        expect(fetchStakeAvailability).toHaveBeenCalledWith('wss://test.com', '5Test', { requireRuntime: true });
    });

    it('rejects transfer that would uncover collateral on the selected hotkey', async () => {
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string) =>
            storage === 'TransferToggle' ? true : storage === 'MinerCollateral' ? { locked: 400000000000n } : undefined,
        );

        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '700000000000',
                password: 'pass',
            }),
        ).rejects.toThrow(
            'Only 600 α is available on this validator. The remaining stake is reserved for miner collateral.',
        );
    });

    it('rejects same-subnet transfer beyond coldkey-wide collateral availability', async () => {
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string) =>
            storage === 'TransferToggle' ? true : storage === 'ColdkeyMinerCollateral' ? 500000000000n : undefined,
        );

        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '700000000000',
                password: 'pass',
            }),
        ).rejects.toThrow(
            'Only 500 α is available for transfer. The remaining stake is reserved for miner collateral.',
        );
    });

    it('rejects cross-subnet transfer beyond runtime availability including collateral', async () => {
        vi.mocked(fetchStakeAvailability).mockResolvedValueOnce({
            1: { totalRao: '1000000000000', lockedRao: '0', availableRao: '600000000000' },
        });

        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                destinationColdkey: VALID_DESTINATION_COLDKEY,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 2,
                amountRao: '1000000000000',
                password: 'pass',
            }),
        ).rejects.toThrow(
            'Only 600 α is available for cross-subnet transfer. The remaining stake is locked or reserved for miner collateral.',
        );
    });

    it.each([
        ['the staking account', VALID_DESTINATION_COLDKEY, 'Destination coldkey must differ from the staking account.'],
        [
            'an address of another network',
            encodeAddress(decodeAddress(VALID_DESTINATION_COLDKEY), 43),
            'Invalid destination coldkey address format.',
        ],
    ])('rejects %s as destination', async (_name, destinationColdkey, refusal) => {
        await expect(
            startTransferStake(mockCtx, {
                genesisHash: GENESIS,
                fromAddress: VALID_DESTINATION_COLDKEY,
                destinationColdkey,
                hotkey: VALID_HOTKEY,
                originNetuid: 1,
                destinationNetuid: 1,
                amountRao: '1000000000',
                password: 'pass',
            }),
        ).rejects.toThrow(refusal);
    });
});

describe('how long an order is awaited', () => {
    const order = {
        genesisHash: GENESIS,
        fromAddress: '5Test',
        hotkey: VALID_HOTKEY,
        amountRao: '1000000000',
        password: 'pass',
    };
    const route = { destinationColdkey: VALID_DESTINATION_COLDKEY, originNetuid: 1, destinationNetuid: 1 };
    const throughProxy = { ...route, fromAddress: '5Delegate', selectedExecutionRouteId: ROUTE_ID };
    const position = (amountRao: string) => ({ hotkey: VALID_HOTKEY, amountRao });
    const everyPosition = { amountRao: '0', batchEntries: [position('1000000000'), position('2000000000')] };

    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string) =>
            storage === 'TransferToggle' ? true : undefined,
        );
        vi.mocked(fetchRootClaims).mockResolvedValue([CLAIM]);
    });

    it.each([
        [
            'a claim',
            () => startClaimRoot(mockCtx, { ...order, reviewedRao: CLAIM.claimableRao }),
            `Claim · Root dividends · ≈ 0.001 TAO · ${VALID_HOTKEY}`,
        ],
        ['a purchase', () => startStake(mockCtx, { ...order, netuid: 1 }), `Buy · 1 TAO · SN1 · ${VALID_HOTKEY}`],
        ['a sale', () => startUnstake(mockCtx, { ...order, netuid: 1 }), `Sell · 1 α · SN1 · ${VALID_HOTKEY}`],
        [
            'a sale of every position',
            () => startUnstake(mockCtx, { ...order, ...everyPosition, netuid: 1 }),
            'Sell · 3 α · SN1 · All positions',
        ],
        [
            'a swap',
            () => startSwapStake(mockCtx, { ...order, originNetuid: 1, destinationNetuid: 2 }),
            `Swap · 1 α · SN1 → SN2 · ${VALID_HOTKEY}`,
        ],
        [
            'a swap to another validator',
            () => startSwapStake(mockCtx, { ...order, ...route, destinationHotkey: VALID_DESTINATION_COLDKEY }),
            `Swap · 1 α · SN1 → SN1 · ${VALID_DESTINATION_COLDKEY}`,
        ],
        [
            'a swap of every position',
            () => startSwapStake(mockCtx, { ...order, ...everyPosition, originNetuid: 1, destinationNetuid: 2 }),
            'Swap · 3 α · SN1 → SN2 · All positions',
        ],
        [
            'a swap of every position to another validator',
            () =>
                startSwapStake(mockCtx, {
                    ...order,
                    ...everyPosition,
                    ...route,
                    destinationHotkey: VALID_DESTINATION_COLDKEY,
                }),
            `Swap · 3 α · SN1 → SN1 · All positions · ${VALID_DESTINATION_COLDKEY}`,
        ],
        [
            'a stake sent elsewhere',
            () => startTransferStake(mockCtx, { ...order, ...route }),
            `Transfer · 1 α · SN1 → SN1 · ${VALID_DESTINATION_COLDKEY}`,
        ],
        [
            'a stake sent through a proxy',
            () => {
                const [route] = defaultUnlockedState.proxyRelationships;
                const proxyRelationships = [{ ...route, delay: 0 }];
                mockCtx.vault.requireUnlockedState.mockReturnValue({ ...defaultUnlockedState, proxyRelationships });
                return startTransferStake(mockCtx, { ...order, ...throughProxy });
            },
            `Transfer · 1 α · SN1 → SN1 · ${VALID_DESTINATION_COLDKEY}`,
        ],
        [
            'a stake that a proxy with a delay announces',
            () => startTransferStake(mockCtx, { ...order, ...throughProxy }),
            `Announcement · Transfer · 1 α · SN1 → SN1 · ${VALID_DESTINATION_COLDKEY}`,
        ],
        ['a lock', () => startLockStake(mockCtx, { ...order, netuid: 1 }), `Lock Stake · 1 α · SN1 · ${VALID_HOTKEY}`],
        [
            'a lock moved',
            () => startMoveLock(mockCtx, { ...order, netuid: 1, destinationHotkey: VALID_HOTKEY }),
            `Move Lock · SN1 · ${VALID_HOTKEY}`,
        ],
        [
            'a lock kept for good',
            () => startSetPerpetualLock(mockCtx, { ...order, netuid: 1, enabled: true }),
            'Change Lock Mode · Perpetual · SN1',
        ],
    ])('holds for %s, under its own name', async (_, press, named) => {
        await expectOwnClock(mockCtx, vi.mocked(signAndSendExtrinsic), press, named);
    });
});

describe('a claim of root dividends', () => {
    const claim = {
        genesisHash: GENESIS,
        fromAddress: '5Test',
        hotkey: VALID_HOTKEY,
        reviewedRao: CLAIM.claimableRao,
        password: 'pass',
    };
    const throughProxy = { ...claim, fromAddress: '5Delegate', selectedExecutionRouteId: ROUTE_ID };
    const builtCalls = () =>
        mockChainHandle.buildCall.mock.calls.map(([pallet, call, args]: any[]) => [pallet, call, args]);
    const claimCall = ['SubtensorModule', 'claim_root_with_hotkey', [VALID_HOTKEY]];
    const sent = () => vi.mocked(signAndSendExtrinsic).mock.calls;
    const proxied = (relationship: object) =>
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            proxyRelationships: [{ ...defaultUnlockedState.proxyRelationships[0], ...relationship }],
        });

    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue(defaultUnlockedState);
        vi.mocked(fetchRootClaims).mockResolvedValue([CLAIM]);
        vi.mocked(signAndSendExtrinsic).mockResolvedValue({ txHash: '0xabc' } as never);
    });

    it('is listed with the name of its validator, asked for all at once, and its call', async () => {
        const other = { ...CLAIM, hotkey: VALID_DESTINATION_COLDKEY };
        vi.mocked(fetchRootClaims).mockResolvedValue([CLAIM, other]);
        vi.mocked(getValidatorNames).mockResolvedValue({ [VALID_HOTKEY]: 'tao.bot', [other.hotkey]: '' });
        mockChainHandle.buildCall.mockReturnValueOnce(new Uint8Array([7, 148]));
        const claims = await getRootClaims(mockCtx, { address: VALID_HOTKEY });
        expect(claims.map(({ name }) => name)).toEqual(['tao.bot', '']);
        expect(claims[0]).toMatchObject({ ...CLAIM, callDataHex: '0x0794' });
        expect(getValidatorNames).toHaveBeenCalledExactlyOnceWith([VALID_HOTKEY, other.hotkey], 'wss://test.com');
        expect(builtCalls()[0]).toEqual(claimCall);
    });

    it('is signed by the account itself, unshielded', async () => {
        await startClaimRoot(mockCtx, claim);
        await vi.waitFor(() => expect(sent()).toHaveLength(1));
        expect(sent()[0][1]).toBe('5Test');
        expect(builtCalls()).toEqual([claimCall]);
        expect(signAndSubmitEncrypted).not.toHaveBeenCalled();
        expect(mockCtx.verifyAuthForTransaction).toHaveBeenCalledWith('pass', undefined);
    });

    it('is signed by a proxy, once the claim of the account it acts for is read again', async () => {
        proxied({ delay: 0 });
        await startClaimRoot(mockCtx, throughProxy);
        await vi.waitFor(() => expect(sent()).toHaveLength(1));
        expect(sent()[0][1]).toBe('5Delegate');
        expect(fetchRootClaims).toHaveBeenCalledWith('5Real', 'wss://test.com');
        expect(builtCalls()).toEqual([claimCall, ['Proxy', 'proxy', ['5Real', 'Staking', expect.any(Uint8Array)]]]);
    });

    it('is announced by a proxy with a delay, which keeps it to execute it later', async () => {
        await startClaimRoot(mockCtx, throughProxy);
        await vi.waitFor(() => expect(persistAnnouncementFromApproval).toHaveBeenCalledOnce());
        expect(builtCalls().slice(-2)).toEqual([
            claimCall,
            ['Proxy', 'announce', ['5Real', expect.stringMatching(/^0x/)]],
        ]);
        expect(vi.mocked(persistAnnouncementFromApproval).mock.calls[0][2]).toMatchObject({
            realAddress: '5Real',
            delegateAddress: '5Delegate',
            delay: 5,
        });
    });

    it('is not announced twice', async () => {
        await startClaimRoot(mockCtx, throughProxy);
        await vi.waitFor(() => expect(persistAnnouncementFromApproval).toHaveBeenCalledOnce());
        const { callHash } = vi.mocked(persistAnnouncementFromApproval).mock.calls[0][2];
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            pendingAnnouncements: [{ realAddress: '5Real', delegateAddress: '5Delegate', callHash }],
        });
        await expect(startClaimRoot(mockCtx, throughProxy)).rejects.toThrow('identical pending announcement');
        expect(mockCtx.verifyAuthForTransaction).not.toHaveBeenCalled();
        expect(mockCtx.createTxOperation).not.toHaveBeenCalled();
    });

    it.each([
        ['0', { phase: 'error', error: 'staking:claim.tookNothing', txHash: '0xabc' }],
        ['36574596', { phase: 'done', error: undefined, txHash: '0xabc' }],
    ])('ends as the chain says, once it took %s rao', async (tao, end) => {
        const claimed = {
            section: 'subtensorModule',
            method: 'RootClaimed',
            data: { coldkey: '5Test', tao: BigInt(tao) },
        };
        vi.mocked(signAndSendExtrinsic).mockResolvedValue({ txHash: '0xabc', events: [{ event: claimed }] } as never);
        await startClaimRoot(mockCtx, claim);
        await vi.waitFor(() =>
            expect(mockCtx.updateTxOperation).toHaveBeenCalledExactlyOnceWith('op-123', expect.objectContaining(end)),
        );
    });

    it.each([
        ['would take nothing', [{ ...CLAIM, claimableRao: '0' }]],
        ['was made meanwhile', []],
        ['is of another validator', [{ ...CLAIM, hotkey: VALID_DESTINATION_COLDKEY }]],
    ])('is not signed when it %s', async (_, claims) => {
        vi.mocked(fetchRootClaims).mockResolvedValue(claims);
        await expect(startClaimRoot(mockCtx, claim)).rejects.toThrow('staking:claim.nothing');
        expect(mockCtx.verifyAuthForTransaction).not.toHaveBeenCalled();
        expect(mockCtx.createTxOperation).not.toHaveBeenCalled();
    });

    it('is signed while it pays about what was reviewed, and not once it pays less', async () => {
        vi.mocked(fetchRootClaims).mockResolvedValue([{ ...CLAIM, claimableRao: '989999' }]);
        await expect(startClaimRoot(mockCtx, claim)).rejects.toThrow('staking:claim.fell');
        expect(mockCtx.createTxOperation).not.toHaveBeenCalled();

        vi.mocked(fetchRootClaims).mockResolvedValue([{ ...CLAIM, claimableRao: '990000' }]);
        await startClaimRoot(mockCtx, claim);
        await vi.waitFor(() => expect(sent()).toHaveLength(1));
    });

    it('is not signed when the node does not say what it pays', async () => {
        vi.mocked(fetchRootClaims).mockRejectedValue(new Error('timeout'));
        await expect(startClaimRoot(mockCtx, claim)).rejects.toThrow('timeout');
        expect(mockCtx.createTxOperation).not.toHaveBeenCalled();
    });

    it.each([
        ['SubtensorModule.RootClaimTooHeavy', 'staking:claim.tooHeavy'],
        ['SubtensorModule.BasketDepositPending', 'staking:claim.settling'],
        ['Another refusal', 'Another refusal'],
    ])('says why the chain refused it: %s', async (refusal, error) => {
        vi.mocked(signAndSendExtrinsic).mockRejectedValueOnce(new Error(refusal));
        await startClaimRoot(mockCtx, claim);
        await vi.waitFor(() =>
            expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                'op-123',
                expect.objectContaining({ phase: 'error', error }),
            ),
        );
    });

    it('is priced with its later execution when a proxy announces it', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValueOnce(100000n).mockResolvedValueOnce(7600000n);
        const fees = await estimateClaimRootFee(mockCtx, throughProxy);
        expect(fees).toMatchObject({ estimatedFeeRao: '100000', executionFeeRao: '7600000' });
        expect(builtCalls()).toEqual([
            claimCall,
            ['Proxy', 'announce', ['5Real', expect.stringMatching(/^0x/)]],
            [
                'Proxy',
                'proxy_announced',
                {
                    delegate: { Id: '5Delegate' },
                    real: { Id: '5Real' },
                    force_proxy_type: 'Staking',
                    call: expect.any(Uint8Array),
                },
            ],
        ]);
        expect(await estimateClaimRootFee(mockCtx, claim)).not.toHaveProperty('executionFeeRao');
    });

    it('is priced as it is signed, and never through a proxy that may not make it', async () => {
        proxied({ delay: 0 });
        const { estimatedFeeRao } = await estimateClaimRootFee(mockCtx, throughProxy);
        expect(estimatedFeeRao).toBe('100000');
        expect(mockChainHandle.getSignerPayload).toHaveBeenCalledWith(expect.any(Uint8Array), '5Delegate');
        expect(builtCalls()).toEqual([claimCall, ['Proxy', 'proxy', ['5Real', 'Staking', expect.any(Uint8Array)]]]);

        vi.mocked(getProxyFilterData).mockResolvedValueOnce({
            specVersion: 1,
            types: [{ name: 'Staking', index: 8, deprecated: false }],
            filters: [
                {
                    proxyType: 'Staking',
                    mode: 'Allow',
                    calls: [{ palletName: 'subtensorModule', callName: 'addStake' }],
                },
            ],
        } as never);
        await expect(estimateClaimRootFee(mockCtx, throughProxy)).rejects.toThrow(
            'Proxy type "Staking" cannot execute claimRootWithHotkey.',
        );
    });
});

describe('getAlphaPrices', () => {
    it('returns prices', async () => {
        const result = await getAlphaPrices(mockCtx);
        expect(result.prices).toEqual({ '1': 0.5, '2': 1.0 });
    });
});

describe('Transfer Stake execution errors', () => {
    const payload = {
        genesisHash: GENESIS,
        fromAddress: '5Test',
        destinationColdkey: VALID_DESTINATION_COLDKEY,
        hotkey: VALID_HOTKEY,
        originNetuid: 1,
        destinationNetuid: 2,
        amountRao: '1000000000',
        password: 'pass',
        mevShield: true,
    };
    const innerWindow = { fromBlock: 100, toBlock: 113 };
    const routes = [
        { name: 'same signer', useRelay: false, relayAddress: undefined, compensateRelayFee: false },
        { name: 'personal relay', useRelay: true, relayAddress: '5Relay', compensateRelayFee: false },
        { name: 'external relay', useRelay: true, relayAddress: undefined, compensateRelayFee: false },
    ];
    const errors = [
        ['TransferDisallowed', 'staking:error.transferDisallowed'],
        ['SubtokenDisabled', 'staking:error.transferSubtokenDisabled'],
        ['AmountTooLow', 'staking:error.transferAmountTooLow'],
        ['RootStakeLocked', 'staking:error.transferRootStakeLocked'],
        ['StakeUnavailable', 'staking:error.transferStakeUnavailable'],
        ['AccountRejectsLockedAlpha', 'staking:error.transferAccountRejectsLockedAlpha'],
        ['LockHotkeyMismatch', 'staking:error.transferLockHotkeyMismatch'],
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        mockCtx.vault.requireUnlockedState.mockReturnValue({
            ...defaultUnlockedState,
            accounts: [
                ...defaultUnlockedState.accounts,
                { address: '5Relay', label: 'Relay', signer: { kind: 'software' } },
            ],
        });
        mockChainHandle.getStorage.mockImplementation(async (_pallet: string, storage: string) =>
            storage === 'TransferToggle' ? true : undefined,
        );
        vi.mocked(signAndSubmitEncrypted).mockResolvedValue({
            txHash: '0xwrapper',
            blockHash: '0xblock',
            innerTxHash: '0xinner',
            innerWindow,
        });
        vi.mocked(signEncryptAndSubmitViaRelay).mockResolvedValue({
            innerTxHash: '0xrelayinner',
            innerWindow,
            relayResult: { success: true, submissionId: 'relay-submission', blockHash: '0xrelayblock' },
        });
        vi.mocked(verifyInnerTransaction).mockReset().mockResolvedValue({ found: true, success: true });
    });

    describe.each(routes)('$name', (route) => {
        const hashes =
            route.name === 'external relay'
                ? { txHash: 'relay-submission', blockHash: '0xrelayblock', innerTxHash: '0xrelayinner' }
                : { txHash: '0xwrapper', blockHash: '0xblock', innerTxHash: '0xinner' };

        it.each(errors)('maps inner %s and retains wrapper inclusion', async (code, expected) => {
            const raw = `Chain error: SubtensorModule.${code}`;
            vi.mocked(verifyInnerTransaction).mockResolvedValueOnce({ found: true, success: false, error: raw });
            await startTransferStake(mockCtx, { ...payload, ...route });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    ...hashes,
                    viaMevShield: true,
                    innerError: expected,
                    finalizationStatus: 'in_block',
                    error: expected,
                }),
            );
            expect(mockCtx.updateTxOperation).not.toHaveBeenCalledWith(
                'op-123',
                expect.objectContaining({ phase: 'done' }),
            );
            expect(mockCtx.vault.touchActivity).not.toHaveBeenCalled();
            expect(invalidateStakePositions).not.toHaveBeenCalled();
            expect(followTransaction).toHaveBeenCalledWith(mockChainHandle, hashes.innerTxHash, innerWindow);
            expect(errDetail).toHaveBeenCalledWith(expect.objectContaining({ message: raw }));
            expect(debug).toHaveBeenCalledWith(
                '[staking]',
                expect.stringContaining('inner tx verification failed'),
                expect.anything(),
            );
            expect(toLedgerUserError).not.toHaveBeenCalled();
            if (route.name === 'external relay') {
                expect(signEncryptAndSubmitViaRelay).toHaveBeenCalledTimes(1);
                expect(signAndSubmitEncrypted).not.toHaveBeenCalled();
            } else {
                expect(signAndSubmitEncrypted).toHaveBeenCalledTimes(1);
                expect(vi.mocked(signAndSubmitEncrypted).mock.calls[0][5]?.relayAddress).toBe(route.relayAddress);
                expect(signEncryptAndSubmitViaRelay).not.toHaveBeenCalled();
            }
        });

        it.each([
            [new Error('Verification timed out.'), 'Verification timed out.'],
            [null, 'Inner transaction failed.'],
        ])('preserves unknown inner error %j', async (failure, expected) => {
            vi.mocked(verifyInnerTransaction).mockRejectedValueOnce(failure);
            await startTransferStake(mockCtx, { ...payload, ...route });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                    'op-123',
                    expect.objectContaining({
                        phase: 'error',
                        ...hashes,
                        error: expected,
                        innerError: expected,
                        finalizationStatus: 'in_block',
                    }),
                ),
            );
        });

        it('retains success and activity after inner verification', async () => {
            await startTransferStake(mockCtx, { ...payload, ...route });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                    'op-123',
                    expect.objectContaining({
                        phase: 'done',
                        ...hashes,
                        viaMevShield: true,
                        finalizationStatus: 'in_block',
                        error: undefined,
                    }),
                ),
            );
            expect(invalidateStakePositions).not.toHaveBeenCalled();
            expect(mockCtx.vault.touchActivity).toHaveBeenCalledTimes(1);
            expect(mockCtx.updateTxOperation).not.toHaveBeenCalledWith(
                'op-123',
                expect.objectContaining({ phase: 'error' }),
            );
        });

        it.each(['stake', 'unstake', 'swap'] as const)('does not remap %s inner errors', async (operation) => {
            const raw = 'Chain error: SubtensorModule.StakeUnavailable';
            vi.mocked(verifyInnerTransaction).mockResolvedValueOnce({ found: true, success: false, error: raw });
            const base = {
                genesisHash: GENESIS,
                fromAddress: '5Test',
                hotkey: VALID_HOTKEY,
                amountRao: '1000000000',
                password: 'pass',
                mevShield: true,
                ...route,
            };
            if (operation === 'stake') await startStake(mockCtx, { ...base, netuid: 1, limitPrice: '1000000000' });
            else if (operation === 'unstake')
                await startUnstake(mockCtx, { ...base, netuid: 1, limitPrice: '1000000000' });
            else await startSwapStake(mockCtx, { ...base, originNetuid: 1, destinationNetuid: 2 });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                    'op-123',
                    expect.objectContaining({
                        phase: 'error',
                        ...hashes,
                        error: raw,
                        innerError: raw,
                        finalizationStatus: 'in_block',
                    }),
                ),
            );
        });

        it('maps Ledger wrapper failures after the existing device normalization', async () => {
            mockCtx.createAdapterFromUnlockedState.mockReturnValueOnce({
                signerKind: 'ledger',
                isHardware: true,
                signingTimeoutMs: 120000,
            });
            const failure = new Error('device failure');
            vi.mocked(toLedgerUserError).mockReturnValueOnce(new Error('AmountTooLow'));
            if (route.name === 'external relay') vi.mocked(signEncryptAndSubmitViaRelay).mockRejectedValueOnce(failure);
            else vi.mocked(signAndSubmitEncrypted).mockRejectedValueOnce(failure);
            await startTransferStake(mockCtx, { ...payload, ...route });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    finalizationStatus: 'failed',
                    error: 'staking:error.transferAmountTooLow',
                }),
            );
            expect(toLedgerUserError).toHaveBeenCalledWith(failure);
            expect(verifyInnerTransaction).not.toHaveBeenCalled();
        });

        it('keeps wrapper submission failures in the outer handler', async () => {
            const failure = new Error('Wrapper submission failed.');
            if (route.name === 'external relay') vi.mocked(signEncryptAndSubmitViaRelay).mockRejectedValueOnce(failure);
            else vi.mocked(signAndSubmitEncrypted).mockRejectedValueOnce(failure);
            await startTransferStake(mockCtx, { ...payload, ...route });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    finalizationStatus: 'failed',
                    error: failure.message,
                }),
            );
            expect(verifyInnerTransaction).not.toHaveBeenCalled();
        });
    });

    describe('standard transfer verification', () => {
        const inclusion = { txHash: '0xtransfer', blockHash: '0xblock', blockNumber: '123' };

        beforeEach(() => {
            vi.mocked(signAndSendExtrinsic).mockResolvedValue(inclusion);
        });

        it('marks done only after verifying the exact included transfer', async () => {
            await startTransferStake(mockCtx, { ...payload, mevShield: false });
            await vi.waitFor(() => expect(mockCtx.vault.touchActivity).toHaveBeenCalledTimes(1));
            expect(verifyInnerTransaction).toHaveBeenCalledExactlyOnceWith(mockChainHandle, '0xblock', '0xtransfer');
            expect(mockCtx.updateTxOperation).toHaveBeenCalledExactlyOnceWith('op-123', {
                phase: 'done',
                deadlineAt: undefined,
                ...inclusion,
                message: expect.any(String),
                finalizationStatus: 'in_block',
                error: undefined,
            });
            expect(signAndSendExtrinsic).toHaveBeenCalledTimes(1);
            expect(invalidateStakePositions).toHaveBeenCalledExactlyOnceWith('5Test', 'wss://test.com');
            expect(vi.mocked(invalidateStakePositions).mock.invocationCallOrder[0]).toBeLessThan(
                mockCtx.updateTxOperation.mock.invocationCallOrder[0],
            );
        });

        it('waits for verification and invalidates the captured network even after selection changes', async () => {
            let resolveVerification!: (value: { found: boolean; success: boolean }) => void;
            vi.mocked(verifyInnerTransaction).mockReturnValueOnce(
                new Promise((resolve) => {
                    resolveVerification = resolve;
                }),
            );
            await startTransferStake(mockCtx, { ...payload, mevShield: false });
            await vi.waitFor(() => expect(verifyInnerTransaction).toHaveBeenCalledTimes(1));
            expect(invalidateStakePositions).not.toHaveBeenCalled();
            expect(mockCtx.updateTxOperation).not.toHaveBeenCalled();
            mockCtx.vault.requireUnlockedState.mockReturnValue({
                ...defaultUnlockedState,
                network: { ...defaultUnlockedState.network, rpcEndpoint: 'wss://other' },
            });
            resolveVerification({ found: true, success: true });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                    'op-123',
                    expect.objectContaining({ phase: 'done' }),
                ),
            );
            expect(invalidateStakePositions).toHaveBeenCalledExactlyOnceWith('5Test', 'wss://test.com');
        });

        it.each(errors)('retains inclusion and maps verified %s', async (code, expected) => {
            vi.mocked(verifyInnerTransaction).mockResolvedValueOnce({
                found: true,
                success: false,
                error: `SubtensorModule.${code}`,
            });
            await startTransferStake(mockCtx, { ...payload, mevShield: false });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledExactlyOnceWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    ...inclusion,
                    finalizationStatus: 'failed',
                    error: expected,
                    dispatchOutcome: 'failure',
                }),
            );
            expect(mockCtx.vault.touchActivity).not.toHaveBeenCalled();
            expect(invalidateStakePositions).not.toHaveBeenCalled();
            expect(signAndSendExtrinsic).toHaveBeenCalledTimes(1);
        });

        it.each([
            {
                name: 'read failure',
                verdict: { found: false, success: false, error: 'RPC unavailable' },
                status: 'submitted',
            },
            { name: 'missing transaction', verdict: { found: false, success: false }, status: 'submitted' },
            { name: 'missing success event', verdict: { found: true, success: false }, status: 'in_block' },
        ])('keeps $name unknown without resending or reporting failure', async ({ verdict, status }) => {
            vi.mocked(verifyInnerTransaction).mockResolvedValueOnce(verdict);
            await startTransferStake(mockCtx, { ...payload, mevShield: false });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledExactlyOnceWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    ...inclusion,
                    finalizationStatus: status,
                    error: 'staking:error.transferVerificationUnknown',
                    dispatchOutcome: 'unknown',
                }),
            );
            expect(mockCtx.vault.touchActivity).not.toHaveBeenCalled();
            expect(invalidateStakePositions).not.toHaveBeenCalled();
            expect(signAndSendExtrinsic).toHaveBeenCalledTimes(1);
        });

        it('keeps a missing inclusion block unknown without attempting verification', async () => {
            vi.mocked(signAndSendExtrinsic).mockResolvedValueOnce({ txHash: inclusion.txHash });
            await startTransferStake(mockCtx, { ...payload, mevShield: false });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledExactlyOnceWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    txHash: inclusion.txHash,
                    blockHash: undefined,
                    blockNumber: undefined,
                    finalizationStatus: 'submitted',
                    error: 'staking:error.transferVerificationUnknown',
                    dispatchOutcome: 'unknown',
                }),
            );
            expect(verifyInnerTransaction).not.toHaveBeenCalled();
            expect(mockCtx.vault.touchActivity).not.toHaveBeenCalled();
            expect(invalidateStakePositions).not.toHaveBeenCalled();
        });

        it.each([
            { delay: 0, mevShield: false, outcome: 'success' },
            { delay: 0, mevShield: false, outcome: 'unknown' },
            { delay: 5, mevShield: false, outcome: 'success' },
            { delay: 5, mevShield: true, outcome: 'success' },
            { delay: 5, mevShield: false, outcome: 'unknown' },
            { delay: 5, mevShield: true, outcome: 'unknown' },
            { delay: 5, mevShield: true, outcome: 'failed' },
            { delay: 5, mevShield: true, outcome: 'persist failure' },
        ])('preserves proxy delay=$delay future MEV=$mevShield on $outcome', async ({ delay, mevShield, outcome }) => {
            mockCtx.vault.requireUnlockedState.mockReturnValue({
                ...defaultUnlockedState,
                proxyRelationships: defaultUnlockedState.proxyRelationships.map((route: any) => ({ ...route, delay })),
            });
            vi.mocked(verifyInnerTransaction).mockResolvedValueOnce(
                outcome === 'success'
                    ? { found: true, success: true }
                    : outcome === 'failed'
                      ? { found: true, success: false, error: 'AmountTooLow' }
                      : { found: false, success: false, error: 'RPC unavailable' },
            );
            if (outcome === 'persist failure')
                vi.mocked(persistAnnouncementFromApproval).mockRejectedValueOnce(new Error('storage unavailable'));
            await startTransferStake(mockCtx, {
                ...payload,
                fromAddress: '5Delegate',
                selectedExecutionRouteId: ROUTE_ID,
                mevShield,
            });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledExactlyOnceWith(
                    'op-123',
                    expect.objectContaining({
                        phase: outcome === 'success' ? 'done' : 'error',
                        ...(outcome === 'success' && {
                            message: delay > 0 ? 'tx:transfer.announced' : 'tx:status.inBlock',
                        }),
                        ...inclusion,
                        finalizationStatus:
                            outcome === 'success' ? 'in_block' : outcome === 'failed' ? 'failed' : 'submitted',
                        error:
                            outcome === 'success'
                                ? undefined
                                : outcome === 'failed'
                                  ? 'staking:error.transferAmountTooLow'
                                  : 'staking:error.transferVerificationUnknown',
                    }),
                ),
            );
            expect(signAndSendExtrinsic).toHaveBeenCalledTimes(1);
            expect(verifyInnerTransaction).toHaveBeenCalledExactlyOnceWith(
                mockChainHandle,
                inclusion.blockHash,
                inclusion.txHash,
            );
            expect(signAndSubmitEncrypted).not.toHaveBeenCalled();
            expect(signEncryptAndSubmitViaRelay).not.toHaveBeenCalled();
            if (delay === 0 && outcome === 'success') {
                expect(invalidateStakePositions).toHaveBeenCalledExactlyOnceWith('5Real', 'wss://test.com');
                expect(vi.mocked(invalidateStakePositions).mock.invocationCallOrder[0]).toBeLessThan(
                    mockCtx.updateTxOperation.mock.invocationCallOrder[0],
                );
            } else expect(invalidateStakePositions).not.toHaveBeenCalled();
            if (delay > 0 && outcome !== 'failed') {
                expect(persistAnnouncementFromApproval).toHaveBeenCalledExactlyOnceWith(mockCtx, 'wss://test.com', {
                    callDataHex: '0x0501',
                    callHash: expect.stringMatching(/^0x[0-9a-f]{64}$/),
                    delay,
                    realAddress: '5Real',
                    delegateAddress: '5Delegate',
                    proxyType: 'Staking',
                    mevShield: mevShield || undefined,
                });
            } else expect(persistAnnouncementFromApproval).not.toHaveBeenCalled();
            if (outcome === 'persist failure')
                expect(debug).toHaveBeenCalledWith(
                    '[staking]',
                    'persist uncertain transfer announcement failed',
                    expect.anything(),
                );
        });

        it.each(['stake', 'unstake', 'swap'] as const)(
            'does not add verification to standard %s',
            async (operation) => {
                const base = {
                    genesisHash: GENESIS,
                    fromAddress: '5Test',
                    hotkey: VALID_HOTKEY,
                    amountRao: '1000000000',
                    password: 'pass',
                    mevShield: false,
                };
                if (operation === 'stake') await startStake(mockCtx, { ...base, netuid: 1 });
                else if (operation === 'unstake') await startUnstake(mockCtx, { ...base, netuid: 1 });
                else await startSwapStake(mockCtx, { ...base, originNetuid: 1, destinationNetuid: 2 });
                await vi.waitFor(() => expect(mockCtx.vault.touchActivity).toHaveBeenCalledTimes(1));
                // A sale and a swap read the stakes again before they are checked, and never once sent.
                expect(invalidateStakePositions).toHaveBeenCalledTimes(operation === 'stake' ? 0 : 1);
                expect(verifyInnerTransaction).not.toHaveBeenCalled();
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                    'op-123',
                    expect.objectContaining({ phase: 'done' }),
                );
            },
        );
    });

    describe.each([
        { name: 'same-subnet', destinationNetuid: 1, amountRao: '500000000000', prefix: '' },
        {
            name: 'cross-subnet',
            destinationNetuid: 2,
            amountRao: '1000000000',
            prefix: 'Chain error: SubtensorModule.',
        },
    ])('standard $name errors', ({ destinationNetuid, amountRao, prefix }) => {
        it.each(errors)('maps %s through the same transfer mapping', async (code, expected) => {
            vi.mocked(signAndSendExtrinsic).mockRejectedValueOnce(new Error(`${prefix}${code}`));
            await startTransferStake(mockCtx, { ...payload, destinationNetuid, amountRao, mevShield: false });
            await vi.waitFor(() =>
                expect(mockCtx.updateTxOperation).toHaveBeenCalledWith('op-123', {
                    phase: 'error',
                    deadlineAt: undefined,
                    finalizationStatus: 'failed',
                    error: expected,
                }),
            );
            expect(verifyInnerTransaction).not.toHaveBeenCalled();
        });
    });

    it('preserves standard non-transfer StakeUnavailable handling', async () => {
        vi.mocked(signAndSendExtrinsic).mockRejectedValueOnce(new Error('StakeUnavailable'));
        await startUnstake(mockCtx, {
            genesisHash: GENESIS,
            fromAddress: '5Test',
            hotkey: VALID_HOTKEY,
            netuid: 1,
            limitPrice: '1000000000',
            amountRao: '1000000000',
            password: 'pass',
        });
        await vi.waitFor(() =>
            expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                'op-123',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'Stake is locked and cannot be unstaked. Check lock details on the position.',
                }),
            ),
        );
    });

    it('preserves mapping priority when an error contains multiple known codes', async () => {
        vi.mocked(signAndSendExtrinsic).mockRejectedValueOnce(
            new Error(
                errors
                    .map(([code]) => code)
                    .reverse()
                    .join(' '),
            ),
        );
        await startTransferStake(mockCtx, { ...payload, mevShield: false });
        await vi.waitFor(() =>
            expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                'op-123',
                expect.objectContaining({
                    phase: 'error',
                    error: 'staking:error.transferDisallowed',
                }),
            ),
        );
    });

    it('preserves HTTP relay rejection without attempting inner verification', async () => {
        vi.mocked(signEncryptAndSubmitViaRelay).mockResolvedValueOnce({
            innerTxHash: '0xinner',
            innerWindow,
            relayResult: { success: false, error: 'Relay rejected submission.' },
        });
        await startTransferStake(mockCtx, { ...payload, useRelay: true });
        await vi.waitFor(() =>
            expect(mockCtx.updateTxOperation).toHaveBeenCalledWith(
                'op-123',
                expect.objectContaining({
                    phase: 'error',
                    finalizationStatus: 'failed',
                    error: 'Relay rejected submission.',
                }),
            ),
        );
        expect(verifyInnerTransaction).not.toHaveBeenCalled();
    });
});
