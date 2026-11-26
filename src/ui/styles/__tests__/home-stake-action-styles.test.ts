import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGUAGES } from '../../../i18n/languages';

type Rgb = [number, number, number];

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

function themeBlock(selector: string): string {
    const start = tokensCss.indexOf(selector);
    if (start < 0) throw new Error(`Missing theme block: ${selector}`);
    const open = tokensCss.indexOf('{', start);
    const close = tokensCss.indexOf('\n}', open);
    return tokensCss.slice(open + 1, close);
}

const baseTheme = themeBlock(':root {');

function token(block: string, name: string): string {
    const match =
        block.match(new RegExp(`--${name}:\\s*([^;]+);`)) ?? baseTheme.match(new RegExp(`--${name}:\\s*([^;]+);`));
    if (!match) throw new Error(`Missing token: ${name}`);
    return match[1].trim();
}

function resolvedToken(block: string, name: string): string {
    const seen = new Set<string>();
    let value = token(block, name);
    while (value.startsWith('var(')) {
        const match = value.match(/var\(--([^)]+)\)/);
        if (!match) throw new Error(`Unsupported var token: ${value}`);
        if (seen.has(match[1])) throw new Error(`Circular token reference: ${match[1]}`);
        seen.add(match[1]);
        value = token(block, match[1]);
    }
    return value;
}

function parseHex(value: string): Rgb {
    const hex = value.slice(1);
    return [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as Rgb;
}

function luminance(rgb: Rgb): number {
    const [r, g, b] = rgb.map((channel) => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: Rgb, background: Rgb): number {
    const lighter = Math.max(luminance(foreground), luminance(background));
    const darker = Math.min(luminance(foreground), luminance(background));
    return (lighter + 0.05) / (darker + 0.05);
}

describe('Home and staked-position action styles', () => {
    it('keeps all supported locale labels bounded inside the four-column row', () => {
        expect(globalCss).not.toMatch(/\.action-link\s*{/);
        expect(globalCss).toMatch(
            /\.home-action-grid\s*{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);/s,
        );
        expect(globalCss).toMatch(/\.home-action-grid > \*\s*{[^}]*min-width:\s*0;/s);
        expect(globalCss).toMatch(
            /\.btn\.action-link--vertical\s*{[^}]*line-height:\s*1;[^}]*padding:\s*var\(--sp-2\) var\(--sp-1\);[^}]*min-width:\s*0;[^}]*white-space:\s*nowrap;[^}]*text-align:\s*center;/s,
        );

        const labels = SUPPORTED_LANGUAGES.flatMap(({ code }) => {
            const home = JSON.parse(
                readFileSync(resolve(process.cwd(), 'src/i18n/locales', code, 'home.json'), 'utf8'),
            ) as Record<string, string>;
            return [home.swapLabel, home.sendLabel, home.receiveLabel, home.locked];
        });
        expect(SUPPORTED_LANGUAGES).toHaveLength(8);
        expect(labels).toHaveLength(32);
        expect(labels.every((label) => typeof label === 'string' && label.length > 0)).toBe(true);
        expect(labels).toEqual(expect.arrayContaining(['Intercambiar', 'Verrouiller', 'Заблокировано']));
    });

    it('uses the borderless solid stake trade treatment from design tokens', () => {
        expect(resolvedToken(baseTheme, 'stake-buy-fill')).toBe('#2d6a4f');
        expect(resolvedToken(baseTheme, 'stake-sell-fill')).toBe('#7f1d1d');
        expect(resolvedToken(baseTheme, 'stake-trade-text')).toBe('#ffffff');
        expect(globalCss).toMatch(
            /\.btn--trade-buy\s*{[^}]*background:\s*var\(--stake-buy-fill\);[^}]*color:\s*var\(--stake-trade-text\);[^}]*border:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.btn--trade-sell\s*{[^}]*background:\s*var\(--stake-sell-fill\);[^}]*color:\s*var\(--stake-trade-text\);[^}]*border:\s*none;/s,
        );
    });

    it.each([
        ['dark', baseTheme],
        ['light', themeBlock(":root[data-theme='light']")],
        ['deep subnet', themeBlock(":root[data-theme='deep-subnet']")],
        ['rich', themeBlock(":root[data-theme='rich']")],
    ])('%s Buy and Sell solid treatments reach WCAG AA', (_name, block) => {
        const text = parseHex(resolvedToken(block, 'stake-trade-text'));
        const buy = parseHex(resolvedToken(block, 'stake-buy-fill'));
        const sell = parseHex(resolvedToken(block, 'stake-sell-fill'));
        expect(contrast(text, buy), 'Buy text contrast').toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, sell), 'Sell text contrast').toBeGreaterThanOrEqual(4.5);
    });
});
