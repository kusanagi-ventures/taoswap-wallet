// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/preact';
import { useTxOperationStatus } from '../useTxOperationStatus';
import { sendMessage } from '../api';
import { buildNestedResult } from '../result-builders';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import type { TxOperationStatus } from '../../../shared/types';
vi.mock('../api', () => ({ sendMessage: vi.fn() }));
afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});
const receipt: TxOperationStatus = {
    operationId: 'saved',
    kind: 'transfer',
    signerKind: 'software',
    phase: 'error',
    createdAt: 1,
    updatedAt: 2,
    txHash: '0xsubmitted',
    dispatchOutcome: 'unknown',
    verificationContext: { genesisHash: 'original', rpcEndpoint: 'wss://original.invalid' },
};
describe('the links of an order that was followed', () => {
    it('lead to the network it went to, whatever the wallet is on by its end', async () => {
        const sentTo = { genesisHash: FINNEY_GENESIS_HASH, rpcEndpoint: 'wss://finney.invalid' };
        const order = { ...receipt, txHash: '0xouter', innerTxHash: '0xinner', verificationContext: sentTo };
        const network = { genesisHash: '0xother', rpcEndpoint: 'ws://127.0.0.1:9944' };
        const links = () => {
            const { txHash, innerTxHash } = order;
            const end = {
                headerTitle: '',
                variant: 'mevShield' as const,
                txHash,
                innerTxHash,
                blockHash: '0xb',
                network,
            };
            const { sections, inspect } = buildNestedResult(end).model;
            const urls = sections!.flatMap(({ hashes }) => hashes!.map(({ kind, url }) => kind === 'tx' && url));
            return [urls.filter(Boolean), inspect?.rpcEndpoint];
        };
        expect(links()[1]).toBe(network.rpcEndpoint);
        vi.mocked(sendMessage).mockResolvedValue(order);
        const { result } = renderHook(() => useTxOperationStatus({ operationId: 'saved' }));
        await waitFor(() => expect(result.current.status).toEqual(order));
        const pages = ['0xouter', '0xinner'].map((hash) => `https://taoswap.org/extrinsics/${hash}`);
        expect(links()).toEqual([pages, sentTo.rpcEndpoint]);
    });
});
describe('saved unknown transaction receipt', () => {
    it('survives clearing the completed UI action and resets for a new operation', async () => {
        vi.mocked(sendMessage).mockResolvedValue(receipt);
        const { result, rerender } = renderHook(({ operationId }) => useTxOperationStatus({ operationId }), {
            initialProps: { operationId: 'saved' as string | undefined },
        });
        await waitFor(() => expect(result.current.status).toEqual(receipt));
        rerender({ operationId: undefined });
        await waitFor(() => expect(result.current.status).toEqual(receipt));
        vi.mocked(sendMessage).mockResolvedValue(null);
        rerender({ operationId: 'next' });
        await waitFor(() => expect(result.current.status).toBeNull());
        expect(sendMessage).toHaveBeenCalledWith('get_tx_operation_status', { operationId: 'next' });
        expect(vi.mocked(sendMessage).mock.calls.every(([, payload]) => !('refresh' in (payload as object)))).toBe(
            true,
        );
    });
    it('does not keep pre-sign failures as a recoverable submitted receipt', async () => {
        vi.mocked(sendMessage).mockResolvedValue({ ...receipt, txHash: undefined, dispatchOutcome: undefined });
        const { result, rerender } = renderHook(({ operationId }) => useTxOperationStatus({ operationId }), {
            initialProps: { operationId: 'saved' as string | undefined },
        });
        await waitFor(() => expect(result.current.status?.phase).toBe('error'));
        rerender({ operationId: undefined });
        await waitFor(() => expect(result.current.status).toBeNull());
    });
});
