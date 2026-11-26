import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_SLIDE_COUNT = 3;
const EXPECTED_ASSET_COUNT = 4;
const EXPECTED_VARIANT_COUNT = EXPECTED_ASSET_COUNT * 2;
const EXPECTED_CORNER_RGB = [3, 7, 10];
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const ACCENT_KEYS = new Set(['amber', 'blue', 'cyan', 'lime', 'mint', 'violet']);

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '..');
const carouselDirectory = join(repositoryRoot, 'docs/.vitepress/theme/carousel');
const assetDirectory = join(carouselDirectory, 'assets');
const manifestPath = join(carouselDirectory, 'carousel.manifest.json');
const distDirectory = join(repositoryRoot, 'docs/.vitepress/dist');
const localMasterDirectory = join(repositoryRoot, 'docs/marketing/masters/carousel');
const errors = [];

function assert(condition, message) {
    if (!condition) errors.push(message);
}

function isPositiveInteger(value) {
    return Number.isInteger(value) && value > 0;
}

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

function listFilesRecursively(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        return entry.isDirectory() ? listFilesRecursively(path) : [path];
    });
}

function validateVariant(assetId, variantName, variant, knownFiles) {
    const label = `${assetId}.${variantName}`;
    assert(variant && typeof variant === 'object', `${label} must be an object`);
    if (!variant || typeof variant !== 'object') return;

    assert(typeof variant.file === 'string', `${label}.file must be a string`);
    assert(isPositiveInteger(variant.width), `${label}.width must be a positive integer`);
    assert(isPositiveInteger(variant.height), `${label}.height must be a positive integer`);
    assert(isPositiveInteger(variant.bytes), `${label}.bytes must be a positive integer`);
    assert(SHA256_PATTERN.test(variant.sha256), `${label}.sha256 must be a SHA-256 hash`);
    if (typeof variant.file !== 'string') return;

    assert(extname(variant.file) === '.webp', `${label} must reference WebP`);
    assert(basename(variant.file) === variant.file, `${label}.file must not contain a path`);
    assert(!knownFiles.has(variant.file), `Duplicate carousel file: ${variant.file}`);
    knownFiles.add(variant.file);

    const filePath = join(assetDirectory, variant.file);
    assert(existsSync(filePath), `Missing carousel file: ${variant.file}`);
    if (!existsSync(filePath)) return;

    const file = readFileSync(filePath);
    assert(statSync(filePath).size === variant.bytes, `${label}.bytes does not match the file`);
    assert(sha256(file) === variant.sha256, `${label}.sha256 does not match the file`);
}

function calculateInitialBytes(manifest) {
    return manifest.slides.reduce((total, slide, index) => {
        const asset = manifest.assets[slide.imageIds[0]];
        return total + (index === 0 ? asset.high.bytes : asset.low.bytes);
    }, 0);
}

function calculateActiveStateBytes(manifest, activeIndex) {
    const files = new Map();
    const totalSlides = manifest.slides.length;
    const activeSlide = manifest.slides[activeIndex];

    for (const [index, slide] of manifest.slides.entries()) {
        const assetId = slide.imageIds[0];
        const variantName = index === activeIndex ? 'high' : 'low';
        files.set(`${assetId}.${variantName}`, manifest.assets[assetId][variantName].bytes);
    }
    for (const assetId of activeSlide.imageIds) {
        files.set(`${assetId}.high`, manifest.assets[assetId].high.bytes);
    }
    for (let distance = 1; distance <= manifest.policy.adjacentHighPreloadRadius; distance += 1) {
        for (const index of [
            (activeIndex - distance + totalSlides) % totalSlides,
            (activeIndex + distance) % totalSlides,
        ]) {
            const assetId = manifest.slides[index].imageIds[0];
            files.set(`${assetId}.high`, manifest.assets[assetId].high.bytes);
        }
    }
    return [...files.values()].reduce((total, bytes) => total + bytes, 0);
}

