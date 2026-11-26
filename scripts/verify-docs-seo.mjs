import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(projectRoot, 'docs/.vitepress/dist');
/** Built pages that are not content: kept out of search results (see UNLISTED_PATHS in docs/.vitepress/seo.ts). */
const UNLISTED_FILES = new Set(['404.html', 'wc.html']);

async function findHtmlFiles(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const nestedFiles = await Promise.all(
        entries.map((entry) => {
            const entryPath = path.join(directory, entry.name);
            return entry.isDirectory() ? findHtmlFiles(entryPath) : Promise.resolve([entryPath]);
        }),
    );
    return nestedFiles.flat().filter((file) => file.endsWith('.html'));
}

function addError(errors, condition, message) {
    if (!condition) errors.push(message);
}

function assertSingleElement(document, selector, file, errors) {
    const elements = [...document.querySelectorAll(selector)];
    addError(errors, elements.length === 1, `${file}: expected one ${selector}, found ${elements.length}`);
    return elements[0];
}

function isCleanCanonical(url) {
    const parsed = new URL(url);
    return (
        parsed.origin === siteOrigin &&
        !parsed.pathname.endsWith('.html') &&
        (parsed.pathname === '/' || !parsed.pathname.endsWith('/')) &&
        parsed.search === '' &&
        parsed.hash === ''
    );
}

function findDuplicates(values) {
    const counts = new Map();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts.entries()].filter(([, count]) => count > 1).map(([value]) => value);
}

function canonicalPathFromHtml(relativeFile) {
    if (relativeFile === 'index.html') return '/';
    return `/${relativeFile.replace(/\/index\.html$/, '').replace(/\.html$/, '')}`;
}

const errors = [];
const htmlFiles = await findHtmlFiles(outputRoot);
const homepageHtml = await readFile(path.join(outputRoot, 'index.html'), 'utf8');
const homepageDocument = new JSDOM(homepageHtml).window.document;
const homepageCanonical = homepageDocument.querySelector('link[rel="canonical"]')?.getAttribute('href');
const socialImage = homepageDocument.querySelector('meta[property="og:image"]')?.getAttribute('content');
const siteName = homepageDocument.querySelector('meta[property="og:site_name"]')?.getAttribute('content');
if (!homepageCanonical || !socialImage || !siteName)
    throw new Error('Homepage SEO policy is missing from the production build.');
const siteOrigin = new URL(homepageCanonical).origin;
const socialImageUrl = new URL(socialImage);
const expectedRobots = ['User-agent: *', 'Allow: /', '', `Sitemap: ${siteOrigin}/sitemap.xml`, ''].join('\n');
const indexablePages = [];
const internalLinks = [];

for (const htmlFile of htmlFiles) {
    const relativeFile = path.relative(outputRoot, htmlFile);
    const html = await readFile(htmlFile, 'utf8');
    const document = new JSDOM(html).window.document;
    const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '';
    if (UNLISTED_FILES.has(relativeFile)) {
        addError(errors, robots === 'noindex,nofollow', `${relativeFile}: missing noindex,nofollow`);
        addError(
            errors,
            document.querySelector('link[rel="canonical"]') === null,
            `${relativeFile}: canonical must be absent`,
        );
        continue;
    }

    addError(errors, robots !== 'noindex' && !robots.startsWith('noindex,'), `${relativeFile}: unexpectedly noindexed`);
    const title = assertSingleElement(document, 'title', relativeFile, errors)?.textContent?.trim() ?? '';
    const description =
        assertSingleElement(document, 'meta[name="description"]', relativeFile, errors)
            ?.getAttribute('content')
            ?.trim() ?? '';
    const canonical =
        assertSingleElement(document, 'link[rel="canonical"]', relativeFile, errors)?.getAttribute('href') ?? '';
    const heading = assertSingleElement(document, 'h1', relativeFile, errors);
    const ogTitle = assertSingleElement(document, 'meta[property="og:title"]', relativeFile, errors)?.getAttribute(
        'content',
    );
    const ogDescription = assertSingleElement(
        document,
        'meta[property="og:description"]',
        relativeFile,
        errors,
    )?.getAttribute('content');
    const ogUrl = assertSingleElement(document, 'meta[property="og:url"]', relativeFile, errors)?.getAttribute(
        'content',
    );
    const ogImage = assertSingleElement(document, 'meta[property="og:image"]', relativeFile, errors)?.getAttribute(
        'content',
    );
    const ogType = assertSingleElement(document, 'meta[property="og:type"]', relativeFile, errors)?.getAttribute(
        'content',
    );
    const ogSiteName = assertSingleElement(
        document,
        'meta[property="og:site_name"]',
        relativeFile,
        errors,
    )?.getAttribute('content');
    const twitterCard = assertSingleElement(document, 'meta[name="twitter:card"]', relativeFile, errors)?.getAttribute(
        'content',
    );
    const twitterTitle = assertSingleElement(
        document,
        'meta[name="twitter:title"]',
        relativeFile,
        errors,
    )?.getAttribute('content');
    const twitterDescription = assertSingleElement(
        document,
        'meta[name="twitter:description"]',
        relativeFile,
        errors,
    )?.getAttribute('content');
    const twitterImage = assertSingleElement(
        document,
        'meta[name="twitter:image"]',
        relativeFile,
        errors,
    )?.getAttribute('content');
    const structuredData =
        assertSingleElement(document, 'script[type="application/ld+json"]', relativeFile, errors)?.textContent ?? '';
    const expectedCanonical = `${siteOrigin}${canonicalPathFromHtml(relativeFile)}`;
    const expectedOgType = relativeFile === 'index.html' ? 'website' : 'article';

    addError(errors, title.length > 0, `${relativeFile}: title is empty`);
    addError(errors, description.length > 0, `${relativeFile}: description is empty`);
    addError(errors, heading !== undefined, `${relativeFile}: h1 is missing`);
    addError(errors, isCleanCanonical(canonical), `${relativeFile}: invalid canonical ${canonical}`);
    addError(errors, canonical === expectedCanonical, `${relativeFile}: canonical does not match its output path`);
    addError(errors, ogTitle === title, `${relativeFile}: og:title does not match title`);
    addError(errors, ogDescription === description, `${relativeFile}: og:description does not match description`);
    addError(errors, ogUrl === canonical, `${relativeFile}: og:url does not match canonical`);
    addError(errors, ogImage === socialImage, `${relativeFile}: og:image does not match the site policy`);
    addError(errors, ogType === expectedOgType, `${relativeFile}: invalid og:type`);
    addError(errors, ogSiteName === siteName, `${relativeFile}: invalid og:site_name`);
    addError(errors, twitterCard === 'summary_large_image', `${relativeFile}: invalid twitter:card`);
    addError(errors, twitterTitle === title, `${relativeFile}: twitter:title does not match title`);
    addError(
        errors,
        twitterDescription === description,
        `${relativeFile}: twitter:description does not match description`,
    );
    addError(errors, twitterImage === socialImage, `${relativeFile}: twitter:image does not match og:image`);

    const parsedStructuredData = JSON.parse(structuredData);
    const expectedSchemaType = canonical === `${siteOrigin}/` ? 'WebSite' : 'BreadcrumbList';
    addError(
        errors,
        parsedStructuredData['@type'] === expectedSchemaType,
        `${relativeFile}: expected ${expectedSchemaType} structured data`,
    );

    indexablePages.push({ canonical, description, relativeFile, title });
    for (const anchor of document.querySelectorAll('a[href]')) {
        const href = anchor.getAttribute('href');
        if (!href || href.startsWith('#')) continue;
        const target = new URL(href, canonical);
        if (target.origin === siteOrigin) internalLinks.push({ href, relativeFile, target });
    }
}

