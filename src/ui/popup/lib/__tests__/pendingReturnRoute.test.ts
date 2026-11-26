// @vitest-environment jsdom
/**
 * Unit tests for one-shot auth-tab return routing in the side panel.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_KEYS, PENDING_RETURN_ROUTE_TTL_MS } from '../../../../shared/constants';
import type { PendingReturnRoute } from '../../../../shared/messages';

const sessionStore: Record<string, unknown> = {};
const changeListeners: Array<(changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void> = [];

vi.mock('../../../../platform/browser', () => ({
    webext: {
        storage: {
            session: {
                get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
                set: vi.fn(async (items: Record<string, unknown>) => Object.assign(sessionStore, items)),
                remove: vi.fn(async (key: string) => {
                    delete sessionStore[key];
                }),
            },
        },
    },
}));

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (error: unknown) => error,
}));

import { consumePendingReturnRoute, subscribeToPendingReturnRoute } from '../pendingReturnRoute';

const NOW_MS = 10_000;

function setPendingRoute(route: PendingReturnRoute): void {
    sessionStore[SESSION_KEYS.pendingReturnRoute] = route;
}

function emitPendingRouteChange(): void {
    for (const listener of changeListeners) {
        listener(
            { [SESSION_KEYS.pendingReturnRoute]: { newValue: sessionStore[SESSION_KEYS.pendingReturnRoute] } },
            'session',
        );
    }
}

describe('pending return route', () => {
    beforeEach(() => {
        for (const key of Object.keys(sessionStore)) delete sessionStore[key];
        changeListeners.length = 0;
        document.documentElement.dataset.uiMode = 'sidepanel';
        globalThis.chrome = {
            windows: { getCurrent: vi.fn(async () => ({ id: 7 })) },
            storage: {
                onChanged: {
                    addListener: vi.fn((cb) => changeListeners.push(cb)),
                    removeListener: vi.fn((cb) => {
                        const index = changeListeners.indexOf(cb);
                        if (index >= 0) changeListeners.splice(index, 1);
                    }),
                },
            },
        } as unknown as typeof chrome;
    });

    it('consumes a matching pending route once', async () => {
        setPendingRoute({ screen: 'account-ledger', windowId: 7, createdAtMs: NOW_MS });

        await expect(consumePendingReturnRoute(NOW_MS)).resolves.toBe('account-ledger');
        expect(sessionStore[SESSION_KEYS.pendingReturnRoute]).toBeUndefined();
        await expect(consumePendingReturnRoute(NOW_MS)).resolves.toBeNull();
    });

    it('ignores pending routes outside the side panel surface', async () => {
        document.documentElement.dataset.uiMode = 'popup';
        setPendingRoute({ screen: 'account-vault', windowId: 7, createdAtMs: Date.now() });

        await expect(consumePendingReturnRoute(NOW_MS)).resolves.toBeNull();
        expect(sessionStore[SESSION_KEYS.pendingReturnRoute]).toBeTruthy();
    });

    it('leaves another window route pending', async () => {
        setPendingRoute({ screen: 'account-vault', windowId: 8, createdAtMs: NOW_MS });

        await expect(consumePendingReturnRoute(NOW_MS)).resolves.toBeNull();
        expect(sessionStore[SESSION_KEYS.pendingReturnRoute]).toBeTruthy();
    });

    it('removes stale pending routes without navigating', async () => {
        setPendingRoute({
            screen: 'account-ledger',
            windowId: 7,
            createdAtMs: NOW_MS - PENDING_RETURN_ROUTE_TTL_MS - 1,
        });

        await expect(consumePendingReturnRoute(NOW_MS)).resolves.toBeNull();
        expect(sessionStore[SESSION_KEYS.pendingReturnRoute]).toBeUndefined();
    });

    it('consumes pending route changes for an already open side panel', async () => {
        const onRoute = vi.fn();
        subscribeToPendingReturnRoute(onRoute);

        setPendingRoute({ screen: 'account-vault', windowId: 7, createdAtMs: Date.now() });
        emitPendingRouteChange();
        await vi.waitFor(() => expect(onRoute).toHaveBeenCalledWith('account-vault'));

        expect(sessionStore[SESSION_KEYS.pendingReturnRoute]).toBeUndefined();
    });
});
