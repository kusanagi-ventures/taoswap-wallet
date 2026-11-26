import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { FAILED_LOGO_URLS_KEY, FAILED_LOGO_URL_TTL_MS } from '../../shared/constants';
import { catchDebug, debug, errDetail } from '../../shared/logger';
import { getLocalStorageValue, setLocalStorageValue } from '../../platform/storage';

const LOG_TAG = '[subnet-image]';
const HTTP_PROTOCOL = 'http:';
const HTTPS_PROTOCOL = 'https:';
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const SUBNET_OWNER_ICON_SIZE = 24;

type FailedImageUrlMap = Record<string, number>;

let failedUrls: FailedImageUrlMap = {};
let cacheHydrated = false;
let cacheHydrationPromise: Promise<void> | null = null;
let persistenceQueue = Promise.resolve();

interface IdentityImageProps {
    url: string | null;
    alt: string;
    class?: string;
    width?: number;
    height?: number;
    fallback?: ComponentChildren;
}

interface SubnetIconProps {
    logoUrl: string;
    tokenSymbol: string;
    large?: boolean;
    xl?: boolean;
}

interface SubnetOwnerIconProps {
    imageUrl: string | null;
}

function sanitizeLogoUrl(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const candidate = URL_SCHEME_PATTERN.test(trimmed) ? trimmed : `${HTTPS_PROTOCOL}//${trimmed}`;

    let url: URL;
    try {
        url = new URL(candidate);
    } catch (err) {
        debug(LOG_TAG, 'URL parse failed', errDetail(err));
        return null;
    }

    if (url.protocol !== HTTPS_PROTOCOL && url.protocol !== HTTP_PROTOCOL) return null;
    // The path is not checked for a file extension: real subnet logos are served from paths that
    // carry none — GitHub avatars and image proxies among them — and the `<img>` element is the
    // honest validator anyway, reporting anything that is not an image through `onError`.

    url.protocol = HTTPS_PROTOCOL;
    return url.toString();
}

function isFreshFailureTimestamp(value: unknown, now: number): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value <= now && now - value < FAILED_LOGO_URL_TTL_MS;
}

function filterFreshFailures(
    source: unknown,
    now: number,
): {
    freshFailures: FailedImageUrlMap;
    changed: boolean;
} {
    if (source === null || source === undefined) {
        return { freshFailures: {}, changed: false };
    }
    if (typeof source !== 'object' || Array.isArray(source)) {
        return { freshFailures: {}, changed: true };
    }

    const freshFailures: FailedImageUrlMap = {};
    let changed = false;
    for (const [url, failedAt] of Object.entries(source)) {
        if (isFreshFailureTimestamp(failedAt, now)) {
            freshFailures[url] = failedAt;
        } else {
            changed = true;
        }
    }
    return { freshFailures, changed };
}

function persistFailures(): void {
    const snapshot = { ...failedUrls };
    persistenceQueue = persistenceQueue
        .then(() => setLocalStorageValue(FAILED_LOGO_URLS_KEY, snapshot))
        .catch(catchDebug(LOG_TAG, 'failed to persist negative cache'));
}

function hydrateFailureCache(): Promise<void> {
    if (!cacheHydrationPromise) {
        cacheHydrationPromise = (async () => {
            try {
                const stored = await getLocalStorageValue<unknown>(FAILED_LOGO_URLS_KEY);
                const now = Date.now();
                const storedResult = filterFreshFailures(stored, now);
                const memoryResult = filterFreshFailures(failedUrls, now);
                failedUrls = { ...storedResult.freshFailures, ...memoryResult.freshFailures };
                if (storedResult.changed || memoryResult.changed) persistFailures();
            } catch (err) {
                debug(LOG_TAG, 'failed to hydrate negative cache', errDetail(err));
            } finally {
                cacheHydrated = true;
            }
        })();
    }
    return cacheHydrationPromise;
}

function isFailedImageUrl(url: string): boolean {
    return isFreshFailureTimestamp(failedUrls[url], Date.now());
}

function markFailedImageUrl(url: string): void {
    const now = Date.now();
    const result = filterFreshFailures(failedUrls, now);
    failedUrls = result.freshFailures;
    if (isFreshFailureTimestamp(failedUrls[url], now)) {
        if (result.changed) persistFailures();
        return;
    }
    failedUrls = { ...failedUrls, [url]: now };
    persistFailures();
}

function useFailureCacheReady(): boolean {
    const [ready, setReady] = useState(cacheHydrated);
    useEffect(() => {
        if (ready) return;
        let cancelled = false;
        void hydrateFailureCache().then(() => {
            if (!cancelled) setReady(true);
        });
        return () => {
            cancelled = true;
        };
    }, [ready]);
    return ready;
}

function IdentityImage({ url, alt, class: className, width, height, fallback }: IdentityImageProps) {
    const cacheReady = useFailureCacheReady();
    const [, setFailureRevision] = useState(false);
    const normalizedUrl = url ? sanitizeLogoUrl(url) : null;

    if (!cacheReady || !normalizedUrl || isFailedImageUrl(normalizedUrl)) {
        return <>{fallback}</>;
    }

    return (
        <img
            src={normalizedUrl}
            alt={alt}
            class={className}
            width={width}
            height={height}
            onError={() => {
                markFailedImageUrl(normalizedUrl);
                setFailureRevision((value) => !value);
            }}
        />
    );
}

export function SubnetIcon({ logoUrl, tokenSymbol, large = false, xl = false }: SubnetIconProps) {
    const sizeClass = xl ? ' subnet-icon--xl' : large ? ' subnet-icon--lg' : '';
    const iconClass = `subnet-icon${sizeClass}`;

    return (
        <span class={iconClass} aria-hidden="true">
            <IdentityImage
                url={logoUrl}
                alt=""
                class="subnet-icon__bg"
                fallback={<span class="subnet-icon__symbol">{tokenSymbol}</span>}
            />
        </span>
    );
}

export function SubnetOwnerIcon({ imageUrl }: SubnetOwnerIconProps) {
    return (
        <IdentityImage
            url={imageUrl}
            alt=""
            class="subnet-detail-owner-avatar"
            width={SUBNET_OWNER_ICON_SIZE}
            height={SUBNET_OWNER_ICON_SIZE}
        />
    );
}
