/**
 * The typeface is decided in one place.
 *
 * Before this, weights were written wherever text was rendered — `650` here, an inline
 * `fontWeight: 700` there, a second size scale on every screen that was not Home — so "what is
 * this product set in" was answered a hundred times over, and the same value rendered differently
 * in two places. `tokens.css` now names the faces, exposes roles, and nothing else may name a
 * typeface or pick a weight at all. These tests fail the moment that stops being true.
 *
 * The mobile app enforces the same contract in `src/theme/__tests__/font-source.test.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
// Several checks sweep the whole source tree; reading each file once keeps this cheap enough to
// sit alongside the rest of the suite.
const fileCache = new Map<string, string>();
const read = (file: string): string => {
    const cached = fileCache.get(file);
    if (cached !== undefined) return cached;
    const contents = readFileSync(resolve(root, file), 'utf8');
    fileCache.set(file, contents);
    return contents;
};

const TOKENS_FILE = 'src/ui/styles/tokens.css';
const tokensCss = read(TOKENS_FILE);
const globalCss = read('src/ui/styles/global.css');
const resetCss = read('src/ui/styles/reset.css');
const utilitiesCss = read('src/ui/styles/utilities.css');

const standaloneHtmlFiles = [
    'src/ui/webauthn/index.html',
    'src/ui/vault-scan/index.html',
    'src/ui/ledger-auth/index.html',
    'src/ui/operation-details/index.html',
];

/** The root font size a browser starts from, which the wallet deliberately leaves alone. */
const BROWSER_DEFAULT_PX = 16;

const ROLES = ['address', 'amount', 'body', 'code', 'display', 'medium'];
const UI_ROLES = ['body', 'display', 'medium'];
const MONO_ROLES = ['address', 'amount', 'code'];

/** Every file that can render text, so a stray weight cannot hide in one of them. */
const sourceFiles = (dir: string): string[] =>
    readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return ['.css', '.html', '.ts', '.tsx'].includes(extname(entry.name)) ? [full] : [];
    });

const filesOutsideTokens = sourceFiles('src').filter((file) => relative(root, resolve(root, file)) !== TOKENS_FILE);

const declared = (pattern: RegExp) => [...tokensCss.matchAll(pattern)];

