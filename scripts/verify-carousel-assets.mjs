import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The home page has no product carousel: its screenshots must not come back without a review. */
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const carouselDirectory = join(repositoryRoot, 'docs/.vitepress/theme/carousel');
const distDirectory = join(repositoryRoot, 'docs/.vitepress/dist');
const errors = [];

function assert(condition, message) {
    if (!condition) errors.push(message);
}

function listFilesRecursively(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        return entry.isDirectory() ? listFilesRecursively(path) : [path];
    });
}

function validateDist() {
    assert(existsSync(distDirectory), 'VitePress dist directory is missing');
    if (!existsSync(distDirectory)) return;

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

    const distFiles = listFilesRecursively(distDirectory).map((file) =>
        relative(distDirectory, file).replaceAll('\\', '/'),
    );
    const carouselFiles = distFiles.filter(
        (file) => extname(file) === '.webp' || /(?:^|\/)(?:carousel|carousel-clean)\//.test(file),
    );
    assert(carouselFiles.length === 0, `Dist contains carousel images: ${carouselFiles.join(', ')}`);
}

assert(!existsSync(carouselDirectory), 'docs/.vitepress/theme/carousel must not exist');
if (process.argv.includes('--dist')) validateDist();

if (errors.length > 0) {
    console.error(errors.map((error) => `- ${error}`).join('\n'));
    process.exitCode = 1;
} else {
    console.log('Verified that the documentation ships no carousel.');
}
