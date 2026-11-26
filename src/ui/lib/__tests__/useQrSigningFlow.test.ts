// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/preact';

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/logger', () => ({
    catchDebug: vi.fn((_ctx: string, _msg: string, cb?: (err: unknown) => void) => (err: unknown) => {
        cb?.(err);
    }),
    error: vi.fn(),
}));

import { useQrSigningFlow } from '../useQrSigningFlow';

afterEach(() => {
    sendMessageMock.mockReset();
    cleanup();
});

describe('useQrSigningFlow', () => {
    it('refetches QR payload when signingTarget changes (clears uosPayloadHex and get_qr_signing_payload runs again)', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ uosPayload: 'payload_main' })
            .mockResolvedValueOnce({ uosPayload: 'payload_relay' });

        const { result, rerender } = renderHook(
            (props: { target?: string }) =>
                useQrSigningFlow({
                    operationId: 'op-1',
                    phase: 'signing',
                    isQrSigner: true,
                    signingTarget: props.target,
                }),
            { initialProps: { target: 'main' as string } },
        );

        await waitFor(() => expect(result.current.uosPayloadHex).toBe('payload_main'));
        expect(sendMessageMock).toHaveBeenCalledTimes(1);
        expect(sendMessageMock).toHaveBeenLastCalledWith('get_qr_signing_payload', { requestId: 'op-1' });

        rerender({ target: 'relay' });

        await waitFor(() => expect(result.current.uosPayloadHex).toBe('payload_relay'));
        expect(sendMessageMock).toHaveBeenCalledTimes(2);
        expect(sendMessageMock).toHaveBeenLastCalledWith('get_qr_signing_payload', { requestId: 'op-1' });
    });

    it('does not refetch when signingTarget is stable for the same operation', async () => {
        sendMessageMock.mockResolvedValue({ uosPayload: 'once' });

        const { result, rerender } = renderHook(
            (props: { target?: string }) =>
                useQrSigningFlow({
                    operationId: 'op-1',
                    phase: 'signing',
                    isQrSigner: true,
                    signingTarget: props.target,
                }),
            { initialProps: { target: 'main' as string } },
        );

        await waitFor(() => expect(result.current.uosPayloadHex).toBe('once'));
        rerender({ target: 'main' });
        await waitFor(() => expect(result.current.uosPayloadHex).toBe('once'));
        expect(sendMessageMock).toHaveBeenCalledTimes(1);
    });

    it('payloadFetchError: set on fetch fail, cleared by retryFetchPayload, cleared on phase done, set on regeneratePayload fail', async () => {
        sendMessageMock
            .mockRejectedValueOnce(new Error('initial fail')) // case 1: initial fetch fails
            .mockResolvedValueOnce({ uosPayload: 'payload_ok' }) // case 2: retry succeeds
            .mockRejectedValueOnce(new Error('fail again')) // case 3: second retry fails
            .mockRejectedValueOnce(new Error('regen fail')); // case 5: regeneratePayload fails

        const { result, rerender } = renderHook(
            (props: { phase: string; isQrSigner: boolean }) =>
                useQrSigningFlow({
                    operationId: 'op-1',
                    phase: props.phase,
                    isQrSigner: props.isQrSigner,
                    signingTarget: undefined,
                }),
            { initialProps: { phase: 'signing', isQrSigner: true } },
        );

        // 1. fetch fails → payloadFetchError = i18n key, payload stays null
        await waitFor(() => expect(result.current.payloadFetchError).toBe('tx:error.qrPayloadFetchFailed'));
        expect(result.current.uosPayloadHex).toBeNull();

        // 2. retryFetchPayload clears error and triggers successful re-fetch
        act(() => {
            result.current.retryFetchPayload();
        });
        await waitFor(() => expect(result.current.payloadFetchError).toBeNull());
        await waitFor(() => expect(result.current.uosPayloadHex).toBe('payload_ok'));

        // 3. retryFetchPayload again — this time the fetch fails
        act(() => {
            result.current.retryFetchPayload();
        });
        await waitFor(() => expect(result.current.payloadFetchError).toBe('tx:error.qrPayloadFetchFailed'));

        // 4. phase → 'done' clears error
        rerender({ phase: 'done', isQrSigner: true });
        await waitFor(() => expect(result.current.payloadFetchError).toBeNull());

        // 5. regeneratePayload failure sets payloadFetchError
        await act(async () => {
            await result.current.regeneratePayload(false);
        });
        expect(result.current.payloadFetchError).toBe('tx:error.qrPayloadFetchFailed');
    });
});