describe('typography tokens', () => {
    it("loads one web font, TAO's logo on the tau alone: the rest is set in the system stack, as on taoswap.org", () => {
        const fontFaces = tokensCss.match(/@font-face\s*{[^}]*}/g) ?? [];

        expect(tokensCss).not.toMatch(/@import/);
        expect(fontFaces).toHaveLength(1);
        expect(fontFaces[0]).toMatch(/font-family:\s*'TaoSymbols';/);
        // `text-transform: uppercase` turns the first into the second.
        expect(fontFaces[0]).toMatch(/unicode-range:\s*U\+03C4, U\+03A4;/);
    });

    it("draws TAO's symbol with that font in every text", () => {
        for (const face of ['ui', 'mono']) expect(tokensCss).toMatch(new RegExp(`--font-${face}:\\s*'TaoSymbols',`));
        // Chrome sets a family of its own on the body of an extension page.
        expect(/body\s*{[^}]*}/s.exec(resetCss)?.[0] ?? '').toMatch(/font-family:\s*var\(--font\);/);
    });

    it('names a typeface only in the token file', () => {
        // A typeface named a second time is a second source of truth waiting to drift.
        const offenders = filesOutsideTokens.filter((file) => /Onest|JetBrains Mono|Inter Variable/.test(read(file)));

        expect(offenders).toEqual([]);
    });

    it('keeps cross-platform language fallbacks in the UI font stack', () => {
        for (const fallback of [
            'Noto Sans',
            'Liberation Sans',
            'PingFang SC',
            'Hiragino Sans GB',
            'Microsoft YaHei',
            'Apple SD Gothic Neo',
            'Malgun Gothic',
        ]) {
            expect(tokensCss).toContain(fallback);
        }
    });

    it('offers roles rather than typefaces', () => {
        // A role says what the text is for. Asking for "mono" or "600" says which typeface and
        // which weight, which is the coupling that made the interface impossible to reset.
        const faces = declared(/--role-([a-z]+)-face:/g).map((m) => m[1]);
        const weights = declared(/--role-([a-z]+)-weight:/g).map((m) => m[1]);

        expect(faces.sort()).toEqual(ROLES);
        expect(weights.sort()).toEqual(ROLES);
    });

    it('binds each role to its single canonical weight', () => {
        const weights = Object.fromEntries(declared(/--role-([a-z]+)-weight: (\d+);/g).map((m) => [m[1], m[2]]));

        expect(weights).toEqual({
            display: '600',
            body: '400',
            medium: '500',
            address: '400',
            amount: '500',
            code: '400',
        });
    });

    it('keeps medium as the strongest body emphasis role without semibold aliases', () => {
        const weights = Object.fromEntries(
            declared(/--role-([a-z]+)-weight: (\d+);/g).map((m) => [m[1], Number(m[2])]),
        );
        const productionTypographyAliases = sourceFiles('src/ui').filter((file) =>
            /(?:role|font)-semibold/.test(read(file)),
        );

        expect(Math.max(...['body', 'medium'].map((role) => weights[role]))).toBe(500);
        expect(productionTypographyAliases).toEqual([]);
    });

    it('keeps primary UI text on the canonical readable role without fixing its size or colour', () => {
        expect(utilitiesCss).toMatch(
            /\.u-role-primary\s*{[^}]*font-family:\s*var\(--role-body-face\);[^}]*font-weight:\s*var\(--role-body-weight\);/s,
        );
        expect(/\.u-role-primary\s*{[^}]*}/s.exec(utilitiesCss)?.[0] ?? '').not.toMatch(/font-size:|color:/);
        expect(utilitiesCss).not.toMatch(/\.u-role-body\s*{/);
    });

    it('keeps the interface off the monospace face', () => {
        // Monospace is for addresses, seed words and figures that line up — not for reading.
        const faces = Object.fromEntries(
            declared(/--role-([a-z]+)-face: var\((--font-[a-z]+)\);/g).map((m) => [m[1], m[2]]),
        );

        for (const role of UI_ROLES) expect(faces[role]).toBe('--font-ui');
        for (const role of MONO_ROLES) expect(faces[role]).toBe('--font-mono');
    });

    it('never writes a weight outside the roles', () => {
        // `font-weight: 650` and an inline `fontWeight: 700` are how the same text ended up
        // rendering two ways. A rule that wants heavier text takes a different role.
        const offenders = filesOutsideTokens.filter((file) => /font-?[wW]eight:\s*['"]?\d/.test(read(file)));

        expect(offenders).toEqual([]);

        const rolesOnly = [...`${globalCss}${utilitiesCss}`.matchAll(/font-weight:\s*([^;]+);/g)].map((m) =>
            m[1].trim(),
        );
        for (const value of rolesOnly) {
            expect(value).toMatch(/^(inherit|var\(--role-[a-z]+-weight\))$/);
        }
    });

    it('never names a font family outside the roles', () => {
        const families = [...`${globalCss}${utilitiesCss}`.matchAll(/font-family:\s*([^;]+);/g)].map((m) =>
            m[1].trim(),
        );

        expect(families.length).toBeGreaterThan(0);
        for (const value of families) {
            expect(value).toMatch(/^(inherit|var\(--font\)|var\(--role-[a-z]+-face\))$/);
        }
    });

    it('holds one size scale, with 13px as the accessibility floor', () => {
        const rem = Object.fromEntries(
            declared(/--fs-(xs|sm|base|md|lg|xl|xxl|xxxl): ([\d.]+)rem;/g).map((m) => [m[1], Number(m[2])]),
        );
        const px = Object.fromEntries(Object.entries(rem).map(([name, value]) => [name, value * BROWSER_DEFAULT_PX]));

        expect(px).toEqual({ xs: 13, sm: 14, base: 15, md: 17, lg: 19, xl: 21, xxl: 24, xxxl: 32 });
        expect(Math.min(...Object.values(px))).toBe(13);

        // Role-bounded sizes sit below the body-text floor by decision. Badge typography is
        // restricted to selectors whose semantic name contains "badge"; account badges compact
        // through one component token in popup mode. Supporting text is the reusable dense metadata
        // role. Dense segmented text has one staking consumer.
        const badge = declared(/--fs-badge: ([\d.]+)rem;/g)[0];
        expect(badge).toBeDefined();
        expect(Number(badge[1]) * BROWSER_DEFAULT_PX).toBe(9.6);
        const badgeRules = [...globalCss.matchAll(/([^{}]+)\{[^{}]*font-size:\s*var\(--fs-badge\);[^{}]*}/g)];
        expect(badgeRules.length).toBeGreaterThan(0);
        for (const rule of badgeRules) expect(rule[1]).toContain('badge');

        expect(tokensCss).toMatch(/--fs-account-badge:\s*var\(--fs-badge\);/);
        expect(tokensCss).toMatch(/:root\[data-ui-mode='popup'\]\s*{[^}]*--fs-account-badge:\s*0\.5rem;/s);
        expect(globalCss).toMatch(/\.badge-block\s*{[^}]*font-size:\s*var\(--fs-account-badge\);/s);
        expect([...globalCss.matchAll(/var\(--fs-account-badge\)/g)]).toHaveLength(1);

        const supporting = declared(/--fs-supporting: ([\d.]+)rem;/g)[0];
        expect(supporting).toBeDefined();
        expect(Number(supporting[1]) * BROWSER_DEFAULT_PX).toBe(11);

        const dense = declared(/--fs-segment-dense: ([\d.]+)rem;/g)[0];
        expect(dense).toBeDefined();
        expect(Number(dense[1]) * BROWSER_DEFAULT_PX).toBe(9.375);
        expect([...globalCss.matchAll(/var\(--fs-segment-dense\)/g)]).toHaveLength(1);
        expect(globalCss).toMatch(
            /\.staking-execution-mode \.segmented__option\s*{[^}]*font-size:\s*var\(--fs-segment-dense\);/s,
        );

        // A screen that redefines the scale is a second scale; there is only one.
        expect(globalCss).not.toMatch(/--fs-[a-z]+:/);
    });

    it('holds three line-height multipliers', () => {
        const lineHeights = Object.fromEntries(declared(/--lh-([a-z]+): ([\d.]+);/g).map((m) => [m[1], m[2]]));

        expect(lineHeights).toEqual({ tight: '1.2', normal: '1.4', relaxed: '1.6' });
    });

    it('starts the document on the scale rather than beside it', () => {
        // The reset used to set 1.5, which is none of the three multipliers, so every element that
        // did not opt into a class rendered at a line height the system does not define.
        expect(resetCss).toMatch(/font-size:\s*var\(--fs-base\);/);
        expect(resetCss).toMatch(/line-height:\s*var\(--lh-normal\);/);
        expect(resetCss).not.toMatch(/line-height:\s*[\d.]+;/);
    });

    it('leaves the root font size to the reader', () => {
        // A font size on `html` would make the rem scale relative to itself, which both undoes the
        // reader's browser setting and renders every token a few percent small.
        const htmlRule = /html\s*{[^}]*}/s.exec(resetCss)?.[0] ?? '';
        expect(htmlRule).not.toMatch(/font-size:/);
        expect(/body\s*{[^}]*}/s.exec(resetCss)?.[0] ?? '').toMatch(/font-size:\s*var\(--fs-base\);/);
        // Nothing may reintroduce an absolute size that the reader's setting cannot move.
        expect(tokensCss).not.toMatch(/--fs-[a-z-]+:\s*[\d.]+px;/);
    });

    it('composes every named style from a role, a size and a line height', () => {
        const styles = Object.fromEntries(declared(/--type-([a-z1-3-]+): ([^;]+);/g).map((m) => [m[1], m[2]]));

        expect(Object.keys(styles).sort()).toEqual([
            'address',
            'body',
            'body-large',
            'caption',
            'code',
            'h1',
            'h2',
            'h3',
            'label',
            'page-title',
        ]);
        for (const value of Object.values(styles)) {
            expect(value).toMatch(
                /^var\(--role-[a-z]+-weight\) var\(--fs-[a-z]+\) \/ var\(--lh-[a-z]+\) var\(--role-[a-z]+-face\)$/,
            );
        }
    });

    it('sets headings tight, and the page title with them', () => {
        const styles = Object.fromEntries(declared(/--type-([a-z1-3-]+): ([^;]+);/g).map((m) => [m[1], m[2]]));

        for (const heading of ['h1', 'h2', 'h3', 'page-title']) expect(styles[heading]).toContain('var(--lh-tight)');
        for (const text of ['body', 'body-large', 'caption', 'code', 'label', 'address']) {
            expect(styles[text]).toContain('var(--lh-normal)');
        }
        expect(globalCss).toMatch(/\.screen-header__title\s*{[^}]*font:\s*var\(--type-page-title\);/s);
    });

    it('sizes the page title at the 14px Taoswap headers use', () => {
        // The h2 the title briefly used stood at 17.16px and read as a banner across a 42px header.
        const styles = Object.fromEntries(declared(/--type-([a-z1-3-]+): ([^;]+);/g).map((m) => [m[1], m[2]]));

        expect(styles['page-title']).toContain('var(--fs-sm)');
        expect(styles['page-title']).toContain('var(--role-display-face)');
    });

    it('never lets a monospace class and a UI role fight over the weight', () => {
        // `.mono` and `.font-mono` carry the address role, weight included, and they are written
        // after the utilities, so at equal specificity they win. Markup that asks for both renders
        // a weight nobody chose: `u-role-medium font-mono` computes to 400, not 500.
        // One class list at a time: a ternary that picks between two lists is not a conflict.
        const classList = /['"`]([a-z0-9$&#{}?:. _-]*)['"`]/gi;
        const monoClass = /(?:^|\s)(?:mono|font-mono)(?:\s|$)/;
        const roleWeightClass = /(?:^|\s)u-role-(?:display|medium|primary)(?:\s|$)/;

        const offenders = filesOutsideTokens
            .filter((file) => file.endsWith('.tsx'))
            .flatMap((file) =>
                [...read(file).matchAll(classList)]
                    .map((match) => match[1])
                    .filter((list) => monoClass.test(list) && roleWeightClass.test(list))
                    .map((list) => `${file}: ${list}`),
            );

        expect(offenders).toEqual([]);
    });

    it('exposes numeric utilities without inline font overrides', () => {
        expect(utilitiesCss).toMatch(
            /\.u-role-amount\s*{[^}]*font-family:\s*var\(--role-amount-face\);[^}]*font-variant-numeric:\s*tabular-nums;/s,
        );
        expect(utilitiesCss).toMatch(/\.u-tabular-nums\s*{[^}]*font-variant-numeric:\s*tabular-nums;/s);
    });

    it('does not force whole page role utilities into monospace', () => {
        expect(globalCss).not.toMatch(
            /\.[\w-]+-page\s+\.u-role-medium[^{]*{[^}]*font-family:\s*var\(--role-(?:address|amount)-face\)/s,
        );
    });

    it('keeps standalone windows on the shared font token', () => {
        for (const file of standaloneHtmlFiles) {
            const html = read(file);
            expect(html).toMatch(/font-family:\s*var\(\s*--font,/);
            expect(html).not.toContain("-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, Roboto, sans-serif");
        }
    });
});
