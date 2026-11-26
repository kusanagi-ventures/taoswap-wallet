import type { HeadConfig } from 'vitepress';
import { APP_LINK_PATH } from './app-link';

export const SITE_NAME = 'TAOApp Wallet';
/** Set the origin you own when publishing; clones must not advertise the upstream domain. */
export function resolveSiteOrigin(value?: string): string {
    const origin = value?.trim() || 'https://wallet.example.invalid';
    const url = new URL(origin);
    if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
    ) {
        throw new Error('DOCS_SITE_ORIGIN must be an HTTP(S) origin without credentials, path, query, or fragment.');
    }
    return url.origin;
}

export const SITE_ORIGIN = resolveSiteOrigin(typeof process === 'undefined' ? undefined : process.env.DOCS_SITE_ORIGIN);
export const SITE_DESCRIPTION =
    'Manage TAO, stake across Bittensor subnets, connect Ledger or Polkadot Vault, and review dApp requests with TAOApp Wallet.';
export const SOCIAL_IMAGE = `${SITE_ORIGIN}/taoapp-wallet-social-preview.jpg`;

const NOT_FOUND_PATH = '/404';
/** Pages that are not content: kept out of search results and the sitemap. */
const UNLISTED_PATHS: ReadonlySet<string> = new Set([NOT_FOUND_PATH, APP_LINK_PATH]);
const TITLE_SEPARATOR = ` | ${SITE_NAME}`;
const SOCIAL_IMAGE_ALT = 'TAOApp Wallet, the Bittensor wallet in your browser';

export interface SeoHeadContext {
    readonly description: string;
    readonly page: string;
    readonly pages: readonly string[];
    readonly title: string;
}

export interface SeoSitemapItem {
    readonly url: string;
}

interface BreadcrumbListItem {
    readonly '@type': 'ListItem';
    readonly item: string;
    readonly name: string;
    readonly position: number;
}

function createAbsoluteUrl(path: string): string {
    return new URL(path, `${SITE_ORIGIN}/`).href;
}

function createStructuredData(value: Readonly<Record<string, unknown>>): HeadConfig {
    const serialized = JSON.stringify(value).replaceAll('<', '\\u003c');
    return ['script', { type: 'application/ld+json' }, serialized];
}

function stripSiteName(title: string): string {
    return title.endsWith(TITLE_SEPARATOR) ? title.slice(0, -TITLE_SEPARATOR.length) : title;
}

function formatPathSegment(segment: string): string {
    return segment
        .split('-')
        .filter(Boolean)
        .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
        .join(' ');
}

function createBreadcrumbItems(context: SeoHeadContext): readonly BreadcrumbListItem[] {
    const canonicalPath = normalizePagePath(context.page);
    const segments = canonicalPath.split('/').filter(Boolean);
    const availablePages = new Set(context.pages.map((page) => page.replace(/^\/+/, '')));
    const items: BreadcrumbListItem[] = [
        {
            '@type': 'ListItem',
            item: createAbsoluteUrl('/'),
            name: 'Home',
            position: 1,
        },
    ];

    for (let index = 1; index < segments.length; index += 1) {
        const parentSegments = segments.slice(0, index);
        const parentSource = `${parentSegments.join('/')}/index.md`;
        if (!availablePages.has(parentSource)) continue;
        const parentPath = `/${parentSegments.join('/')}`;
        items.push({
            '@type': 'ListItem',
            item: createAbsoluteUrl(parentPath),
            name: formatPathSegment(parentSegments.at(-1) ?? ''),
            position: items.length + 1,
        });
    }

    items.push({
        '@type': 'ListItem',
        item: createAbsoluteUrl(canonicalPath),
        name: stripSiteName(context.title),
        position: items.length + 1,
    });
    return items;
}

export function normalizePagePath(value: string): string {
    const pathname = value.trim().split(/[?#]/, 1)[0].replaceAll('\\', '/');
    const withoutSlashes = pathname.replace(/^\/+|\/+$/g, '');
    const withoutExtension = withoutSlashes.replace(/\.(?:md|html)$/i, '');
    const withoutIndex = withoutExtension.replace(/(?:^|\/)index$/i, '');
    const normalized = withoutIndex.replace(/^\/+|\/+$/g, '');
    return normalized ? `/${normalized}` : '/';
}

export function transformSitemapItems<T extends SeoSitemapItem>(items: readonly T[]): T[] {
    const seen = new Set<string>();
    const transformed: T[] = [];

    for (const item of items) {
        const url = normalizePagePath(item.url);
        if (UNLISTED_PATHS.has(url) || seen.has(url)) continue;
        seen.add(url);
        transformed.push({ ...item, url });
    }
    return transformed;
}

export function createRobotsTxt(): string {
    return ['User-agent: *', 'Allow: /', '', `Sitemap: ${SITE_ORIGIN}/sitemap.xml`, ''].join('\n');
}

export function createSeoHead(context: SeoHeadContext): HeadConfig[] {
    const canonicalPath = normalizePagePath(context.page);
    if (UNLISTED_PATHS.has(canonicalPath)) {
        return [['meta', { content: 'noindex,nofollow', name: 'robots' }]];
    }

    const canonicalUrl = createAbsoluteUrl(canonicalPath);
    const isHomepage = canonicalPath === '/';
    const structuredData = isHomepage
        ? {
              '@context': 'https://schema.org',
              '@type': 'WebSite',
              description: context.description,
              inLanguage: 'en-US',
              name: SITE_NAME,
              url: canonicalUrl,
          }
        : {
              '@context': 'https://schema.org',
              '@type': 'BreadcrumbList',
              itemListElement: createBreadcrumbItems(context),
          };

    return [
        ['link', { href: canonicalUrl, rel: 'canonical' }],
        ['meta', { content: context.title, property: 'og:title' }],
        ['meta', { content: context.description, property: 'og:description' }],
        ['meta', { content: canonicalUrl, property: 'og:url' }],
        ['meta', { content: isHomepage ? 'website' : 'article', property: 'og:type' }],
        ['meta', { content: SITE_NAME, property: 'og:site_name' }],
        ['meta', { content: 'en_US', property: 'og:locale' }],
        ['meta', { content: SOCIAL_IMAGE, property: 'og:image' }],
        ['meta', { content: 'image/jpeg', property: 'og:image:type' }],
        ['meta', { content: '1200', property: 'og:image:width' }],
        ['meta', { content: '630', property: 'og:image:height' }],
        ['meta', { content: SOCIAL_IMAGE_ALT, property: 'og:image:alt' }],
        ['meta', { content: 'summary_large_image', name: 'twitter:card' }],
        ['meta', { content: context.title, name: 'twitter:title' }],
        ['meta', { content: context.description, name: 'twitter:description' }],
        ['meta', { content: SOCIAL_IMAGE, name: 'twitter:image' }],
        ['meta', { content: SOCIAL_IMAGE_ALT, name: 'twitter:image:alt' }],
        createStructuredData(structuredData),
    ];
}
