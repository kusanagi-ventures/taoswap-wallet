/**
 * Unit tests for state subscription (src/ui/lib/__tests__/state-subscription.test.ts).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
}));

let connectImpl: () => unknown;

vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: {
            connect: vi.fn((..._args: unknown[]) => connectImpl()),
            lastError: undefined as { message: string } | undefined,
        },
    },
}));

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock('../api', () => ({ sendMessage }));

import { subscribeToStateUpdates } from '../state-subscription';
import { STATE_PORT_RECONNECT_MS } from '../../../shared/constants';
import { webext } from '../../../platform/browser';
import { debug } from '../../../shared/logger';
import type { PopupState } from '../../../shared/types';

function makePort() {
    const messageCbs: Array<(msg: unknown) => void> = [];
    const disconnectCbs: Array<() => void> = [];
    return {
        port: {
            name: 'tao-wallet-state',
            postMessage: vi.fn(),
            onMessage: { addListener: vi.fn((cb: (msg: unknown) => void) => messageCbs.push(cb)) },
            onDisconnect: { addListener: vi.fn((cb: () => void) => disconnectCbs.push(cb)) },
            disconnect: vi.fn(),
        },
        messageCbs,
        disconnectCbs,
    };
}

const STUB_STATE = { isLocked: false } as unknown as PopupState;

describe('subscribeToStateUpdates', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.mocked(webext.runtime.connect).mockClear();
        vi.mocked(debug).mockClear();
        sendMessage.mockReset().mockResolvedValue(STUB_STATE);
        (webext.runtime as { lastError?: unknown }).lastError = undefined;
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('calls onState when state_update message received', () => {
        const { port, messageCbs } = makePort();
        connectImpl = () => port;
        const handler = vi.fn();

        subscribeToStateUpdates(handler);
        messageCbs[0]({ type: 'state_update', state: STUB_STATE });

        expect(handler).toHaveBeenCalledWith(STUB_STATE);
    });

    it('ignores messages with other type values', () => {
        const { port, messageCbs } = makePort();
        connectImpl = () => port;
        const handler = vi.fn();

        subscribeToStateUpdates(handler);
        messageCbs[0]({ type: 'other', state: STUB_STATE });

        expect(handler).not.toHaveBeenCalled();
    });

    it('reconnects after port disconnect', () => {
        const { port: port1, disconnectCbs } = makePort();
        connectImpl = () => port1;
        const handler = vi.fn();

        subscribeToStateUpdates(handler);
        expect(webext.runtime.connect).toHaveBeenCalledTimes(1);

        const { port: port2, messageCbs: msgCbs2 } = makePort();
        connectImpl = () => port2;

        disconnectCbs[0]();
        vi.advanceTimersByTime(STATE_PORT_RECONNECT_MS);

        expect(webext.runtime.connect).toHaveBeenCalledTimes(2);
        msgCbs2[0]({ type: 'state_update', state: STUB_STATE });
        expect(handler).toHaveBeenCalledWith(STUB_STATE);
    });

    it('reads the wallet again once the line is back, for what fell meanwhile', async () => {
        const { port, disconnectCbs } = makePort();
        connectImpl = () => port;
        const handler = vi.fn();
        subscribeToStateUpdates(handler);
        await vi.advanceTimersByTimeAsync(STATE_PORT_RECONNECT_MS);
        expect(sendMessage).not.toHaveBeenCalled();

        const locked = { isLocked: true } as unknown as PopupState;
        sendMessage.mockResolvedValue(locked);
        disconnectCbs[0]();
        await vi.advanceTimersByTimeAsync(STATE_PORT_RECONNECT_MS);
        expect(sendMessage.mock.calls).toEqual([['get_state']]);
        expect(handler.mock.calls).toEqual([[locked]]);
    });

    it('hands nothing over once unsubscribed, however late the answer', async () => {
        const { port, disconnectCbs } = makePort();
        connectImpl = () => port;
        const handler = vi.fn();
        const stop = subscribeToStateUpdates(handler);
        let answer!: (state: PopupState) => void;
        sendMessage.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        disconnectCbs[0]();
        await vi.advanceTimersByTimeAsync(STATE_PORT_RECONNECT_MS);
        stop();
        answer(STUB_STATE);
        await vi.advanceTimersByTimeAsync(0);
        expect(handler).not.toHaveBeenCalled();
    });

    it('cleanup function disconnects port and stops reconnection', () => {
        const { port } = makePort();
        connectImpl = () => port;
        const handler = vi.fn();

        const cleanup = subscribeToStateUpdates(handler);
        expect(webext.runtime.connect).toHaveBeenCalledTimes(1);

        cleanup();
        expect(port.disconnect).toHaveBeenCalled();

        vi.advanceTimersByTime(STATE_PORT_RECONNECT_MS + 1000);
        expect(webext.runtime.connect).toHaveBeenCalledTimes(1);
    });

    it('consumes and logs runtime.lastError on disconnect, then reconnects', () => {
        const { port: port1, disconnectCbs } = makePort();
        connectImpl = () => port1;

        subscribeToStateUpdates(vi.fn());
        expect(webext.runtime.connect).toHaveBeenCalledTimes(1);

        (webext.runtime as { lastError?: unknown }).lastError = {
            message: 'Could not establish connection. Receiving end does not exist.',
        };
        const { port: port2 } = makePort();
        connectImpl = () => port2;

        disconnectCbs[0]();
        expect(debug).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(STATE_PORT_RECONNECT_MS);
        expect(webext.runtime.connect).toHaveBeenCalledTimes(2);
    });

    it('does not log on clean disconnect without lastError', () => {
        const { port, disconnectCbs } = makePort();
        connectImpl = () => port;

        subscribeToStateUpdates(vi.fn());
        disconnectCbs[0]();

        expect(debug).not.toHaveBeenCalled();
    });

    it('schedules reconnect when connect throws', () => {
        connectImpl = () => {
            throw new Error('connect failed');
        };
        const handler = vi.fn();

        subscribeToStateUpdates(handler);
        expect(webext.runtime.connect).toHaveBeenCalledTimes(1);

        const { port } = makePort();
        connectImpl = () => port;

        vi.advanceTimersByTime(STATE_PORT_RECONNECT_MS);
        expect(webext.runtime.connect).toHaveBeenCalledTimes(2);
    });
});
