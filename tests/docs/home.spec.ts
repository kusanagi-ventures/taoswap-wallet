import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Response } from '@playwright/test';
import type { CarouselManifest } from '../../docs/.vitepress/theme/carousel/runtime';

const manifestPath = fileURLToPath(
    new URL('../../docs/.vitepress/theme/carousel/carousel.manifest.json', import.meta.url),
);
const homepageHtmlPath = fileURLToPath(new URL('../../docs/.vitepress/dist/index.html', import.meta.url));
const ledgerHtmlPath = fileURLToPath(new URL('../../docs/.vitepress/dist/accounts/ledger.html', import.meta.url));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as CarouselManifest;

const CAROUSEL_ASSET_PATTERN = /\/assets\/[^/]+\.(?:webp|png)(?:\?|$)/;
const LEGACY_CAROUSEL_PNG_PATTERN = /\/(?:carousel|carousel-clean)\/[^?]+\.png(?:\?|$)/;
const MAX_INITIAL_IMAGE_BYTES = manifest.policy.budgets.maxInitialBytes;
const MAX_ACTIVE_STATE_BYTES = manifest.policy.budgets.maxActiveStateBytes;
const MAX_FULL_CAROUSEL_BYTES = manifest.policy.budgets.maxFullCarouselBytes;
const EXPECTED_DARK_CORNER = manifest.policy.cornerRgb;
const DOCS_SITE_ORIGIN = process.env.DOCS_SITE_ORIGIN || 'https://wallet.example.invalid';

async function waitForCarousel(page: Page): Promise<void> {
    await page.goto('/');
    await expect(page.locator('.carousel-stage')).toBeVisible();
    await page.waitForLoadState('networkidle');
}

async function sumUniqueResponseBytes(responses: readonly Response[]): Promise<number> {
    const uniqueResponses = [...new Map(responses.map((response) => [response.url(), response])).values()];
    const bodies = await Promise.all(uniqueResponses.map((response) => response.body()));
    return bodies.reduce((total, body) => total + body.byteLength, 0);
}

function isCarouselImageResponse(response: Response): boolean {
    return (
        CAROUSEL_ASSET_PATTERN.test(response.url()) &&
        response.headers()['content-type']?.startsWith('image/webp') === true
    );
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

test('renders an accessible, overflow-free carousel', async ({ page }) => {
    await waitForCarousel(page);

    const result = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
        return {
            duplicateIds: [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))],
            headingCount: document.querySelectorAll('h1').length,
            horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            slideCount: document.querySelectorAll('.carousel-slide').length,
        };
    });

    expect(result).toEqual({
        duplicateIds: [],
        headingCount: 1,
        horizontalOverflow: false,
        slideCount: manifest.slides.length,
    });
});

test('renders canonical SEO metadata in the production HTML', async ({ page }) => {
    const homepage = await parseInitialMetadata(page, readFileSync(homepageHtmlPath, 'utf8'));
    const ledger = await parseInitialMetadata(page, readFileSync(ledgerHtmlPath, 'utf8'));

    expect(homepage).toEqual({
        canonical: `${DOCS_SITE_ORIGIN}/`,
        ogUrl: `${DOCS_SITE_ORIGIN}/`,
        schemaType: 'WebSite',
        title: 'Bittensor Wallet Browser Extension | TAOApp Wallet',
    });
    expect(ledger).toEqual({
        canonical: `${DOCS_SITE_ORIGIN}/accounts/ledger`,
        ogUrl: `${DOCS_SITE_ORIGIN}/accounts/ledger`,
        schemaType: 'BreadcrumbList',
        title: 'Ledger Wallet for Bittensor | TAOApp Wallet',
    });
});

test('links to setup guidance without claiming an official store listing', async ({ page }) => {
    await waitForCarousel(page);
    const cta = page.locator('.hero-install-cta');
    await expect(cta).toHaveAttribute('href', '/onboarding-and-access');
    await expect(cta).toContainText('Get started with TAOApp Wallet');
    await expect(page.locator('img[src*="google-web-store"]')).toHaveCount(0);
    await cta.click();
    await expect(page).toHaveURL(/\/onboarding-and-access$/);
});

