import { describe, expect, it } from 'vitest';
import {
    resolveSiteOrigin,
    SITE_DESCRIPTION,
    SITE_NAME,
    SITE_ORIGIN,
    SOCIAL_IMAGE,
    createRobotsTxt,
    createSeoHead,
    normalizePagePath,
    transformSitemapItems,
} from './seo';

const PUBLIC_PAGES = [
    'index.md',
    'accounts/index.md',
    'accounts/ledger.md',
    'settings/index.md',
    'settings/security.md',
    'technical/dapp-integration.md',
    '404.md',
] as const;
const EXPECTED_SITE_NAME = 'TAOApp Wallet';
const EXPECTED_SITE_ORIGIN = 'https://wallet.example.invalid';
const EXPECTED_SITE_DESCRIPTION =
    'Manage TAO, stake across Bittensor subnets, connect Ledger or Polkadot Vault, and review dApp requests with TAOApp Wallet.';
const EXPECTED_SOCIAL_IMAGE = 'https://wallet.example.invalid/taoapp-wallet-social-preview.jpg';

function findHeadEntry(
    head: ReturnType<typeof createSeoHead>,
    selector: Readonly<Record<string, string>>,
): (typeof head)[number] | undefined {
    return head.find((entry) => Object.entries(selector).every(([key, value]) => entry[1][key] === value));
}

describe('SEO URL policy', () => {
    it('accepts an owned deployment origin and strips its trailing slash', () => {
        expect(resolveSiteOrigin('https://docs.example.org/')).toBe('https://docs.example.org');
        expect(resolveSiteOrigin('http://localhost:5173')).toBe('http://localhost:5173');
    });

    it.each([
        'https://user:secret@example.org',
        'https://example.org/docs',
        'https://example.org?key=x',
        'https://example.org#x',
        'file:///tmp/site',
    ])('rejects an invalid deployment origin %s', (value) => {
        expect(() => resolveSiteOrigin(value)).toThrow('DOCS_SITE_ORIGIN must be');
    });

    it('uses a non-production origin until configured', () => {
        expect({ SITE_DESCRIPTION, SITE_NAME, SITE_ORIGIN, SOCIAL_IMAGE }).toEqual({
            SITE_DESCRIPTION: EXPECTED_SITE_DESCRIPTION,
            SITE_NAME: EXPECTED_SITE_NAME,
            SITE_ORIGIN: EXPECTED_SITE_ORIGIN,
            SOCIAL_IMAGE: EXPECTED_SOCIAL_IMAGE,
        });
    });

    it('normalizes source pages to extensionless canonical paths', () => {
        expect(normalizePagePath('index.md')).toBe('/');
        expect(normalizePagePath('accounts/index.md')).toBe('/accounts');
        expect(normalizePagePath('accounts/ledger.md')).toBe('/accounts/ledger');
        expect(normalizePagePath('/settings/security.html/')).toBe('/settings/security');
    });

    it('normalizes sitemap items and excludes the not-found and app link pages', () => {
        expect(
            transformSitemapItems([
                { url: '/' },
                { url: '/accounts/' },
                { url: '/accounts' },
                { url: '/accounts/ledger.html' },
                { url: '/404' },
                { url: '/wc' },
            ]),
        ).toEqual([{ url: '/' }, { url: '/accounts' }, { url: '/accounts/ledger' }]);
    });

    it('generates robots content from the site origin', () => {
        expect(createRobotsTxt()).toBe(
            ['User-agent: *', 'Allow: /', '', 'Sitemap: https://wallet.example.invalid/sitemap.xml', ''].join('\n'),
        );
    });
});

