import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const homepageHtmlPath = fileURLToPath(new URL('../../docs/.vitepress/dist/index.html', import.meta.url));
const ledgerHtmlPath = fileURLToPath(new URL('../../docs/.vitepress/dist/accounts/ledger.html', import.meta.url));
const DOCS_SITE_ORIGIN = process.env.DOCS_SITE_ORIGIN || 'https://wallet.example.invalid';
const SOURCE_URL = 'https://github.com/kusanagi-ventures/taoswap-wallet';

const THEME_COLORS = {
    dark: {
        card: 'rgb(16, 16, 17)',
        ctaGround: 'rgb(250, 250, 249)',
        ctaInk: 'rgb(22, 21, 20)',
        ground: 'rgb(9, 9, 9)',
        text: 'rgb(250, 250, 250)',
    },
    light: {
        card: 'rgb(243, 243, 243)',
        ctaGround: 'rgb(22, 21, 20)',
        ctaInk: 'rgb(250, 250, 249)',
        ground: 'rgb(253, 253, 253)',
        text: 'rgb(27, 27, 27)',
    },
} as const;

async function openHome(page: Page): Promise<void> {
    await page.goto('/');
    await expect(page.locator('.home-page')).toBeVisible();
}

async function switchToLightTheme(page: Page): Promise<void> {
    await page.getByRole('switch', { name: 'Switch to light theme' }).first().click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
}

async function parseInitialMetadata(page: Page, html: string) {
    return page.evaluate((source) => {
        const document = new DOMParser().parseFromString(source, 'text/html');
        const structuredData = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '';
        return {
            canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
            ogUrl: document.querySelector('meta[property="og:url"]')?.getAttribute('content'),
            schemaType: JSON.parse(structuredData)['@type'],
            title: document.title,
        };
    }, html);
}

async function readThemeColors(page: Page) {
    return page.evaluate(() => {
        const style = (selector: string) => {
            const element = document.querySelector(selector);
            if (!element) throw new Error(`Missing ${selector}`);
            return getComputedStyle(element);
        };
        const cta = style('.hero-install-cta');
        return {
            card: style('.link-column').backgroundColor,
            ctaGround: cta.backgroundColor,
            ctaInk: cta.color,
            ground: style('.map-section').backgroundColor,
            text: style('.VPNavBarTitle .taoswap-mark').color,
        };
    });
}

async function readContrastRatios(page: Page) {
    return page.evaluate(() => {
        function parseColor(value: string): readonly [number, number, number] {
            const rgb = value.match(/^rgba?\((\d+(?:\.\d+)?)[, ]+(\d+(?:\.\d+)?)[, ]+(\d+(?:\.\d+)?)/);
            if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
            const srgb = value.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
            if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255];
            throw new Error(`Unsupported color ${value}`);
        }

        function luminance(color: readonly [number, number, number]): number {
            const [red, green, blue] = color.map((channel) => {
                const value = channel / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return red * 0.2126 + green * 0.7152 + blue * 0.0722;
        }

        function contrast(foreground: string, background: string): number {
            const lighter = Math.max(luminance(parseColor(foreground)), luminance(parseColor(background)));
            const darker = Math.min(luminance(parseColor(foreground)), luminance(parseColor(background)));
            return (lighter + 0.05) / (darker + 0.05);
        }

        const style = (selector: string) => {
            const element = document.querySelector(selector);
            if (!element) throw new Error(`Missing ${selector}`);
            return getComputedStyle(element);
        };
        const ground = style('.map-section').backgroundColor;
        const card = style('.link-column').backgroundColor;
        const cta = style('.hero-install-cta');

        return {
            columnLink: contrast(style('.link-column a').color, card),
            cta: contrast(cta.color, cta.backgroundColor),
            ctaNote: contrast(style('.hero-install-cta small').color, cta.backgroundColor),
            lede: contrast(style('.hero-lede').color, ground),
            title: contrast(style('#map-title').color, ground),
        };
    });
}

test('renders one accessible home page without a carousel or horizontal overflow', async ({ page }) => {
    await openHome(page);

    const result = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
        return {
            carousels: document.querySelectorAll('[class*="carousel"]').length,
            duplicateIds: [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))],
            headingCount: document.querySelectorAll('h1').length,
            horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            images: document.querySelectorAll('.home-page img').length,
        };
    });

    expect(result).toEqual({
        carousels: 0,
        duplicateIds: [],
        headingCount: 1,
        horizontalOverflow: false,
        images: 0,
    });
});

test('renders canonical SEO metadata in the production HTML', async ({ page }) => {
    const homepage = await parseInitialMetadata(page, readFileSync(homepageHtmlPath, 'utf8'));
    const ledger = await parseInitialMetadata(page, readFileSync(ledgerHtmlPath, 'utf8'));

    expect(homepage).toEqual({
        canonical: `${DOCS_SITE_ORIGIN}/`,
        ogUrl: `${DOCS_SITE_ORIGIN}/`,
        schemaType: 'WebSite',
        title: 'Bittensor Wallet Browser Extension | Taoswap Wallet',
    });
    expect(ledger).toEqual({
        canonical: `${DOCS_SITE_ORIGIN}/accounts/ledger`,
        ogUrl: `${DOCS_SITE_ORIGIN}/accounts/ledger`,
        schemaType: 'BreadcrumbList',
        title: 'Ledger Wallet for Bittensor | Taoswap Wallet',
    });
});