test('does not activate marketing services or show consent UI without deployer configuration', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('taoapp-marketing-consent-v1', 'granted'));
    await waitForCarousel(page);
    await expect(page.locator('.tracking-consent, .tracking-preferences')).toHaveCount(0);
    await expect(page.locator('script[src*="googletagmanager.com"], script[src*="ads-twitter.com"]')).toHaveCount(0);
    await page.getByLabel('Supported wallet workflows').getByRole('link', { name: 'Ledger' }).click();
    await expect(page).toHaveURL(/\/accounts\/ledger$/);
    await expect(page.locator('script[src*="googletagmanager.com"], script[src*="ads-twitter.com"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as Window & { twq?: unknown }).twq)).toBeUndefined();
});

test('keeps landing page font weights at or below 600', async ({ page }) => {
    await waitForCarousel(page);

    const violations = await page.locator('.home-page *').evaluateAll((elements) =>
        elements
            .map((element) => ({
                className: element.className?.toString() ?? '',
                tagName: element.tagName,
                weight: Number.parseInt(getComputedStyle(element).fontWeight, 10),
            }))
            .filter(({ weight }) => Number.isFinite(weight) && weight > 600),
    );

    expect(violations).toEqual([]);
});

test('renders documentation groups as borderless background surfaces', async ({ page }) => {
    await waitForCarousel(page);

    const surfaces = await page.locator('.link-column').evaluateAll((columns) =>
        columns.map((column) => {
            const style = getComputedStyle(column);
            return {
                backgroundColor: style.backgroundColor,
                borderBottomWidth: style.borderBottomWidth,
                borderLeftWidth: style.borderLeftWidth,
                borderRightWidth: style.borderRightWidth,
                borderTopWidth: style.borderTopWidth,
                boxShadow: style.boxShadow,
            };
        }),
    );

    expect(surfaces).toHaveLength(4);
    expect(new Set(surfaces.map((surface) => surface.backgroundColor)).size).toBe(4);
    for (const surface of surfaces) {
        expect(surface).toMatchObject({
            borderBottomWidth: '0px',
            borderLeftWidth: '0px',
            borderRightWidth: '0px',
            borderTopWidth: '0px',
            boxShadow: 'none',
        });
    }
});

