/**
 * UI-side subscription to background state pushes via Chrome runtime.connect ports.
 * Automatically reconnects after service worker restarts (MV3).
 */
import { webext } from '../../platform/browser';
import type { PopupState } from '../../shared/types';
import { STATE_PORT_NAME, STATE_PORT_RECONNECT_MS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';

type StateHandler = (state: PopupState) => void;

interface RuntimePort {
    name: string;
    postMessage(message: unknown): void;
    onMessage: { addListener(cb: (msg: unknown) => void): void };
    onDisconnect: { addListener(cb: () => void): void };
    disconnect(): void;
}

export function subscribeToStateUpdates(onState: StateHandler): () => void {
    let active = true;
    let port: RuntimePort | null = null;

    function connect(): void {
        if (!active) return;
        let p: RuntimePort;
        try {
            p = webext.runtime.connect({ name: STATE_PORT_NAME });
        } catch (err) {
            debug('[state-subscription]', 'connect failed', errDetail(err));
            scheduleReconnect();
            return;
        }
        port = p;
        p.onMessage.addListener((msg: unknown) => {
            const m = msg as { type?: string; state?: PopupState };
            if (m.type === 'state_update' && m.state) onState(m.state);
        });
        p.onDisconnect.addListener(() => {
            // Consume runtime.lastError so Chrome does not surface it as an
            // "Unchecked runtime.lastError" console warning; log it when verbose.
            const lastError = webext.runtime.lastError;
            if (lastError) debug('[state-subscription]', 'port disconnected', errDetail(lastError));
            port = null;
            scheduleReconnect();
        });
    }

    function scheduleReconnect(): void {
        if (active) setTimeout(connect, STATE_PORT_RECONNECT_MS);
    }

    connect();
    return () => {
        active = false;
        if (port) {
            try {
                port.disconnect();
            } catch (err) {
                debug('[state-subscription]', 'disconnect failed (port already dead)', errDetail(err));
            }
        }
    };
}
