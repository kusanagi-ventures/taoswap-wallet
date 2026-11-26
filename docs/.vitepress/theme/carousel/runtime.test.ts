import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import manifest from './carousel.manifest.json';
import {
    decodeCarouselImage,
    getActiveMediaIndex,
    getHighPreloadSlideIndices,
    getRenderedImageIds,
    positiveModulo,
    selectCarouselImageVariant,
    validateCarouselAssetModules,
    validateCarouselManifest,
} from './runtime';
import type { CarouselManifest } from './runtime';

const typedManifest = manifest as unknown as CarouselManifest;

describe('carousel manifest', () => {
    it('contains only the reviewed onboarding and developer screenshots', () => {
        expect(Object.keys(manifest.assets).sort()).toEqual([
            'add-account',
            'developer-mode-disabled',
            'developer-mode-enabled',
            'onboarding-first-screen',
        ]);
    });

    it('defines the approved slide and asset inventory', () => {
        expect(manifest.slides).toHaveLength(3);
        expect(Object.keys(manifest.assets)).toHaveLength(4);
        expect(validateCarouselManifest(manifest)).toEqual([]);
    });

    it('contains no unused image assets', () => {
        const usedIds = new Set(manifest.slides.flatMap((slide) => slide.imageIds));
        expect(usedIds).toEqual(new Set(Object.keys(manifest.assets)));
    });

    it('uses the approved semantic accent keys', () => {
        const slides = manifest.slides as unknown as readonly Readonly<Record<string, unknown>>[];

        expect(new Set(slides.map((slide) => slide.accentKey))).toEqual(new Set(['blue', 'cyan', 'mint']));
        expect(slides.every((slide) => !('accent' in slide))).toBe(true);
    });

    it('rejects unknown and missing asset modules', () => {
        expect(validateCarouselAssetModules(typedManifest, {})).toHaveLength(8);
        expect(validateCarouselAssetModules(typedManifest, { './assets/unknown.webp': '/unknown.webp' })).toContain(
            'Unknown carousel asset module: ./assets/unknown.webp',
        );
    });

    it('rejects unknown asset references and empty image groups', () => {
        const invalidManifest = structuredClone(manifest);
        invalidManifest.slides[0].imageIds = [];
        invalidManifest.slides[1].imageIds = ['unknown'];

        expect(validateCarouselManifest(invalidManifest)).toEqual(
            expect.arrayContaining([
                'Slide get-started must contain at least one image',
                'Slide account-types references unknown asset unknown',
            ]),
        );
    });

    it('rejects unknown accent keys', () => {
        const invalidManifest = structuredClone(manifest) as unknown as {
            slides: Array<Record<string, unknown>>;
        };
        invalidManifest.slides[0].accentKey = 'neon';

        expect(validateCarouselManifest(invalidManifest)).toContain('Slide get-started has an invalid accent key');
    });

    it('does not use inline object or array fallbacks in the homepage', () => {
        const homepagePath = fileURLToPath(new URL('../HomePage.vue', import.meta.url));
        const homepage = readFileSync(homepagePath, 'utf8');

        expect(homepage).not.toMatch(/\?\?\s*\[\]/);
        expect(homepage).not.toMatch(/\?\?\s*\{\}/);
    });
});

describe('carousel media selection', () => {
    const totalSlides = 11;

    it('returns circular high-resolution preload indices at the configured radius', () => {
        expect(getHighPreloadSlideIndices(0, totalSlides, 1)).toEqual([10, 1]);
        expect(getHighPreloadSlideIndices(0, totalSlides, 2)).toEqual([10, 1, 9, 2]);
    });

    it('normalizes positive and negative circular indices', () => {
        expect(positiveModulo(12, totalSlides)).toBe(1);
        expect(positiveModulo(-1, totalSlides)).toBe(10);
    });

    it('keeps low resolution until active high is ready and after high failure', () => {
        expect(
            selectCarouselImageVariant({
                isActive: true,
                isInitialActive: false,
                isHighReady: false,
                isHighFailed: false,
            }),
        ).toBe('low');
        expect(
            selectCarouselImageVariant({
                isActive: true,
                isInitialActive: false,
                isHighReady: true,
                isHighFailed: false,
            }),
        ).toBe('high');
        expect(
            selectCarouselImageVariant({
                isActive: true,
                isInitialActive: true,
                isHighReady: false,
                isHighFailed: true,
            }),
        ).toBe('low');
    });

    it('dispatches decode fulfillment and rejection without throwing', async () => {
        const fulfilled = vi.fn();
        const rejected = vi.fn();
        decodeCarouselImage({ decode: () => Promise.resolve() }, fulfilled, rejected);
        await Promise.resolve();
        expect(fulfilled).toHaveBeenCalledOnce();
        expect(rejected).not.toHaveBeenCalled();

        const rejectedFulfilled = vi.fn();
        const rejectedCallback = vi.fn();
        decodeCarouselImage(
            { decode: () => Promise.reject(new Error('decode failed')) },
            rejectedFulfilled,
            rejectedCallback,
        );
        await Promise.resolve();
        expect(rejectedFulfilled).not.toHaveBeenCalled();
        expect(rejectedCallback).toHaveBeenCalledOnce();
    });

    it('renders every grouped image only for the active slide', () => {
        const imageIds = ['first', 'second', 'third'] as const;
        expect(getRenderedImageIds(imageIds, true)).toEqual(imageIds);
        expect(getRenderedImageIds(imageIds, false)).toEqual(['first']);
    });

    it('keeps grouped media deterministic and honors reduced motion', () => {
        expect(getActiveMediaIndex(0, 3, false)).toBe(0);
        expect(getActiveMediaIndex(1, 3, false)).toBe(1);
        expect(getActiveMediaIndex(4, 3, false)).toBe(1);
        expect(getActiveMediaIndex(4, 3, true)).toBe(0);
    });
});
