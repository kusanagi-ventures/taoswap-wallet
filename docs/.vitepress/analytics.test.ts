// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const GOOGLE_SCRIPT_SELECTOR = 'script[src^="https://www.googletagmanager.com/gtag/js"]';
const X_SCRIPT_SELECTOR = 'script[src="https://static.ads-twitter.com/uwt.js"]';

async function loadAnalytics() {
    vi.resetModules();
    return import('./analytics');
}

beforeEach(() => {
    vi.stubEnv('VITE_DOCS_GOOGLE_ADS_ID', 'AW-123456789');
    vi.stubEnv('VITE_DOCS_X_PIXEL_ID', 'example');
    vi.stubEnv('VITE_DOCS_X_CONVERSION_EVENT_ID', 'tw-example-conversion');
    document.head.innerHTML = '';
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
    delete (window as Window & { dataLayer?: unknown[] }).dataLayer;
    delete (window as Window & { gtag?: unknown }).gtag;
    delete (window as Window & { twq?: unknown }).twq;
});

afterEach(() => vi.unstubAllEnvs());

describe('consent-gated tracking', () => {
    it('does not initialize tracking without deployer accounts even with saved consent', async () => {
        vi.stubEnv('VITE_DOCS_GOOGLE_ADS_ID', '');
        vi.stubEnv('VITE_DOCS_X_PIXEL_ID', '');
        vi.stubEnv('VITE_DOCS_X_CONVERSION_EVENT_ID', '');
        window.localStorage.setItem('taoapp-marketing-consent-v1', 'granted');
        const { trackingConfigured, startTracking, trackPageView, trackChromeInstallClick } = await loadAnalytics();
        expect(trackingConfigured).toBe(false);
        startTracking();
        trackPageView();
        trackChromeInstallClick();
        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)).toBeNull();
        expect(document.querySelector(X_SCRIPT_SELECTOR)).toBeNull();
        expect((window as Window & { dataLayer?: unknown[] }).dataLayer).toBeUndefined();
        expect((window as Window & { twq?: unknown }).twq).toBeUndefined();
    });

    it('can enable Google alone without X conversion events', async () => {
        vi.stubEnv('VITE_DOCS_X_PIXEL_ID', '');
        const { setTrackingConsent, trackChromeInstallClick } = await loadAnalytics();
        setTrackingConsent('granted');
        trackChromeInstallClick();
        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)?.getAttribute('src')).toContain('AW-123456789');
        expect(document.querySelector(X_SCRIPT_SELECTOR)).toBeNull();
        expect((window as Window & { twq?: unknown }).twq).toBeUndefined();
    });

    it('can enable X alone without Google or a conversion event', async () => {
        vi.stubEnv('VITE_DOCS_GOOGLE_ADS_ID', '');
        vi.stubEnv('VITE_DOCS_X_CONVERSION_EVENT_ID', '');
        const { setTrackingConsent, trackChromeInstallClick } = await loadAnalytics();
        setTrackingConsent('granted');
        trackChromeInstallClick();
        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)).toBeNull();
        expect(document.querySelector(X_SCRIPT_SELECTOR)).not.toBeNull();
        expect((window as Window & { twq?: { queue: unknown[] } }).twq?.queue).toEqual([['config', 'example']]);
        expect(setTrackingConsent('denied')).toBe('reload-required');
        expect((window as Window & { dataLayer?: unknown[] }).dataLayer).toBeUndefined();
    });

    it('does not load either provider before consent', async () => {
        const { startTracking, trackPageView } = await loadAnalytics();

        startTracking();
        trackPageView();

        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)).toBeNull();
        expect(document.querySelector(X_SCRIPT_SELECTOR)).toBeNull();
    });

    it('loads both providers only after consent is granted', async () => {
        const { getTrackingConsent, setTrackingConsent } = await loadAnalytics();

        expect(setTrackingConsent('granted')).toBe('saved');

        expect(getTrackingConsent()).toBe('granted');
        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)).not.toBeNull();
        expect(document.querySelector(X_SCRIPT_SELECTOR)).not.toBeNull();
        const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer;
        expect(dataLayer?.[0]).not.toBeInstanceOf(Array);
        expect(dataLayer?.slice(0, 2).map((entry) => Array.from(entry as ArrayLike<unknown>))).toEqual([
            [
                'consent',
                'default',
                {
                    ad_personalization: 'denied',
                    ad_storage: 'denied',
                    ad_user_data: 'denied',
                    analytics_storage: 'denied',
                },
            ],
            [
                'consent',
                'update',
                {
                    ad_personalization: 'granted',
                    ad_storage: 'granted',
                    ad_user_data: 'granted',
                    analytics_storage: 'granted',
                },
            ],
        ]);
    });

    it('does not double-count the initial page and tracks each new route once', async () => {
        const { setTrackingConsent, trackPageView } = await loadAnalytics();
        setTrackingConsent('granted');

        const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer;
        const twq = (window as Window & { twq?: { queue: unknown[] } }).twq;
        expect(dataLayer).toBeDefined();
        expect(twq).toBeDefined();
        if (!dataLayer || !twq) throw new Error('Tracking queues were not initialized');
        const initialGoogleCalls = dataLayer.length;
        const initialXCalls = twq.queue.length;

        trackPageView();
        expect(dataLayer).toHaveLength(initialGoogleCalls);
        expect(twq.queue).toHaveLength(initialXCalls);

        window.history.pushState({}, '', '/accounts/ledger');
        trackPageView();
        trackPageView();

        expect(dataLayer).toHaveLength(initialGoogleCalls + 1);
        expect(Array.from(dataLayer.at(-1) as ArrayLike<unknown>)).toMatchObject([
            'event',
            'page_view',
            { page_location: 'http://localhost:3000/accounts/ledger', send_to: 'AW-123456789' },
        ]);
        expect(twq.queue).toEqual([
            ['config', 'example'],
            ['config', 'example'],
        ]);
    });

    it('never tracks the app link page, whose address carries a pairing key', async () => {
        window.localStorage.setItem('taoapp-marketing-consent-v1', 'granted');
        window.history.replaceState({}, '', '/wc?uri=wc%3Aabc%402%3FsymKey%3Dsecret');
        const { startTracking, trackPageView } = await loadAnalytics();

        startTracking();
        trackPageView();

        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)).toBeNull();
        expect(document.querySelector(X_SCRIPT_SELECTOR)).toBeNull();
        expect((window as Window & { dataLayer?: unknown[] }).dataLayer).toBeUndefined();

        window.history.pushState({}, '', '/accounts/ledger');
        trackPageView();

        const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer;
        expect(document.querySelector(GOOGLE_SCRIPT_SELECTOR)).not.toBeNull();
        expect(JSON.stringify(dataLayer)).not.toContain('symKey');
    });

    it('tracks the Chrome install conversion only after consent is granted', async () => {
        const { setTrackingConsent, trackChromeInstallClick } = await loadAnalytics();

        trackChromeInstallClick();
        expect((window as Window & { twq?: unknown }).twq).toBeUndefined();

        setTrackingConsent('granted');
        const twq = (window as Window & { twq?: { queue: unknown[] } }).twq;
        expect(twq).toBeDefined();
        if (!twq) throw new Error('X tracking queue was not initialized');

        trackChromeInstallClick();

        expect(twq.queue.at(-1)).toEqual(['event', 'tw-example-conversion', {}]);
    });

    it('forwards the Chrome install conversion after the X executor loads', async () => {
        const { setTrackingConsent, trackChromeInstallClick } = await loadAnalytics();
        setTrackingConsent('granted');
        const twq = (
            window as Window & {
                twq?: { exe?: (this: unknown, ...args: unknown[]) => void; queue: unknown[] };
            }
        ).twq;
        expect(twq).toBeDefined();
        if (!twq) throw new Error('X tracking queue was not initialized');
        const queuedCalls = twq.queue.length;
        let executorThis: unknown;
        const executor = vi.fn(function (this: unknown, ..._args: unknown[]) {
            executorThis = this;
        });
        twq.exe = executor;

        trackChromeInstallClick();

        expect(executor).toHaveBeenCalledExactlyOnceWith('event', 'tw-example-conversion', {});
        expect(executorThis).toBe(twq);
        expect(twq.queue).toHaveLength(queuedCalls);
    });

    it('revokes Google consent and requests a clean reload after consent is withdrawn', async () => {
        const { setTrackingConsent, trackPageView } = await loadAnalytics();
        setTrackingConsent('granted');
        const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer;
        expect(dataLayer).toBeDefined();
        if (!dataLayer) throw new Error('Google tracking queue was not initialized');
        const initialGoogleCalls = dataLayer.length;

        expect(setTrackingConsent('denied')).toBe('reload-required');
        window.history.pushState({}, '', '/privacy');
        trackPageView();

        expect(dataLayer).toHaveLength(initialGoogleCalls + 1);
        expect(Array.from(dataLayer.at(-1) as ArrayLike<unknown>)).toEqual([
            'consent',
            'update',
            {
                ad_personalization: 'denied',
                ad_storage: 'denied',
                ad_user_data: 'denied',
                analytics_storage: 'denied',
            },
        ]);
        expect(document.querySelectorAll(GOOGLE_SCRIPT_SELECTOR)).toHaveLength(1);
        expect(document.querySelectorAll(X_SCRIPT_SELECTOR)).toHaveLength(1);
    });
});