const canonicalUrls = indexablePages.map((page) => page.canonical);
const canonicalSet = new Set(canonicalUrls);
for (const page of indexablePages) {
    addError(errors, !page.relativeFile.startsWith('internal/'), `${page.relativeFile}: internal page was built`);
}
for (const duplicate of findDuplicates(canonicalUrls)) errors.push(`Duplicate canonical: ${duplicate}`);
for (const duplicate of findDuplicates(indexablePages.map((page) => page.title)))
    errors.push(`Duplicate title: ${duplicate}`);
for (const duplicate of findDuplicates(indexablePages.map((page) => page.description))) {
    errors.push(`Duplicate description: ${duplicate}`);
}

for (const { href, relativeFile, target } of internalLinks) {
    addError(errors, !target.pathname.endsWith('.html'), `${relativeFile}: internal link contains .html: ${href}`);
    addError(
        errors,
        target.pathname === '/' || !target.pathname.endsWith('/'),
        `${relativeFile}: internal link has a trailing slash: ${href}`,
    );
    addError(
        errors,
        canonicalSet.has(`${target.origin}${target.pathname}`),
        `${relativeFile}: broken internal link: ${href}`,
    );
}

const sitemapXml = await readFile(path.join(outputRoot, 'sitemap.xml'), 'utf8');
const sitemapDocument = new JSDOM(sitemapXml, { contentType: 'text/xml' }).window.document;
const sitemapUrls = [...sitemapDocument.querySelectorAll('loc')].map((element) => element.textContent?.trim() ?? '');
addError(errors, sitemapDocument.querySelector('parsererror') === null, 'sitemap.xml is invalid XML');
addError(errors, new Set(sitemapUrls).size === sitemapUrls.length, 'sitemap.xml contains duplicate URLs');
addError(errors, sitemapUrls.every(isCleanCanonical), 'sitemap.xml contains a non-canonical URL');
addError(
    errors,
    JSON.stringify([...sitemapUrls].sort()) === JSON.stringify([...canonicalSet].sort()),
    'sitemap.xml does not match the indexable canonical page set',
);

const robots = await readFile(path.join(outputRoot, 'robots.txt'), 'utf8');
addError(errors, robots === expectedRobots, 'robots.txt does not match the expected policy');

addError(errors, socialImageUrl.origin === siteOrigin, 'Social preview must use the canonical site origin');
const socialPreview = await stat(path.join(outputRoot, socialImageUrl.pathname.replace(/^\/+/, '')));
addError(errors, socialPreview.isFile() && socialPreview.size > 0, 'Social preview is missing or empty');

if (errors.length > 0) {
    throw new Error(`Docs SEO verification failed:\n${errors.map((error) => `- ${error}`).join('\n')}`);
}

console.log(`Verified SEO metadata and links for ${indexablePages.length} indexable documentation pages.`);