describe('SEO head metadata', () => {
    it('creates complete homepage metadata and WebSite structured data', () => {
        const head = createSeoHead({
            description: EXPECTED_SITE_DESCRIPTION,
            page: 'index.md',
            pages: PUBLIC_PAGES,
            title: 'Bittensor Wallet Browser Extension | TAOApp Wallet',
        });

        expect(findHeadEntry(head, { rel: 'canonical' })?.[1].href).toBe(`${EXPECTED_SITE_ORIGIN}/`);
        expect(findHeadEntry(head, { property: 'og:title' })?.[1].content).toBe(
            'Bittensor Wallet Browser Extension | TAOApp Wallet',
        );
        expect(findHeadEntry(head, { property: 'og:description' })?.[1].content).toBe(EXPECTED_SITE_DESCRIPTION);
        expect(findHeadEntry(head, { property: 'og:url' })?.[1].content).toBe(`${EXPECTED_SITE_ORIGIN}/`);
        expect(findHeadEntry(head, { property: 'og:image' })?.[1].content).toBe(EXPECTED_SOCIAL_IMAGE);
        expect(findHeadEntry(head, { property: 'og:type' })?.[1].content).toBe('website');

        const structuredData = findHeadEntry(head, { type: 'application/ld+json' });
        expect(structuredData?.[2]).toBeDefined();
        expect(JSON.parse(structuredData?.[2] ?? '')).toMatchObject({
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            description: EXPECTED_SITE_DESCRIPTION,
            inLanguage: 'en-US',
            name: EXPECTED_SITE_NAME,
            url: `${EXPECTED_SITE_ORIGIN}/`,
        });
    });

    it('creates article metadata and filesystem-derived breadcrumbs for nested documentation', () => {
        const head = createSeoHead({
            description: 'Connect Ledger accounts.',
            page: 'accounts/ledger.md',
            pages: PUBLIC_PAGES,
            title: 'Ledger Wallet for Bittensor | TAOApp Wallet',
        });

        expect(findHeadEntry(head, { rel: 'canonical' })?.[1].href).toBe(`${EXPECTED_SITE_ORIGIN}/accounts/ledger`);
        expect(findHeadEntry(head, { property: 'og:type' })?.[1].content).toBe('article');

        const structuredData = findHeadEntry(head, { type: 'application/ld+json' });
        expect(JSON.parse(structuredData?.[2] ?? '')).toEqual({
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
                {
                    '@type': 'ListItem',
                    item: `${EXPECTED_SITE_ORIGIN}/`,
                    name: 'Home',
                    position: 1,
                },
                {
                    '@type': 'ListItem',
                    item: `${EXPECTED_SITE_ORIGIN}/accounts`,
                    name: 'Accounts',
                    position: 2,
                },
                {
                    '@type': 'ListItem',
                    item: `${EXPECTED_SITE_ORIGIN}/accounts/ledger`,
                    name: 'Ledger Wallet for Bittensor',
                    position: 3,
                },
            ],
        });
    });

    it('does not invent a missing directory parent breadcrumb', () => {
        const head = createSeoHead({
            description: 'Integrate a dApp.',
            page: 'technical/dapp-integration.md',
            pages: PUBLIC_PAGES,
            title: `Bittensor dApp Wallet Integration | ${EXPECTED_SITE_NAME}`,
        });
        const structuredData = findHeadEntry(head, { type: 'application/ld+json' });
        const parsed = JSON.parse(structuredData?.[2] ?? '') as { itemListElement: unknown[] };

        expect(parsed.itemListElement).toHaveLength(2);
    });

    it('marks the not-found page as non-indexable without canonical or social metadata', () => {
        const head = createSeoHead({
            description: 'Page not found',
            page: '404.md',
            pages: PUBLIC_PAGES,
            title: `Page Not Found | ${EXPECTED_SITE_NAME}`,
        });

        expect(head).toEqual([['meta', { content: 'noindex,nofollow', name: 'robots' }]]);
    });

    it('keeps the app link page out of search results', () => {
        const head = createSeoHead({
            description: 'Opens the TAOApp mobile app to connect a site.',
            page: 'wc.md',
            pages: PUBLIC_PAGES,
            title: `Open in TAOApp | ${EXPECTED_SITE_NAME}`,
        });

        expect(head).toEqual([['meta', { content: 'noindex,nofollow', name: 'robots' }]]);
    });

    it('escapes less-than characters inside JSON-LD script content', () => {
        const head = createSeoHead({
            description: 'Value < threshold',
            page: 'index.md',
            pages: PUBLIC_PAGES,
            title: `Wallet < Browser | ${EXPECTED_SITE_NAME}`,
        });
        const structuredData = findHeadEntry(head, { type: 'application/ld+json' });

        expect(structuredData?.[2]).toContain('\\u003c');
        expect(structuredData?.[2]).not.toContain('<');
    });
});
