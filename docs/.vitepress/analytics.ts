import { errDetail, error as logError } from '../../src/shared/logger';
import { APP_LINK_PATH } from './app-link';
import { normalizePagePath } from './seo';

const CONSENT_STORAGE_KEY = 'taoapp-marketing-consent-v1';
const SCRIPT_ID_PREFIX = 'taoapp-tracking-';
const GOOGLE_ADS_ID = import.meta.env.VITE_DOCS_GOOGLE_ADS_ID?.trim() || '';
const X_PIXEL_ID = import.meta.env.VITE_DOCS_X_PIXEL_ID?.trim() || '';
const X_CONVERSION_EVENT_ID = import.meta.env.VITE_DOCS_X_CONVERSION_EVENT_ID?.trim() || '';
const X_TRACKING_ENABLED = Boolean(X_PIXEL_ID);
const LOG_TAG = '[website-tracking]';

export type TrackingConsent = 'granted' | 'denied' | null;
export type TrackingConsentResult = 'saved' | 'reload-required' | 'failed';

type TrackingCommand = [command: string, ...parameters: unknown[]];
type TrackingQueue = ((...args: TrackingCommand) => void) & {
    exe?: (this: TrackingQueue, ...args: TrackingCommand) => void;
    queue?: TrackingCommand[];
    version?: string;
};

type TrackingWindow = Window & {
    dataLayer?: unknown[];
    gtag?: (...args: TrackingCommand) => void;
    twq?: TrackingQueue;
};

type TrackingProvider = {
    enabled: boolean;
    key: string;
    start: (pageUrl: string) => void;
    trackPageView: (pageUrl: string) => void;
};

function loadScript(key: string, src: string): void {
    const id = `${SCRIPT_ID_PREFIX}${key}`;
    if (document.getElementById(id)) return;

    const script = document.createElement('script');
    script.id = id;
    script.async = true;
    script.src = src;
    document.head.append(script);
}

function getTrackingWindow(): TrackingWindow {
    return window as TrackingWindow;
}

function getGtag(): NonNullable<TrackingWindow['gtag']> {
    const trackingWindow = getTrackingWindow();
    trackingWindow.dataLayer ??= [];
    trackingWindow.gtag ??= function gtag() {
        trackingWindow.dataLayer?.push(arguments);
    };
    return trackingWindow.gtag;
}

function getTwq(): TrackingQueue {
    const trackingWindow = getTrackingWindow();
    if (!trackingWindow.twq) {
        const twq = ((...args: TrackingCommand) => {
            if (twq.exe) {
                twq.exe.apply(twq, args);
                return;
            }
            twq.queue?.push(args);
        }) as TrackingQueue;
        twq.version = '1.1';
        twq.queue = [];
        trackingWindow.twq = twq;
    }
    return trackingWindow.twq;
}

function updateGoogleConsent(command: 'default' | 'update', consent: Exclude<TrackingConsent, null>): void {
    getGtag()('consent', command, {
        ad_personalization: consent,
        ad_storage: consent,
        ad_user_data: consent,
        analytics_storage: consent,
    });
}

const trackingProviders: readonly TrackingProvider[] = [
    {
        enabled: Boolean(GOOGLE_ADS_ID),
        key: 'google-ads',
        start(pageUrl) {
            const gtag = getGtag();
            updateGoogleConsent('default', 'denied');
            updateGoogleConsent('update', 'granted');
            gtag('js', new Date());
            gtag('config', GOOGLE_ADS_ID, { page_location: pageUrl, page_title: document.title });
            loadScript(this.key, `https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`);
        },
        trackPageView(pageUrl) {
            getGtag()('event', 'page_view', {
                page_location: pageUrl,
                page_title: document.title,
                send_to: GOOGLE_ADS_ID,
            });
        },
    },
    {
        enabled: X_TRACKING_ENABLED,
        key: 'x-pixel',
        start() {
            getTwq()('config', X_PIXEL_ID);
            loadScript(this.key, 'https://static.ads-twitter.com/uwt.js');
        },
        trackPageView() {
            getTwq()('config', X_PIXEL_ID);
        },
    },
];

/** No account is linked in a source checkout, even if this browser previously granted consent. */
export const trackingConfigured = trackingProviders.some((provider) => provider.enabled);

let trackingActive = false;
let lastTrackedPageUrl: string | null = null;

/** The app link page carries a WalletConnect pairing key in its address, which must not reach a tracker. */
function isUntrackedPage(): boolean {
    return normalizePagePath(window.location.pathname) === APP_LINK_PATH;
}

function getPageUrl(): string {
    const pageUrl = new URL(window.location.href);
    pageUrl.hash = '';
    return pageUrl.href;
}

export function getTrackingConsent(): TrackingConsent {
    if (typeof window === 'undefined') return null;

    try {
        const consent = window.localStorage.getItem(CONSENT_STORAGE_KEY);
        return consent === 'granted' || consent === 'denied' ? consent : null;
    } catch (error) {
        logError(LOG_TAG, 'Could not read the marketing consent choice', errDetail(error));
        return null;
    }
}

export function startTracking(): void {
    if (!trackingConfigured || typeof window === 'undefined' || getTrackingConsent() !== 'granted' || trackingActive)
        return;
    if (isUntrackedPage()) return;

    const pageUrl = getPageUrl();
    for (const provider of trackingProviders) {
        if (provider.enabled) provider.start(pageUrl);
    }
    trackingActive = true;
    lastTrackedPageUrl = pageUrl;
}

export function trackPageView(): void {
    if (!trackingConfigured || typeof window === 'undefined' || getTrackingConsent() !== 'granted') return;
    if (isUntrackedPage()) return;
    if (!trackingActive) {
        startTracking();
        return;
    }

    const pageUrl = getPageUrl();
    if (pageUrl === lastTrackedPageUrl) return;

    for (const provider of trackingProviders) {
        if (provider.enabled) provider.trackPageView(pageUrl);
    }
    lastTrackedPageUrl = pageUrl;
}

export function trackChromeInstallClick(): void {
    if (
        typeof window === 'undefined' ||
        !X_TRACKING_ENABLED ||
        !X_CONVERSION_EVENT_ID ||
        getTrackingConsent() !== 'granted'
    ) {
        return;
    }
    if (!trackingActive) startTracking();
    if (!trackingActive) return;

    getTwq()('event', X_CONVERSION_EVENT_ID, {});
}

export function setTrackingConsent(consent: Exclude<TrackingConsent, null>): TrackingConsentResult {
    try {
        window.localStorage.setItem(CONSENT_STORAGE_KEY, consent);
    } catch (error) {
        logError(LOG_TAG, 'Could not save the marketing consent choice', errDetail(error));
        return 'failed';
    }

    if (consent === 'granted') {
        startTracking();
        return 'saved';
    }

    const reloadRequired = trackingActive;
    if (reloadRequired && GOOGLE_ADS_ID) updateGoogleConsent('update', 'denied');
    trackingActive = false;
    lastTrackedPageUrl = null;
    return reloadRequired ? 'reload-required' : 'saved';
}