function calculateDecodedWorkingSetBytes(manifest, activeIndex) {
    const activeSlide = manifest.slides[activeIndex];
    const renderedBytes = manifest.slides.reduce((total, slide, index) => {
        if (index === activeIndex) {
            return (
                total +
                slide.imageIds.reduce((slideTotal, assetId) => {
                    const variant = manifest.assets[assetId].high;
                    return slideTotal + variant.width * variant.height * 4;
                }, 0)
            );
        }
        const variant = manifest.assets[slide.imageIds[0]].low;
        return total + variant.width * variant.height * 4;
    }, 0);
    const totalSlides = manifest.slides.length;
    let adjacentPreloadBytes = 0;
    for (let distance = 1; distance <= manifest.policy.adjacentHighPreloadRadius; distance += 1) {
        for (const index of [
            (activeIndex - distance + totalSlides) % totalSlides,
            (activeIndex + distance) % totalSlides,
        ]) {
            const assetId = manifest.slides[index].imageIds[0];
            const variant = manifest.assets[assetId].high;
            adjacentPreloadBytes += variant.width * variant.height * 4;
        }
    }
    return renderedBytes + adjacentPreloadBytes;
}

function validateDist(manifest) {
    assert(existsSync(distDirectory), 'VitePress dist directory is missing');
    if (!existsSync(distDirectory)) return;

    const distFiles = listFilesRecursively(distDirectory);
    const headersPath = join(distDirectory, '_headers');
    assert(existsSync(headersPath), 'Dist is missing Cloudflare _headers');
    if (existsSync(headersPath)) {
        const headers = readFileSync(headersPath, 'utf8');
        assert(headers.includes('/assets/*'), 'Cloudflare headers must target hashed assets');
        assert(headers.includes('max-age=31536000, immutable'), 'Cloudflare assets must use immutable caching');
        assert(
            !/^\/\*\r?\n\s+Cache-Control: public, max-age=31536000, immutable$/m.test(headers),
            'HTML must not use immutable caching',
        );
    }
    const distWebP = distFiles.filter((file) => extname(file) === '.webp');
    assert(distWebP.length === EXPECTED_VARIANT_COUNT, `Dist must contain ${EXPECTED_VARIANT_COUNT} WebP files`);

    const distNames = distWebP.map((file) => basename(file));
    for (const asset of Object.values(manifest.assets)) {
        for (const variant of [asset.high, asset.low]) {
            const stem = variant.file.slice(0, -'.webp'.length);
            assert(
                distNames.some((name) => name.startsWith(`${stem}.`) && name.endsWith('.webp')),
                `Dist is missing a hashed asset for ${variant.file}`,
            );
        }
    }

    const legacyPngPattern = /\/(?:carousel|carousel-clean)\/.*\.png$/;
    assert(
        !distFiles.some((file) => legacyPngPattern.test(file.replaceAll('\\', '/'))),
        'Dist contains a legacy carousel PNG',
    );
}

function validateLocalMasters(manifest) {
    if (!existsSync(localMasterDirectory)) return;

    const expectedMasterFiles = new Set(Object.keys(manifest.assets).map((assetId) => `${assetId}.png`));
    const masterFiles = readdirSync(localMasterDirectory).filter((file) =>
        statSync(join(localMasterDirectory, file)).isFile(),
    );
    assert(
        masterFiles.length === EXPECTED_ASSET_COUNT,
        `Local master directory must contain ${EXPECTED_ASSET_COUNT} files`,
    );
    for (const masterFile of masterFiles) {
        assert(expectedMasterFiles.has(masterFile), `Unknown local carousel master: ${masterFile}`);
    }
    for (const [assetId, asset] of Object.entries(manifest.assets)) {
        const masterPath = join(localMasterDirectory, `${assetId}.png`);
        assert(existsSync(masterPath), `Missing local carousel master: ${assetId}.png`);
        if (existsSync(masterPath)) {
            assert(
                sha256(readFileSync(masterPath)) === asset.sourceSha256,
                `${assetId} source hash does not match its local master`,
            );
        }
    }
}

const manifestSource = readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestSource);
const assetEntries = Object.entries(manifest.assets ?? {});
const slides = Array.isArray(manifest.slides) ? manifest.slides : [];
const assetIds = new Set(assetEntries.map(([assetId]) => assetId));
const usedAssetIds = new Set();
const slideIds = new Set();
const knownFiles = new Set();