test('links to setup guidance and the source without claiming a store listing', async ({ page }) => {
    await openHome(page);
    await expect(page.locator('.hero-source-link')).toHaveAttribute('href', SOURCE_URL);

    const cta = page.locator('.hero-install-cta');
    await expect(cta).toHaveAttribute('href', '/onboarding-and-access');
    await expect(cta).toContainText('Get started with Taoswap Wallet');
    await cta.click();
    await expect(page).toHaveURL(/\/onboarding-and-access$/);
});

test('does not activate marketing services or show consent UI without deployer configuration', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('taoswap-marketing-consent-v1', 'granted'));
    await openHome(page);
    await expect(page.locator('.tracking-consent, .tracking-preferences')).toHaveCount(0);
    await expect(page.locator('script[src*="googletagmanager.com"], script[src*="ads-twitter.com"]')).toHaveCount(0);
    await page.getByLabel('Supported wallet workflows').getByRole('link', { name: 'Ledger' }).click();
    await expect(page).toHaveURL(/\/accounts\/ledger$/);
    await expect(page.locator('script[src*="googletagmanager.com"], script[src*="ads-twitter.com"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as Window & { twq?: unknown }).twq)).toBeUndefined();
});

test('loads the mark and every home page asset without a web font', async ({ page }) => {
    const failedResponses: string[] = [];
    const fontRequests: string[] = [];
    page.on('response', (response) => {
        if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
    });
    page.on('request', (request) => {
        if (request.resourceType() === 'font') fontRequests.push(request.url());
    });

    const markResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/logo.svg');
    await openHome(page);
    expect((await markResponse).ok()).toBe(true);
    await page.waitForLoadState('networkidle');

    const fontFamily = await page.locator('.hero h1').evaluate((element) => getComputedStyle(element).fontFamily);
    expect(fontFamily.startsWith('-apple-system')).toBe(true);
    expect(failedResponses).toEqual([]);
    expect(fontRequests).toEqual([]);
});

test('keeps landing page font weights at or below 600', async ({ page }) => {
    await openHome(page);

    const violations = await page.locator('.home-page *').evaluateAll((elements) =>
        elements
            .map((element) => ({
                className: element.getAttribute('class') ?? '',
                tagName: element.tagName,
                weight: Number.parseInt(getComputedStyle(element).fontWeight, 10),
            }))
            .filter(({ weight }) => Number.isFinite(weight) && weight > 600),
    );

    expect(violations).toEqual([]);
});

test('draws Taoswap colours, an achromatic call to action and square corners in both themes', async ({ page }) => {
    await openHome(page);
    expect(await readThemeColors(page)).toEqual(THEME_COLORS.dark);

    const radii = await page
        .locator('.hero-install-cta, .hero-source-link, .hero-details, .link-column, .VPSwitchAppearance')
        .evaluateAll((elements) => [...new Set(elements.map((element) => getComputedStyle(element).borderRadius))]);
    expect(radii).toEqual(['0px']);

    await switchToLightTheme(page);
    expect(await readThemeColors(page)).toEqual(THEME_COLORS.light);
});

test('keeps text and the call to action readable in both themes', async ({ page }) => {
    await openHome(page);
    const ratios = [await readContrastRatios(page)];
    await switchToLightTheme(page);
    ratios.push(await readContrastRatios(page));

    for (const ratio of ratios) {
        expect(Math.min(...Object.values(ratio))).toBeGreaterThanOrEqual(4.5);
    }
});

test('renders documentation groups as borderless card surfaces', async ({ page }) => {
    await openHome(page);

    const surfaces = await page.locator('.link-column').evaluateAll((columns) =>
        columns.map((column) => {
            const style = getComputedStyle(column);
            return {
                backgroundColor: style.backgroundColor,
                borderWidth: [
                    style.borderTopWidth,
                    style.borderRightWidth,
                    style.borderBottomWidth,
                    style.borderLeftWidth,
                ],
                boxShadow: style.boxShadow,
            };
        }),
    );

    expect(surfaces).toHaveLength(4);
    for (const surface of surfaces) {
        expect(surface).toEqual({
            backgroundColor: THEME_COLORS.dark.card,
            borderWidth: ['0px', '0px', '0px', '0px'],
            boxShadow: 'none',
        });
    }
});

test('keeps the home page inside the viewport across approved viewports', async ({ browser }) => {
    const viewports = [
        { width: 1440, height: 900, stacked: false },
        { width: 1024, height: 600, stacked: false },
        { width: 390, height: 844, stacked: true },
        { width: 320, height: 640, stacked: true },
    ];

    for (const viewport of viewports) {
        const context = await browser.newContext({
            colorScheme: 'dark',
            reducedMotion: 'reduce',
            viewport: { width: viewport.width, height: viewport.height },
        });
        const page = await context.newPage();
        await openHome(page);

        const layout = await page.evaluate(() => {
            const copy = document.querySelector('.hero-copy')?.getBoundingClientRect();
            const details = document.querySelector('.hero-details')?.getBoundingClientRect();
            const cta = document.querySelector('.hero-install-cta')?.getBoundingClientRect();
            return {
                ctaInsideViewport: Boolean(cta && cta.left >= 0 && cta.right <= window.innerWidth),
                detailsBelowCopy: Boolean(copy && details && details.top >= copy.bottom),
                horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            };
        });

        expect(layout).toEqual({
            ctaInsideViewport: true,
            detailsBelowCopy: viewport.stacked,
            horizontalOverflow: false,
        });
        await context.close();
    }
});
