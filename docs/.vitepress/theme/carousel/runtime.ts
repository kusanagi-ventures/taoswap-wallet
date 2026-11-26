import manifestData from './carousel.manifest.json';

export const EXPECTED_CAROUSEL_SLIDE_COUNT = 3;
export const EXPECTED_CAROUSEL_ASSET_COUNT = 4;
export const CAROUSEL_ACCENT_KEYS = ['amber', 'blue', 'cyan', 'lime', 'mint', 'violet'] as const;

export type CarouselImageVariantName = 'high' | 'low';
export type CarouselAccentKey = (typeof CAROUSEL_ACCENT_KEYS)[number];

export interface CarouselBudgets {
    readonly maxHighTotalBytes: number;
    readonly maxLowTotalBytes: number;
    readonly maxInitialBytes: number;
    readonly maxActiveStateBytes: number;
    readonly maxFullCarouselBytes: number;
    readonly maxDecodedWorkingSetBytes: number;
    readonly maxSingleHighBytes: number;
    readonly maxSingleLowBytes: number;
}

export interface CarouselPolicy {
    readonly adjacentHighPreloadRadius: number;
    readonly mediaRotationIntervalMs: number;
    readonly cornerRgb: readonly [number, number, number];
    readonly budgets: CarouselBudgets;
}

export interface CarouselImageVariant {
    readonly file: string;
    readonly width: number;
    readonly height: number;
    readonly bytes: number;
    readonly sha256: string;
}

export interface CarouselAsset {
    readonly id: string;
    readonly sourceSha256: string;
    readonly high: CarouselImageVariant;
    readonly low: CarouselImageVariant;
    readonly highPixelDiff: number | null;
}

export interface CarouselSlideDefinition {
    readonly id: string;
    readonly title: string;
    readonly eyebrow: string;
    readonly text: string;
    readonly imageIds: readonly string[];
    readonly accentKey: CarouselAccentKey;
}

export interface CarouselManifest {
    readonly policy: CarouselPolicy;
    readonly assets: Readonly<Record<string, CarouselAsset>>;
    readonly slides: readonly CarouselSlideDefinition[];
}

export interface RuntimeCarouselImageVariant extends CarouselImageVariant {
    readonly src: string;
}

export interface RuntimeCarouselAsset extends Omit<CarouselAsset, 'high' | 'low'> {
    readonly high: RuntimeCarouselImageVariant;
    readonly low: RuntimeCarouselImageVariant;
}

export interface RuntimeCarouselSlide extends Omit<CarouselSlideDefinition, 'imageIds'> {
    readonly images: readonly RuntimeCarouselAsset[];
}

export interface DecodableCarouselImage {
    decode(): Promise<void>;
}

export interface CarouselVariantSelection {
    readonly isActive: boolean;
    readonly isInitialActive: boolean;
    readonly isHighReady: boolean;
    readonly isHighFailed: boolean;
}

const assetUrlModules = import.meta.glob('./assets/*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
}) as Readonly<Record<string, string>>;

const manifest = manifestData as unknown as CarouselManifest;
const carouselAccentKeys = new Set<string>(CAROUSEL_ACCENT_KEYS);

function isPositiveInteger(value: unknown): value is number {
    return Number.isInteger(value) && Number(value) > 0;
}