assert(manifest.policy?.adjacentHighPreloadRadius === 1, 'Adjacent high preload radius must be 1');
assert(isPositiveInteger(manifest.policy?.mediaRotationIntervalMs), 'Media rotation interval must be positive');
assert(
    JSON.stringify(manifest.policy?.cornerRgb) === JSON.stringify(EXPECTED_CORNER_RGB),
    `Corner RGB must be ${JSON.stringify(EXPECTED_CORNER_RGB)}`,
);
assert(assetEntries.length === EXPECTED_ASSET_COUNT, `Manifest must contain ${EXPECTED_ASSET_COUNT} assets`);
assert(slides.length === EXPECTED_SLIDE_COUNT, `Manifest must contain ${EXPECTED_SLIDE_COUNT} slides`);
assert(!manifestSource.includes('.png'), 'Manifest must not reference PNG files');
assert(!/\/(?:carousel|carousel-clean)\//.test(manifestSource), 'Manifest must not reference legacy carousel URLs');

for (const [assetId, asset] of assetEntries) {
    assert(asset?.id === assetId, `Asset ${assetId} has a mismatched id`);
    assert(SHA256_PATTERN.test(asset?.sourceSha256), `Asset ${assetId} has an invalid source hash`);
    assert(asset?.highPixelDiff === 0, `Asset ${assetId} has an invalid high pixel difference`);
    validateVariant(assetId, 'high', asset?.high, knownFiles);
    validateVariant(assetId, 'low', asset?.low, knownFiles);
}

for (const slide of slides) {
    assert(typeof slide.id === 'string' && slide.id.length > 0, 'Every slide must have an id');
    assert(!slideIds.has(slide.id), `Duplicate slide id: ${slide.id}`);
    slideIds.add(slide.id);
    assert(typeof slide.title === 'string' && slide.title.length > 0, `Slide ${slide.id} must have a title`);
    assert(typeof slide.eyebrow === 'string' && slide.eyebrow.length > 0, `Slide ${slide.id} must have an eyebrow`);
    assert(typeof slide.text === 'string' && slide.text.length > 0, `Slide ${slide.id} must have text`);
    assert(ACCENT_KEYS.has(slide.accentKey), `Slide ${slide.id} has an invalid accent key`);
    assert(Array.isArray(slide.imageIds) && slide.imageIds.length > 0, `Slide ${slide.id} has no images`);
    for (const assetId of Array.isArray(slide.imageIds) ? slide.imageIds : []) {
        assert(assetIds.has(assetId), `Slide ${slide.id} references unknown asset ${assetId}`);
        usedAssetIds.add(assetId);
    }
}

for (const assetId of assetIds) assert(usedAssetIds.has(assetId), `Unused carousel asset: ${assetId}`);

const productionFiles = readdirSync(assetDirectory).filter((file) => statSync(join(assetDirectory, file)).isFile());
assert(
    productionFiles.length === EXPECTED_VARIANT_COUNT,
    `Asset directory must contain ${EXPECTED_VARIANT_COUNT} files`,
);
assert(
    productionFiles.every((file) => extname(file) === '.webp'),
    'Asset directory contains a non-WebP file',
);
for (const file of productionFiles) assert(knownFiles.has(file), `Unknown production carousel file: ${file}`);

const budgets = manifest.policy?.budgets ?? {};
const highTotal = assetEntries.reduce((total, [, asset]) => total + asset.high.bytes, 0);
const lowTotal = assetEntries.reduce((total, [, asset]) => total + asset.low.bytes, 0);
assert(highTotal <= budgets.maxHighTotalBytes, 'High variants exceed the total budget');
assert(lowTotal <= budgets.maxLowTotalBytes, 'Low variants exceed the total budget');
assert(highTotal + lowTotal <= budgets.maxFullCarouselBytes, 'All variants exceed the full-carousel budget');
for (const [assetId, asset] of assetEntries) {
    assert(asset.high.bytes <= budgets.maxSingleHighBytes, `${assetId}.high exceeds the single-file budget`);
    assert(asset.low.bytes <= budgets.maxSingleLowBytes, `${assetId}.low exceeds the single-file budget`);
}

assert(calculateInitialBytes(manifest) <= budgets.maxInitialBytes, 'Initial carousel state exceeds its budget');
for (const activeIndex of slides.keys()) {
    assert(
        calculateActiveStateBytes(manifest, activeIndex) <= budgets.maxActiveStateBytes,
        `Active state ${slides[activeIndex].id} exceeds its transfer budget`,
    );
    assert(
        calculateDecodedWorkingSetBytes(manifest, activeIndex) <= budgets.maxDecodedWorkingSetBytes,
        `Active state ${slides[activeIndex].id} exceeds its decoded-memory budget`,
    );
}

if (process.argv.includes('--dist')) validateDist(manifest);
validateLocalMasters(manifest);

if (errors.length > 0) {
    console.error(errors.map((error) => `- ${error}`).join('\n'));
    process.exitCode = 1;
} else {
    console.log(
        `Verified ${slides.length} slides, ${assetEntries.length} assets, ${knownFiles.size} WebP files, ${highTotal + lowTotal} bytes.`,
    );
}
