/**
 * Unit tests for persistAnnouncementAfterSend: the record must survive an RPC failure
 * during the post-broadcast chain read (crash-safe persistence).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const addPendingAnnouncementMock = vi.fn((...args: unknown[]) => args[0]);

const mockClient = {
    request: vi.fn(),
};

const mockChainHandle = {
    decodeCall: vi.fn(),
    decodeCallRecursive: vi.fn(),
    endpoint: 'wss://test',
};

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(() => Promise.resolve(mockChainHandle)),
}));

vi.mock('../../chain/transport', () => ({
    getClient: vi.fn(() => Promise.resolve(mockClient)),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../../domain/vault', () => ({
    addPendingAnnouncement: (...args: unknown[]) => addPendingAnnouncementMock(...args),
    assertNoDuplicateAnnouncement: vi.fn(),
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(),
}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn(),
}));

vi.mock('../../proxy-chain', () => ({
    wrapCallForProxyOrAnnounce: vi.fn(),
    estimateProxyTransferFee: vi.fn(),
    buildProxyCallDataOrAnnounce: vi.fn(),
    getAnnouncementDepositInfo: vi.fn(),
}));

vi.mock('../../multisig-service', () => ({
    buildAsMultiExtrinsic: vi.fn(),
    calculateMultisigDeposit: vi.fn(),
    getMultisigDepositInfo: vi.fn(),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn(() => vi.fn()),
}));

import { persistAnnouncementAfterSend } from '../extrinsic';

const meta = {
    callHash: '0xhash',
    callDataHex: '0x0400',
    delay: 0,
    realAddress: '5Real',
    delegateAddress: '5Delegate',
    proxyType: 'Any',
} as never;

function makeCtx() {
    return {
        vault: {
            requireUnlockedState: () => ({ settings: { network: { genesisHash: '0xGEN' } } }),
            patchAndPersistVault: vi.fn(async (fn: any) => {
                fn({ pendingAnnouncements: [] });
            }),
            buildUnlockedMemory: vi.fn(),
        },
        ensurePendingReconcileAlarm: vi.fn(),
        reconcileActivePending: vi.fn(),
    } as never;
}

describe('persistAnnouncementAfterSend', () => {
    beforeEach(() => {
        mockClient.request.mockReset();
        mockChainHandle.decodeCallRecursive.mockReset();
        addPendingAnnouncementMock.mockClear();
    });

    it('records confirmedOnChain with decoded description when the chain read succeeds', async () => {
        mockClient.request.mockResolvedValue({ number: '0x1f4' });
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Balances',
            methodName: 'transfer_keep_alive',
            args: { dest: '5abc', value: '100' },
        });

        await persistAnnouncementAfterSend(makeCtx(), 'wss://test', meta);

        expect(addPendingAnnouncementMock).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                callHash: '0xhash',
                callDataHex: '0x0400',
                description: 'balances.transferKeepAlive',
                announcedAtBlock: 500,
                confirmedOnChain: true,
            }),
        );
    });

    it('still persists the record with empty label when the chain read fails (crash-safe)', async () => {
        const { getChainHandle } = await import('../../chain');
        (getChainHandle as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('RPC down'));

        await persistAnnouncementAfterSend(makeCtx(), 'wss://test', meta);

        expect(addPendingAnnouncementMock).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                callHash: '0xhash',
                callDataHex: '0x0400',
                description: '',
                announcedAtBlock: 0,
                confirmedOnChain: false,
            }),
        );
    });
});
