/**
 * Reactive state push via Chrome runtime.onConnect long-lived ports.
 * Background service worker broadcasts PopupState to all connected UI windows.
 */
import { webext } from '../platform/browser';
import type { PopupState } from '../shared/types';
import { STATE_PORT_NAME } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';

type StateProvider = () => PopupState;

interface RuntimePort {
    name: string;
    postMessage(message: unknown): void;
    onDisconnect: { addListener(cb: () => void): void };
    disconnect(): void;
}

export class StateBroadcaster {
    private ports = new Set<RuntimePort>();
    private listening = false;
    private onActive?: () => void;
    private onIdle?: () => void;

    /** Registers callbacks fired when the connected-port count crosses 0<->1. Call before listen(). */
    setCallbacks(callbacks: { onActive?: () => void; onIdle?: () => void }): void {
        this.onActive = callbacks.onActive;
        this.onIdle = callbacks.onIdle;
    }

    listen(): void {
        if (this.listening) return;
        this.listening = true;
        webext.runtime.onConnect.addListener((port: RuntimePort) => {
            if (port.name !== STATE_PORT_NAME) return;
            this.ports.add(port);
            if (this.ports.size === 1) this.onActive?.();
            port.onDisconnect.addListener(() => {
                this.ports.delete(port);
                if (this.ports.size === 0) this.onIdle?.();
            });
        });
    }

    broadcast(stateProvider: StateProvider): void {
        if (this.ports.size === 0) return;
        const state = stateProvider();
        for (const port of this.ports) {
            try {
                port.postMessage({ type: 'state_update', state });
            } catch (err) {
                debug('[state-broadcaster]', 'port.postMessage failed', errDetail(err));
                this.ports.delete(port);
            }
        }
    }

    get connectedCount(): number {
        return this.ports.size;
    }
}
