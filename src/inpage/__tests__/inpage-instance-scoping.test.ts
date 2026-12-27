/**
 * Instance scoping of the inpage bridge (src/inpage/__tests__/inpage-instance-scoping.test.ts).
 *
 * Two installed copies of the wallet (store build + unpacked dev build) share
 * the page's postMessage channel. The inpage script must talk only to the
 * content script of the copy that injected it, and a second copy must not
 * silently disappear from `injectedWeb3`.
 */
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const EXT_A = 'a'.repeat(32);
const EXT_B = 'b'.repeat(32);

type InpageRequest = { id: string; extId?: string; method: string };

type InjectedProvider = {
    enable: (appName?: string) => Promise<unknown>;
};

function withCurrentScript(extId: string | null): void {
    const script = document.createElement('script');
    if (extId) script.dataset.taoWalletExtId = extId;
    Object.defineProperty(document, 'currentScript', {
        value: script,
        configurable: true,
    });
}

function clearCurrentScript(): void {
    Object.defineProperty(document, 'currentScript', {
        value: null,
        configurable: true,
    });
}

function injected(): Record<string, InjectedProvider> {
    return (window as Window & { injectedWeb3?: Record<string, InjectedProvider> }).injectedWeb3 ?? {};
}

async function loadInpage(extId: string | null): Promise<void> {
    vi.resetModules();
    withCurrentScript(extId);
    try {
        await import('../index');
    } finally {
        clearCurrentScript();
    }
}

function respond(id: string, extId: string | undefined, accounts: unknown[]): void {
    window.dispatchEvent(
        new MessageEvent('message', {
            source: window,
            origin: window.location.origin,
            data: {
                source: 'tao-wallet:content',
                target: 'tao-wallet:inpage',
                id,
                ...(extId ? { extId } : {}),
                success: true,
                result: { result: { status: 'approved', result: accounts } },
            },
        }),
    );
}

describe('inpage instance scoping', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        delete (window as Window & { injectedWeb3?: unknown }).injectedWeb3;
    });

    afterEach(() => {
        clearCurrentScript();
    });

    it('stamps outgoing requests with the injecting extension id', async () => {
        const seen: InpageRequest[] = [];
        vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
            const req = message as InpageRequest;
            seen.push(req);
            queueMicrotask(() => respond(req.id, EXT_A, []));
        });

        await loadInpage(EXT_A);
        await injected().Taoswap.enable('App');

        expect(seen).toHaveLength(1);
        expect(seen[0].extId).toBe(EXT_A);
    });

    it('ignores responses addressed to a different extension instance', async () => {
        vi.useFakeTimers();
        try {
            vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
                const req = message as InpageRequest;
                // Another copy's content script answers first with its own id,
                // then the right copy answers.
                queueMicrotask(() => {
                    respond(req.id, EXT_B, [{ address: 'wrong' }]);
                    respond(req.id, EXT_A, [{ address: 'right' }]);
                });
            });

            await loadInpage(EXT_A);
            const pending = injected().Taoswap.enable('App') as Promise<{
                accounts: { get: () => Promise<unknown[]> };
            }>;
            await vi.runAllTimersAsync();
            const ext = await pending;

            const accountsPending = ext.accounts.get();
            await vi.runAllTimersAsync();
            const accounts = (await accountsPending) as { address: string }[];
            expect(accounts).toEqual([{ address: 'right' }]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('a legacy response without extId is rejected when the instance is known', async () => {
        vi.useFakeTimers();
        try {
            vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
                const req = message as InpageRequest;
                queueMicrotask(() => respond(req.id, undefined, [{ address: 'legacy' }]));
            });

            await loadInpage(EXT_A);
            const pending = injected().Taoswap.enable('App');
            const guarded = expect(pending).rejects.toThrow('Taoswap Wallet request timeout.');
            await vi.runAllTimersAsync();
            await guarded;
        } finally {
            vi.useRealTimers();
        }
    });

    it('a second copy registers under an instance-scoped key instead of vanishing', async () => {
        vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);

        await loadInpage(EXT_A);
        await loadInpage(EXT_B);

        const keys = Object.keys(injected());
        expect(keys).toEqual(['Taoswap', 'Taoswap/bbbbbbbb']);
        expect(injected()['taoswap-wallet/bbbbbbbb']).toBe(injected()['Taoswap/bbbbbbbb']);
    });

    it('without a resolvable id the second copy stays silent (legacy behavior)', async () => {
        vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);

        await loadInpage(EXT_A);
        await loadInpage(null);

        expect(Object.keys(injected())).toEqual(['Taoswap']);
    });

    it('is listed under its name alone, and found by a site that asks for its former key', async () => {
        await loadInpage(EXT_A);

        expect(Object.keys(injected())).toEqual(['Taoswap']);
        expect(Object.entries({ ...injected() }).map(([key]) => key)).toEqual(['Taoswap']);
        expect(injected()['taoswap-wallet']).toBe(injected().Taoswap);
    });

    it('leaves its former key to a copy that holds it already', async () => {
        const older = { enable: vi.fn() };
        (window as Window & { injectedWeb3?: unknown }).injectedWeb3 = { 'taoswap-wallet': older };
        await loadInpage(EXT_A);

        expect(Object.keys(injected())).toEqual(['taoswap-wallet', 'Taoswap']);
        expect(injected()['taoswap-wallet']).toBe(older);
        expect(injected()['taoswap-wallet/aaaaaaaa']).toBe(injected().Taoswap);
    });
});