test('uses accessible, stable carousel colors in the light theme', async ({ page }) => {
    await waitForCarousel(page);
    await page.getByRole('switch', { name: 'Switch to light theme' }).first().click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    const colors = await page.evaluate(() => {
        function parseColor(value: string): readonly [number, number, number] | null {
            const hex = value.trim().match(/^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
            if (hex) return [Number.parseInt(hex[1], 16), Number.parseInt(hex[2], 16), Number.parseInt(hex[3], 16)];

            const rgb = value.match(/^rgba?\((\d+(?:\.\d+)?)[, ]+(\d+(?:\.\d+)?)[, ]+(\d+(?:\.\d+)?)/);
            if (!rgb) return null;
            return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
        }

        function luminance(color: readonly [number, number, number]): number {
            const [red, green, blue] = color.map((channel) => {
                const value = channel / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return red * 0.2126 + green * 0.7152 + blue * 0.0722;
        }

        function contrast(foreground: string, background: string): number {
            const foregroundColor = parseColor(foreground);
            const backgroundColor = parseColor(background);
            if (!foregroundColor || !backgroundColor) return 0;
            const lighter = Math.max(luminance(foregroundColor), luminance(backgroundColor));
            const darker = Math.min(luminance(foregroundColor), luminance(backgroundColor));
            return (lighter + 0.05) / (darker + 0.05);
        }

        const panel = document.querySelector<HTMLElement>('.carousel-panel');
        const panelStyle = panel ? getComputedStyle(panel) : null;
        const panelBackground = panelStyle?.backgroundColor ?? '';
        const slideAccentRatios = [...document.querySelectorAll<HTMLElement>('.carousel-slide')].map((slide) =>
            contrast(getComputedStyle(slide).getPropertyValue('--slide-accent-strong'), panelBackground),
        );
        const heroBackground = getComputedStyle(document.body).backgroundColor;
        const heroAccentRatios = ['.capability--multisig', '.capability--ledger', '.capability--vault'].map(
            (selector) => {
                const element = document.querySelector<HTMLElement>(selector);
                return contrast(element ? getComputedStyle(element).color : '', heroBackground);
            },
        );
        const inactiveDot = document.querySelector<HTMLElement>('.carousel-dots button:not([aria-current])');

        return {
            backdropFilter: panelStyle?.backdropFilter ?? '',
            heroAccentRatios,
            inactiveDotContrast: contrast(
                inactiveDot ? getComputedStyle(inactiveDot).backgroundColor : '',
                heroBackground,
            ),
            panelBackground,
            panelBorderColor: panelStyle?.borderTopColor ?? '',
            slideAccentRatios,
        };
    });

    expect(colors.panelBackground).toBe('rgb(247, 249, 250)');
    expect(colors.panelBorderColor).toBe('rgba(0, 0, 0, 0)');
    expect(colors.backdropFilter).toBe('none');
    expect(Math.min(...colors.slideAccentRatios)).toBeGreaterThanOrEqual(4.5);
    expect(Math.min(...colors.heroAccentRatios)).toBeGreaterThanOrEqual(4.5);
    expect(colors.inactiveDotContrast).toBeGreaterThanOrEqual(3);
});

test('loads WebP first frames without requesting legacy carousel PNGs', async ({ page }) => {
    const imageResponses: Response[] = [];
    const requestedUrls: string[] = [];
    const failedResponses: string[] = [];
    page.on('response', (response) => {
        requestedUrls.push(response.url());
        if (isCarouselImageResponse(response)) imageResponses.push(response);
        if (response.status() === 404) failedResponses.push(response.url());
    });

    await waitForCarousel(page);

    const imageState = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLImageElement>('.carousel-slide img')].map((image) => ({
            complete: image.complete,
            height: image.naturalHeight,
            src: image.currentSrc,
            width: image.naturalWidth,
        })),
    );

    expect(imageState).toHaveLength(manifest.slides.length);
    expect(imageState.every((image) => image.complete && image.width > 0 && image.height > 0)).toBe(true);
    expect(imageState.every((image) => image.src.endsWith('.webp'))).toBe(true);
    expect(requestedUrls.some((url) => LEGACY_CAROUSEL_PNG_PATTERN.test(url))).toBe(false);
    expect(failedResponses).toEqual([]);
    expect(imageResponses.every((response) => response.headers()['content-type']?.startsWith('image/webp'))).toBe(true);

    const highFiles = new Set(
        imageResponses
            .map((response) => response.url().match(/\/([^/]+\.high\.webp)(?:\?|$)/)?.[1])
            .filter((file): file is string => Boolean(file)),
    );
    expect(highFiles).toEqual(
        new Set([
            manifest.assets['onboarding-first-screen'].high.file,
            manifest.assets['add-account'].high.file,
            manifest.assets['developer-mode-enabled'].high.file,
        ]),
    );

    const slideSources = await page
        .locator('.carousel-slide')
        .evaluateAll((slides) =>
            slides.map((slide) =>
                [...slide.querySelectorAll<HTMLImageElement>('img')].map((image) => image.currentSrc),
            ),
        );
    expect(slideSources[0][0]).toContain('.high.webp');
    expect(slideSources.slice(1).every((sources) => sources.length === 1 && sources[0].includes('.low.webp'))).toBe(
        true,
    );

    const firstFrameUrls = new Set(imageState.map((image) => image.src));
    const firstFrameResponses = [
        ...new Map(imageResponses.map((response) => [response.url(), response])).values(),
    ].filter((response) => firstFrameUrls.has(response.url()));
    expect(await sumUniqueResponseBytes(firstFrameResponses)).toBeLessThanOrEqual(MAX_INITIAL_IMAGE_BYTES);
    expect(await sumUniqueResponseBytes(imageResponses)).toBeLessThanOrEqual(MAX_ACTIVE_STATE_BYTES);
});

test('uses the approved dark corner color for every rendered image', async ({ page }) => {
    await waitForCarousel(page);

    const sampledCorners = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLImageElement>('.carousel-slide img')].map((image) => {
            const canvas = document.createElement('canvas');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = canvas.getContext('2d');
            if (!context) return [];
            context.drawImage(image, 0, 0);
            const points = [
                [0, 0],
                [canvas.width - 1, 0],
                [0, canvas.height - 1],
                [canvas.width - 1, canvas.height - 1],
            ];
            return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
        }),
    );

    for (const imageCorners of sampledCorners) {
        expect(imageCorners).toEqual([
            EXPECTED_DARK_CORNER,
            EXPECTED_DARK_CORNER,
            EXPECTED_DARK_CORNER,
            EXPECTED_DARK_CORNER,
        ]);
    }
});

