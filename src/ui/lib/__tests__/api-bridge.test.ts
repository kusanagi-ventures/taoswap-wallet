/**
 * Unit tests for api-bridge (src/ui/lib/__tests__/api-bridge.test.ts).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupI18nForTests } from '../../../i18n/test-setup';
import { sendMessage } from '../api';
import { push } from '../navigate';
import { walletState } from '../store';
import { LEDGER_ERROR } from '../../../shared/ledger-errors';
import { RPC_TIMEOUT_MS } from '../../../shared/constants';
import { CONTRADICTORY_NODE_ERROR } from '../../../shared/tx-messages';

const sendMessageMock = vi.fn();

vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: {
            sendMessage: (message: unknown, callback: (response: unknown) => void) => {
                const result = sendMessageMock(message);
                Promise.resolve(result).then((r) => callback(r));
            },
            lastError: null,
        },
    },
}));

describe('ui/lib/api sendMessage', () => {
    beforeAll(setupI18nForTests);
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns response.data on success', async () => {
        sendMessageMock.mockResolvedValueOnce({ ok: true, data: { hasVault: true } });

        const data = await sendMessage('get_state');

        expect(data).toEqual({ hasVault: true });
        expect(sendMessageMock).toHaveBeenCalledWith(
            expect.objectContaining({
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'get_state',
                genesisHash: walletState.value.network.genesisHash,
            }),
        );
    });

    it('names the opening of the screen that sends', async () => {
        sendMessageMock.mockResolvedValue({ ok: true });
        await sendMessage('start_send_tao');
        await sendMessage('start_send_tao');
        push('send');
        await sendMessage('start_send_tao');
        const [first, again, opened] = sendMessageMock.mock.calls.map(([{ visit }]) => visit);
        expect(first).toMatch(/^visit_/);
        expect(again).toBe(first);
        expect(opened).not.toBe(first);
    });

    it('throws error with lockedUntil when provided', async () => {
        sendMessageMock.mockResolvedValueOnce({
            ok: false,
            error: 'Too many failed unlock attempts.',
            lockedUntil: 123456,
        });

        await expect(sendMessage('unlock', { password: 'x' })).rejects.toMatchObject({
            message: 'Too many failed unlock attempts.',
            lockedUntil: 123456,
        });
    });

    it('throws error with ledger metadata fields', async () => {
        sendMessageMock.mockResolvedValueOnce({
            ok: false,
            error: 'Ledger is busy',
            errorCode: LEDGER_ERROR.DEVICE_BUSY,
            retryable: true,
            ledgerOpId: 'op-123',
        });

        await expect(sendMessage('approve_request', { requestId: 'req1' })).rejects.toMatchObject({
            message: 'Ledger is busy',
            code: LEDGER_ERROR.DEVICE_BUSY,
            errorCode: LEDGER_ERROR.DEVICE_BUSY,
            retryable: true,
            opId: 'op-123',
            ledgerOpId: 'op-123',
        });
    });

    it('says a reason of the catalogs in the language of the wallet, and still names it', async () => {
        sendMessageMock.mockResolvedValueOnce({ ok: false, error: CONTRADICTORY_NODE_ERROR });

        await expect(sendMessage('generate_vault_metadata')).rejects.toMatchObject({
            message: 'This node’s answers contradict each other. Choose another one in Settings.',
            i18nKey: CONTRADICTORY_NODE_ERROR,
        });
    });

    it('throws plain error message when no extra fields exist', async () => {
        sendMessageMock.mockResolvedValueOnce({
            ok: false,
            error: 'Something went wrong',
        });

        await expect(sendMessage('lock')).rejects.toMatchObject({
            message: 'Something went wrong',
            lockedUntil: undefined,
            errorCode: undefined,
            retryable: undefined,
        });
    });
});

describe('sendMessage timeout behavior', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('rejects with timeout when runtime never responds', async () => {
        sendMessageMock.mockImplementation(() => new Promise(() => {}));

        const p = sendMessage('get_state');
        const assertion = expect(p).rejects.toThrow('Extension is not responding');
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS * 3);
        await assertion;
    });
});