function isSha256(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isCarouselVariant(value: unknown): value is CarouselImageVariant {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<CarouselImageVariant>;
    return (
        typeof candidate.file === 'string' &&
        candidate.file.endsWith('.webp') &&
        isPositiveInteger(candidate.width) &&
        isPositiveInteger(candidate.height) &&
        isPositiveInteger(candidate.bytes) &&
        isSha256(candidate.sha256)
    );
}

export function validateCarouselManifest(value: unknown): string[] {
    const errors: string[] = [];
    if (!value || typeof value !== 'object') return ['Manifest must be an object'];

    const candidate = value as Partial<CarouselManifest>;
    if (!candidate.policy || typeof candidate.policy !== 'object') errors.push('Manifest policy is required');
    if (!candidate.assets || typeof candidate.assets !== 'object') errors.push('Manifest assets are required');
    if (!Array.isArray(candidate.slides)) errors.push('Manifest slides are required');
    if (errors.length > 0) return errors;

    const assets = candidate.assets as Readonly<Record<string, CarouselAsset>>;
    const slides = candidate.slides as readonly CarouselSlideDefinition[];
    const assetEntries = Object.entries(assets);
    const assetIds = new Set(assetEntries.map(([id]) => id));
    const slideIds = new Set<string>();
    const usedAssetIds = new Set<string>();

    if (assetEntries.length !== EXPECTED_CAROUSEL_ASSET_COUNT) {
        errors.push(`Manifest must contain ${EXPECTED_CAROUSEL_ASSET_COUNT} assets`);
    }
    if (slides.length !== EXPECTED_CAROUSEL_SLIDE_COUNT) {
        errors.push(`Manifest must contain ${EXPECTED_CAROUSEL_SLIDE_COUNT} slides`);
    }

    for (const [id, asset] of assetEntries) {
        if (asset.id !== id) errors.push(`Asset ${id} has a mismatched id`);
        if (!isSha256(asset.sourceSha256)) errors.push(`Asset ${id} has an invalid source hash`);
        if (!isCarouselVariant(asset.high)) errors.push(`Asset ${id} has an invalid high variant`);
        if (!isCarouselVariant(asset.low)) errors.push(`Asset ${id} has an invalid low variant`);
        if (asset.highPixelDiff !== null && asset.highPixelDiff !== 0) {
            errors.push(`Asset ${id} has an unsupported high pixel difference`);
        }
    }

    for (const slide of slides) {
        if (!slide.id || slideIds.has(slide.id)) errors.push(`Slide id ${slide.id} is invalid or duplicated`);
        slideIds.add(slide.id);
        if (!carouselAccentKeys.has(slide.accentKey)) errors.push(`Slide ${slide.id} has an invalid accent key`);
        if (!Array.isArray(slide.imageIds) || slide.imageIds.length === 0) {
            errors.push(`Slide ${slide.id} must contain at least one image`);
            continue;
        }
        for (const imageId of slide.imageIds) {
            if (!assetIds.has(imageId)) errors.push(`Slide ${slide.id} references unknown asset ${imageId}`);
            usedAssetIds.add(imageId);
        }
    }

    for (const assetId of assetIds) {
        if (!usedAssetIds.has(assetId)) errors.push(`Asset ${assetId} is unused`);
    }

    return errors;
}

export function validateCarouselAssetModules(
    value: CarouselManifest,
    modules: Readonly<Record<string, string>>,
): string[] {
    const expectedModuleKeys = new Set(
        Object.values(value.assets).flatMap((asset) => [`./assets/${asset.high.file}`, `./assets/${asset.low.file}`]),
    );
    const errors: string[] = [];

    for (const moduleKey of expectedModuleKeys) {
        if (typeof modules[moduleKey] !== 'string') errors.push(`Carousel asset module is missing: ${moduleKey}`);
    }
    for (const moduleKey of Object.keys(modules)) {
        if (!expectedModuleKeys.has(moduleKey)) errors.push(`Unknown carousel asset module: ${moduleKey}`);
    }
    return errors;
}

function resolveAssetUrl(file: string): string {
    const moduleKey = `./assets/${file}`;
    const resolvedUrl = assetUrlModules[moduleKey];
    if (typeof resolvedUrl !== 'string') throw new Error(`Carousel asset URL is missing for ${file}`);
    return resolvedUrl;
}

function resolveVariant(variant: CarouselImageVariant): RuntimeCarouselImageVariant {
    return Object.freeze({ ...variant, src: resolveAssetUrl(variant.file) });
}

const manifestErrors = [
    ...validateCarouselManifest(manifest),
    ...validateCarouselAssetModules(manifest, assetUrlModules),
];
if (manifestErrors.length > 0) throw new Error(`Invalid carousel manifest: ${manifestErrors.join('; ')}`);

export const carouselPolicy = Object.freeze(manifest.policy);

export const carouselAssets: Readonly<Record<string, RuntimeCarouselAsset>> = Object.freeze(
    Object.fromEntries(
        Object.entries(manifest.assets).map(([id, asset]) => [
            id,
            Object.freeze({
                ...asset,
                high: resolveVariant(asset.high),
                low: resolveVariant(asset.low),
            }),
        ]),
    ),
);

export const carouselSlides: readonly RuntimeCarouselSlide[] = Object.freeze(
    manifest.slides.map((slide) =>
        Object.freeze({
            id: slide.id,
            title: slide.title,
            eyebrow: slide.eyebrow,
            text: slide.text,
            accentKey: slide.accentKey,
            images: Object.freeze(slide.imageIds.map((imageId) => carouselAssets[imageId])),
        }),
    ),
);

export function getHighPreloadSlideIndices(
    activeIndex: number,
    totalSlides: number,
    radius: number,
): readonly number[] {
    const indices: number[] = [];
    for (let distance = 1; distance <= radius; distance += 1) {
        indices.push(
            positiveModulo(activeIndex - distance, totalSlides),
            positiveModulo(activeIndex + distance, totalSlides),
        );
    }
    return [...new Set(indices)];
}

export function positiveModulo(value: number, divisor: number): number {
    return ((value % divisor) + divisor) % divisor;
}

export function selectCarouselImageVariant(selection: CarouselVariantSelection): CarouselImageVariantName {
    if (!selection.isActive || selection.isHighFailed) return 'low';
    if (selection.isHighReady || selection.isInitialActive) return 'high';
    return 'low';
}

export function decodeCarouselImage(
    image: DecodableCarouselImage,
    onFulfilled: () => void,
    onRejected: () => void,
): void {
    image.decode().then(onFulfilled, onRejected);
}

export function getRenderedImageIds<T>(imageIds: readonly T[], isActive: boolean): readonly T[] {
    return isActive ? imageIds : imageIds.slice(0, 1);
}

export function getActiveMediaIndex(mediaTick: number, imageCount: number, reducedMotion: boolean): number {
    if (imageCount <= 1 || reducedMotion) return 0;
    return ((mediaTick % imageCount) + imageCount) % imageCount;
}