test('shows a decoded frame when selecting a different slide', async ({ page }) => {
    await waitForCarousel(page);
    await page.locator('.carousel-dots button').nth(2).click();

    const activeImage = page.locator('.carousel-slide.is-active img.is-visible');
    await expect(activeImage).toBeVisible();
    await expect(activeImage).toHaveJSProperty('complete', true);
    await expect.poll(() => activeImage.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

test('keeps the low frame on high-resolution decode failure', async ({ page }) => {
    await page.route('**/developer-mode-enabled.high.webp*', (route) => {
        if (route.request().resourceType() === 'image') return route.abort();
        return route.continue();
    });
    await waitForCarousel(page);
    await page.locator('.carousel-dots button').nth(2).click();

    const activeImage = page.locator('.carousel-slide.is-active img.is-visible').first();
    await expect(activeImage).toBeVisible();
    await expect.poll(() => activeImage.getAttribute('src')).toContain('.low.webp');
    await expect.poll(() => activeImage.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

test('replaces a low frame only after the high frame becomes available', async ({ page }) => {
    let releaseHighRequest = () => {};
    const highRequestGate = new Promise<void>((resolve) => {
        releaseHighRequest = resolve;
    });
    await page.route('**/add-account.high.webp*', async (route) => {
        if (route.request().resourceType() !== 'image') return route.continue();
        await highRequestGate;
        await route.continue();
    });
    await page.goto('/');
    await expect(page.locator('.carousel-stage')).toBeVisible();
    await page.locator('.carousel-dots button').nth(1).click();

    const activeImage = page.locator('.carousel-slide.is-active img.is-visible').first();
    await expect(activeImage).toBeVisible();
    await expect.poll(() => activeImage.getAttribute('src')).toContain('.low.webp');
    releaseHighRequest();
    await expect.poll(() => activeImage.getAttribute('src')).toContain('.high.webp');
});

test('keeps grouped media on its first decoded frame when reduced motion is enabled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await waitForCarousel(page);
    await page.locator('.carousel-dots button').nth(2).click();

    const activeImages = page.locator('.carousel-slide.is-active img');
    await expect(activeImages).toHaveCount(2);
    await expect(activeImages.first()).toHaveClass(/is-visible/);
    await page.waitForTimeout(manifest.policy.mediaRotationIntervalMs + 250);
    await expect(activeImages.first()).toHaveClass(/is-visible/);
    await expect(page.locator('.carousel-slide.is-active img.is-visible')).toHaveCount(1);
});

test('crossfades decoded grouped media in manifest order and resets on dot navigation', async ({ page }) => {
    await waitForCarousel(page);
    await page.locator('.carousel-dots button').nth(2).click();
    await page.locator('.carousel-stage').dispatchEvent('pointerdown', { clientX: 100, pointerId: 1 });

    const activeImages = page.locator('.carousel-slide.is-active img');
    await expect(activeImages).toHaveCount(2);
    await expect
        .poll(() =>
            activeImages.evaluateAll((images) =>
                images.every((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
            ),
        )
        .toBe(true);
    await expect(activeImages.first()).toHaveClass(/is-visible/);
    await page.waitForTimeout(manifest.policy.mediaRotationIntervalMs + 250);
    await expect(activeImages.nth(1)).toHaveClass(/is-visible/);
    await expect(page.locator('.carousel-slide.is-active img.is-visible')).toHaveCount(1);

    await page.locator('.carousel-stage').dispatchEvent('pointerup', { clientX: 100, pointerId: 1 });
    await page.locator('.carousel-dots button').nth(1).click();
    await page.locator('.carousel-dots button').nth(2).click();
    await expect(page.locator('.carousel-slide.is-active img').first()).toHaveClass(/is-visible/);
});

test('loads the complete carousel within its full transfer budget', async ({ page }) => {
    const imageResponses: Response[] = [];
    page.on('response', (response) => {
        if (isCarouselImageResponse(response)) imageResponses.push(response);
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await waitForCarousel(page);

    for (let index = 0; index < manifest.slides.length; index += 1) {
        await page.locator('.carousel-dots button').nth(index).click();
        const activeSlide = page.locator('.carousel-slide.is-active');
        await expect(activeSlide).not.toHaveAttribute('aria-hidden');
        await expect(activeSlide.locator('img')).toHaveCount(manifest.slides[index].imageIds.length);
        await expect
            .poll(() =>
                activeSlide
                    .locator('img')
                    .evaluateAll((images) =>
                        images.every(
                            (image) =>
                                image instanceof HTMLImageElement &&
                                image.complete &&
                                image.naturalWidth > 0 &&
                                image.currentSrc.includes('.high.webp'),
                        ),
                    ),
            )
            .toBe(true);
        await expect(activeSlide.locator('img.is-visible')).toHaveCount(1);
        await expect(page.locator('.carousel-slide:not(.is-active) img')).toHaveCount(manifest.slides.length - 1);
    }

    expect(await sumUniqueResponseBytes(imageResponses)).toBeLessThanOrEqual(MAX_FULL_CAROUSEL_BYTES);
    const imageUrls = [...new Set(imageResponses.map((response) => response.url()))];
    expect(imageUrls).toHaveLength(Object.keys(manifest.assets).length * 2);

    const sampledCorners = await page.evaluate(async (urls) => {
        return Promise.all(
            urls.map(
                (src) =>
                    new Promise<number[][]>((resolve) => {
                        const image = new Image();
                        image.onload = () => {
                            const canvas = document.createElement('canvas');
                            canvas.width = image.naturalWidth;
                            canvas.height = image.naturalHeight;
                            const context = canvas.getContext('2d');
                            if (!context) return resolve([]);
                            context.drawImage(image, 0, 0);
                            resolve(
                                [
                                    [0, 0],
                                    [canvas.width - 1, 0],
                                    [0, canvas.height - 1],
                                    [canvas.width - 1, canvas.height - 1],
                                ].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]),
                            );
                        };
                        image.src = src;
                    }),
            ),
        );
    }, imageUrls);
    for (const corners of sampledCorners) {
        expect(corners).toEqual([
            EXPECTED_DARK_CORNER,
            EXPECTED_DARK_CORNER,
            EXPECTED_DARK_CORNER,
            EXPECTED_DARK_CORNER,
        ]);
    }
});

test('keeps the carousel layout valid across approved viewports', async ({ browser }) => {
    const viewports = [
        { width: 1440, height: 900, deviceScaleFactor: 1 },
        { width: 1440, height: 900, deviceScaleFactor: 2 },
        { width: 390, height: 844, deviceScaleFactor: 3 },
        { width: 1800, height: 1000, deviceScaleFactor: 2 },
    ];

    for (const viewport of viewports) {
        const context = await browser.newContext({
            colorScheme: 'dark',
            deviceScaleFactor: viewport.deviceScaleFactor,
            reducedMotion: 'reduce',
            viewport: { width: viewport.width, height: viewport.height },
        });
        const page = await context.newPage();
        await waitForCarousel(page);
        const layout = await page.evaluate(() => {
            const stage = document.querySelector('.carousel-stage')?.getBoundingClientRect();
            const controls = document.querySelector('.carousel-controls')?.getBoundingClientRect();
            const panel = document.querySelector('.carousel-panel')?.getBoundingClientRect();
            return {
                controlsOverlapPanel: Boolean(controls && panel && controls.top < panel.bottom - 1),
                horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
                stageHasSize: Boolean(stage && stage.width > 0 && stage.height > 0),
            };
        });
        expect(layout).toEqual({
            controlsOverlapPanel: false,
            horizontalOverflow: false,
            stageHasSize: true,
        });
        await context.close();
    }
});

test('fits the carousel across the compact desktop range', async ({ browser }) => {
    const viewports = [
        { width: 1024, height: 600, maximumRingWidth: 160 },
        { width: 1100, height: 650, maximumRingWidth: 170 },
        { width: 1280, height: 720, maximumRingWidth: 190 },
    ];

    for (const viewport of viewports) {
        const context = await browser.newContext({
            colorScheme: 'dark',
            reducedMotion: 'reduce',
            viewport: { width: viewport.width, height: viewport.height },
        });
        const page = await context.newPage();
        await waitForCarousel(page);

        const layout = await page.evaluate(() => {
            const copy = document.querySelector('.hero-copy')?.getBoundingClientRect();
            const carousel = document.querySelector<HTMLElement>('.carousel-column');
            const carouselRect = carousel?.getBoundingClientRect();
            const meta = document.querySelector('.carousel-meta')?.getBoundingClientRect();
            const ring = document.querySelector('.carousel-ring')?.getBoundingClientRect();
            const visibleSlides = [...document.querySelectorAll('.carousel-slide')]
                .map((slide) => slide.getBoundingClientRect())
                .filter((slide) => slide.right > 0 && slide.left < window.innerWidth);
            const visibleSlideLeft = Math.min(...visibleSlides.map((slide) => slide.left));

            return {
                carouselFitsRightColumn: Boolean(copy && visibleSlideLeft >= copy.right + 16),
                carouselPosition: carousel ? getComputedStyle(carousel).position : '',
                carouselVisible: Boolean(
                    carouselRect && carouselRect.top < window.innerHeight && carouselRect.bottom > 0,
                ),
                copyFitsViewport: Boolean(copy && copy.bottom <= window.innerHeight),
                horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
                metaFitsViewport: Boolean(
                    meta &&
                    meta.left >= 0 &&
                    meta.right <= window.innerWidth &&
                    meta.top >= 0 &&
                    meta.bottom <= window.innerHeight,
                ),
                ringWidth: ring?.width ?? Number.POSITIVE_INFINITY,
            };
        });

        expect(layout.carouselFitsRightColumn).toBe(true);
        expect(layout.carouselPosition).toBe('absolute');
        expect(layout.carouselVisible).toBe(true);
        expect(layout.copyFitsViewport).toBe(true);
        expect(layout.horizontalOverflow).toBe(false);
        expect(layout.metaFitsViewport).toBe(true);
        expect(layout.ringWidth).toBeLessThanOrEqual(viewport.maximumRingWidth);
        await context.close();
    }
});

test('switches to the stacked carousel below the compact desktop breakpoint', async ({ page }) => {
    await page.setViewportSize({ width: 1023, height: 600 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await waitForCarousel(page);

    const layout = await page.evaluate(() => {
        const copy = document.querySelector('.hero-copy')?.getBoundingClientRect();
        const carousel = document.querySelector<HTMLElement>('.carousel-column');
        const carouselRect = carousel?.getBoundingClientRect();

        return {
            carouselPosition: carousel ? getComputedStyle(carousel).position : '',
            isBelowCopy: Boolean(copy && carouselRect && carouselRect.top >= copy.bottom),
        };
    });

    expect(layout).toEqual({
        carouselPosition: 'relative',
        isBelowCopy: true,
    });
});

test('keeps mobile carousel cards compact and visually separated', async ({ browser }) => {
    for (const width of [320, 390, 430]) {
        const context = await browser.newContext({
            colorScheme: 'dark',
            reducedMotion: 'reduce',
            viewport: { width, height: 932 },
        });
        const page = await context.newPage();
        await waitForCarousel(page);

        const layout = await page.evaluate(() => {
            const slides = [...document.querySelectorAll<HTMLElement>('.carousel-slide')];
            const activeIndex = slides.findIndex((slide) => slide.classList.contains('is-active'));
            const previousIndex = (activeIndex - 1 + slides.length) % slides.length;
            const nextIndex = (activeIndex + 1) % slides.length;
            const active = slides[activeIndex]?.getBoundingClientRect();
            const previous = slides[previousIndex]?.getBoundingClientRect();
            const next = slides[nextIndex]?.getBoundingClientRect();
            const stageElement = document.querySelector<HTMLElement>('.carousel-stage');
            const stage = stageElement?.getBoundingClientRect();
            const floor = document.querySelector<HTMLElement>('.carousel-floor');
            const floorStyle = floor ? getComputedStyle(floor) : null;
            const wallContent = stageElement ? getComputedStyle(stageElement, '::before').content : '';

            return {
                activeWidthRatio: active ? active.width / window.innerWidth : Number.POSITIVE_INFINITY,
                floorHeight: floorStyle ? Number.parseFloat(floorStyle.height) : 0,
                floorWidthRatio: floorStyle && stage ? Number.parseFloat(floorStyle.width) / stage.width : 0,
                gapAfter: active && next ? next.left - active.right : Number.NEGATIVE_INFINITY,
                gapBefore: active && previous ? active.left - previous.right : Number.NEGATIVE_INFINITY,
                horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
                stageHeight: stage?.height ?? Number.POSITIVE_INFINITY,
                wallContent,
            };
        });

        expect(layout.horizontalOverflow).toBe(false);
        expect(layout.activeWidthRatio).toBeLessThanOrEqual(0.56);
        expect(layout.floorHeight).toBe(240);
        expect(layout.floorWidthRatio).toBeGreaterThanOrEqual(1.15);
        expect(layout.gapBefore).toBeGreaterThanOrEqual(8);
        expect(layout.gapAfter).toBeGreaterThanOrEqual(8);
        expect(layout.stageHeight).toBeLessThanOrEqual(420);
        expect(layout.wallContent).toBe('none');
        await context.close();
    }
});

test('preserves mobile carousel controls and pointer drag', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await waitForCarousel(page);

    const currentDot = page.locator('.carousel-dots button[aria-current="true"]');
    await page.locator('.carousel-dots button').nth(1).click();
    await expect(currentDot).toHaveAttribute('aria-label', 'Show preview 2');

    await page.getByRole('button', { name: 'Next preview' }).click();
    await expect(currentDot).not.toHaveAttribute('aria-label', 'Show preview 2');

    await page.locator('.carousel-dots button').nth(2).click();
    await expect(currentDot).toHaveAttribute('aria-label', 'Show preview 3');

    const stage = page.locator('.carousel-stage');
    const stageBox = await stage.boundingBox();
    expect(stageBox).not.toBeNull();
    if (!stageBox) return;

    const centerX = stageBox.x + stageBox.width / 2;
    const centerY = stageBox.y + stageBox.height / 2;
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    await page.mouse.move(centerX + 170, centerY, { steps: 8 });
    await page.mouse.up();
    await expect(currentDot).not.toHaveAttribute('aria-label', 'Show preview 3');
});
