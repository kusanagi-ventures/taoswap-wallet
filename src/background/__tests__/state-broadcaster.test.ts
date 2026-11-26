/**
 * Unit tests for StateBroadcaster (src/background/__tests__/state-broadcaster.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
}));

const onConnectListeners: Array<(port: unknown) => void> = [];

vi.mock('../../platform/browser', () => ({
    webext: {
        runtime: {
            onConnect: {
                addListener: vi.fn((cb: (port: unknown) => void) => onConnectListeners.push(cb)),
            },
        },
    },
}));

import { StateBroadcaster } from '../state-broadcaster';
import { STATE_PORT_NAME } from '../../shared/constants';
import type { PopupState } from '../../shared/types';

function makePort(name: string) {
    const disconnectCbs: Array<() => void> = [];
    return {
        name,
        postMessage: vi.fn(),
        onDisconnect: {
            addListener: vi.fn((cb: () => void) => disconnectCbs.push(cb)),
            _cbs: disconnectCbs,
        },
        disconnect: vi.fn(),
    };
}

function simulateConnect(port: unknown): void {
    for (const cb of onConnectListeners) cb(port);
}

const STUB_STATE = { isLocked: false } as unknown as PopupState;

describe('StateBroadcaster', () => {
    let broadcaster: StateBroadcaster;

    beforeEach(() => {
        vi.clearAllMocks();
        onConnectListeners.length = 0;
        broadcaster = new StateBroadcaster();
        broadcaster.listen();
    });

    it('registers exactly one onConnect listener even if listen() is called again', () => {
        broadcaster.listen();
        expect(onConnectListeners).toHaveLength(1);
    });

    it('ignores ports with wrong name', () => {
        const port = makePort('wrong-name');
        simulateConnect(port);
        expect(broadcaster.connectedCount).toBe(0);
    });

    it('adds port on connect with matching name', () => {
        const port = makePort(STATE_PORT_NAME);
        simulateConnect(port);
        expect(broadcaster.connectedCount).toBe(1);
    });

    it('removes port on disconnect', () => {
        const port = makePort(STATE_PORT_NAME);
        simulateConnect(port);
        expect(broadcaster.connectedCount).toBe(1);
        port.onDisconnect._cbs[0]();
        expect(broadcaster.connectedCount).toBe(0);
    });

    it('broadcasts state to all connected ports', () => {
        const port1 = makePort(STATE_PORT_NAME);
        const port2 = makePort(STATE_PORT_NAME);
        simulateConnect(port1);
        simulateConnect(port2);

        broadcaster.broadcast(() => STUB_STATE);

        expect(port1.postMessage).toHaveBeenCalledWith({ type: 'state_update', state: STUB_STATE });
        expect(port2.postMessage).toHaveBeenCalledWith({ type: 'state_update', state: STUB_STATE });
    });

    it('removes port when postMessage throws', () => {
        const port = makePort(STATE_PORT_NAME);
        port.postMessage.mockImplementation(() => {
            throw new Error('port dead');
        });
        simulateConnect(port);
        expect(broadcaster.connectedCount).toBe(1);

        broadcaster.broadcast(() => STUB_STATE);
        expect(broadcaster.connectedCount).toBe(0);
    });

    it('is no-op when no ports are connected', () => {
        const provider = vi.fn(() => STUB_STATE);
        broadcaster.broadcast(provider);
        expect(provider).not.toHaveBeenCalled();
    });

    describe('setCallbacks', () => {
        it('fires onActive only when the first port connects (0->1), not on 1->2', () => {
            const onActive = vi.fn();
            broadcaster.setCallbacks({ onActive });

            simulateConnect(makePort(STATE_PORT_NAME));
            expect(onActive).toHaveBeenCalledTimes(1);

            simulateConnect(makePort(STATE_PORT_NAME));
            expect(onActive).toHaveBeenCalledTimes(1);
        });

        it('fires onIdle only when the last port disconnects (1->0), not on 2->1', () => {
            const onIdle = vi.fn();
            broadcaster.setCallbacks({ onIdle });
            const p1 = makePort(STATE_PORT_NAME);
            const p2 = makePort(STATE_PORT_NAME);
            simulateConnect(p1);
            simulateConnect(p2);

            p1.onDisconnect._cbs[0]();
            expect(onIdle).not.toHaveBeenCalled();

            p2.onDisconnect._cbs[0]();
            expect(onIdle).toHaveBeenCalledTimes(1);
        });

        it('does not fire onActive for a port with the wrong name', () => {
            const onActive = vi.fn();
            broadcaster.setCallbacks({ onActive });
            simulateConnect(makePort('wrong-name'));
            expect(onActive).not.toHaveBeenCalled();
        });
    });
});
