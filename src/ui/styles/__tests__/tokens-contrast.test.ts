import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type Rgb = [number, number, number];
type Color = { rgb: Rgb; alpha: number };
type TokenMap = Record<string, string>;

const css = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');
const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const signatoryPicker = readFileSync(resolve(process.cwd(), 'src/ui/popup/components/SignatoryPicker.tsx'), 'utf8');

// Mobile source for the original non-status palette mapping: ad8eff477be71c0b75db9df56efb6bedc837dcf3.
// Light accent anchors intentionally follow the Extension's current Dusty blue palette.
// Mobile issue #87 status source: landed origin/main squash merge d9e9ffd48b2c515c66b9c9d9dec728ccdea00040.
// Surface, state and TEXT anchors deliberately diverge from Mobile: the Extension ladder is a
// neutral ramp anchored to the measured TAO.app dark scheme (#1c1c1c body, hueless fills),
// with widened lightness steps so hover/pressed/border are steps of the surface ladder rather
// than a separate blue family. The text ramp follows the surfaces into neutral and is derived
// from the same seeds, because the Mobile blue-grey text (#b0b8c4 / #8b95a3) dropped to 2.88:1
// on a selected row once the ladder widened.
const THEME_NON_STATUS_EXPECTED = {
    dark: {
        'bg-0': '#161616',
        'bg-2': '#232323',
        'bg-3': '#2a2a2a',
        border: '#434343',
        'text-1': '#ffffff',
        'text-2': 'rgb(204 204 204)',
        'text-3': 'rgb(176 176 176)',
        accent: '#a3befb',
        'accent-text': '#7fadfa',
        'accent-hover': 'rgb(183 204 252)',
        'accent-soft': 'rgb(163 190 251 / 0.2)',
        selection: 'rgb(163 190 251 / 0.1)',
        'stake-buy-fill': '#2d6a4f',
        'stake-sell-fill': '#7f1d1d',
        overlay: 'rgb(0 0 0 / 0.5)',
    },
    light: {
        'bg-0': '#f4f3ef',
        'bg-2': '#ffffff',
        'bg-3': '#f5f5f0',
        border: '#dfdedb',
        'text-1': '#1a1a1a',
        'text-2': 'rgb(65 65 64)',
        'text-3': 'rgb(85 85 84)',
        accent: '#4f7198',
        'accent-text': '#324f6e',
        'accent-hover': 'rgb(67 94 124)',
        'accent-soft': 'rgb(79 113 152 / 0.2)',
        selection: 'rgb(79 113 152 / 0.1)',
        'stake-buy-fill': '#2d7a56',
        'stake-sell-fill': '#b03030',
        overlay: 'rgb(0 0 0 / 0.4)',
    },
} as const;

const STATUS_EXPECTED = {
    dark: {
        success: '#10b981',
        caution: '#facc15',
        danger: '#f87171',
        warning: '#f59e0b',
        solidForeground: '#1a1a1a',
    },
    light: {
        success: '#065f46',
        caution: '#7c5c00',
        danger: '#991b1b',
        warning: '#92400e',
        solidForeground: '#ffffff',
    },
} as const;

const HIDDEN_THEME_EFFECTIVE = {
    'deep-subnet': {
        'surface-card': '#171a1e',
        'surface-control': '#20242a',
        'surface-control-nested': '#252b33',
        'sheet-surface': '#1b1e24',
        'sheet-row': '#171a1e',
        'sheet-row-hover': '#2e3540',
        'sheet-row-active': '#343d4a',
        'sheet-secondary': '#242931',
        'sheet-secondary-hover': '#303844',
        'sheet-content-fill': '#242931',
        'sheet-content-inactive-text': 'rgb(150 156 167)',
        success: '#22c55e',
        caution: '#facc15',
        'success-text': '#39d873',
        'success-soft': 'rgb(34 197 94 / 0.12)',
        warning: '#f59e0b',
        'warning-on-solid': '#030306',
        'warning-text': '#f5ad32',
        'warning-soft': 'rgb(245 158 11 / 0.13)',
        danger: '#ef4444',
        'danger-text': '#f87171',
        'danger-soft': 'rgb(239 68 68 / 0.12)',
        'danger-border': 'rgb(239 68 68 / 0.36)',
        'stake-buy-fill': '#385e47',
        'stake-sell-fill': '#67211e',
        'stake-trade-text': '#f6f1f1',
    },
    rich: {
        'surface-card': '#171a1e',
        'surface-control': '#20242a',
        'surface-control-nested': '#252b33',
        'sheet-surface': '#1b1e24',
        'sheet-row': '#171a1e',
        'sheet-row-hover': '#2e3540',
        'sheet-row-active': '#343d4a',
        'sheet-secondary': '#242931',
        'sheet-secondary-hover': '#303844',
        'sheet-content-fill': '#242931',
        'sheet-content-inactive-text': 'rgb(184 182 177)',
        success: '#5fa977',
        caution: '#d6bd68',
        'success-text': '#5fa977',
        'success-soft': 'rgb(95 169 119 / 0.14)',
        warning: '#c2926a',
        'warning-on-solid': '#11100c',
        'warning-text': '#c2926a',
        'warning-soft': 'rgb(194 146 106 / 0.14)',
        'stake-buy-fill': '#385e47',
        'stake-sell-fill': '#67211e',
        'stake-trade-text': '#f6f1f1',
    },
} as const;

// A theme's declarations can be spread over several rules, including grouped selectors that
// serve two themes at once. Every rule naming the selector counts, in document order.
function themeBlock(selector: string): string {
    const blocks: string[] = [];
    for (let start = css.indexOf(selector); start >= 0; start = css.indexOf(selector, start + 1)) {
        const open = css.indexOf('{', start);
        if (open < 0) break;
        // The match must be part of this rule's selector list, not of an earlier rule's body.
        if (css.slice(start, open).includes('}')) continue;
        const close = css.indexOf('\n}', open);
        blocks.push(css.slice(open + 1, close));
    }
    if (blocks.length === 0) throw new Error(`Missing theme block: ${selector}`);
    return blocks.join('\n');
}

function declarations(block: string): TokenMap {
    return Object.fromEntries(
        [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
            name,
            value.replace(/\/\*.*?\*\//g, '').trim(),
        ]),
    );
}

const ROOT_TOKENS = declarations(themeBlock(':root {'));
const THEME_TOKENS = {
    dark: ROOT_TOKENS,
    light: { ...ROOT_TOKENS, ...declarations(themeBlock(":root[data-theme='light']")) },
    'deep-subnet': { ...ROOT_TOKENS, ...declarations(themeBlock(":root[data-theme='deep-subnet']")) },
    rich: { ...ROOT_TOKENS, ...declarations(themeBlock(":root[data-theme='rich']")) },
} as const;

function resolvedToken(tokens: TokenMap, name: string): string {
    const seen = new Set<string>();
    let value = tokens[name];
    if (!value) throw new Error(`Missing token: ${name}`);

    while (value.startsWith('var(')) {
        const match = value.match(/^var\(--([\w-]+)\)$/);
        if (!match) throw new Error(`Unsupported var token: ${value}`);
        const next = match[1];
        if (seen.has(next)) throw new Error(`Circular token reference: ${next}`);
        seen.add(next);
        value = tokens[next];
        if (!value) throw new Error(`Missing token: ${next}`);
    }

    return value;
}

function parseColor(value: string): Color {
    const hex = value.match(/^#([\da-f]{6})$/i)?.[1];
    if (hex) {
        return {
            rgb: [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as Rgb,
            alpha: 1,
        };
    }

    const match = value.match(/^rgb\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/);
    if (!match) throw new Error(`Unsupported color token: ${value}`);
    const alpha = match[4] ? Number.parseFloat(match[4]) : 1;
    return { rgb: [Number(match[1]), Number(match[2]), Number(match[3])], alpha };
}

// Mirrors CSS `color-mix(in srgb, A p%, B)`: premultiplied by alpha, so mixing toward
// `transparent` yields A at p opacity, exactly as the browser resolves it.
function mixSrgb(first: Color, portion: number, second: Color): Color {
    const rest = 1 - portion;
    const alpha = portion * first.alpha + rest * second.alpha;
    if (alpha === 0) return { rgb: [0, 0, 0], alpha: 0 };
    const rgb = first.rgb.map((channel, index) =>
        Math.round((portion * first.alpha * channel + rest * second.alpha * second.rgb[index]) / alpha),
    ) as Rgb;
    return { rgb, alpha: Number(alpha.toFixed(4)) };
}

// Textually expands nested var() references (including percentages inside color-mix),
// so derived ladder tokens resolve the same way the browser resolves them.
function expandVars(tokens: TokenMap, value: string): string {
    let expanded = value;
    for (let i = 0; i < 32 && expanded.includes('var('); i++) {
        expanded = expanded.replace(/var\(--([\w-]+)\)/g, (_, name: string) => {
            const next = tokens[name];
            if (!next) throw new Error(`Missing token: ${name}`);
            return next;
        });
    }
    return expanded.trim();
}

function colorValue(tokens: TokenMap, value: string): Color {
    value = expandVars(tokens, value);
    if (value === 'transparent') return { rgb: [0, 0, 0], alpha: 0 };

    const mix = value.match(/^color-mix\(in srgb,\s*(.+?)\s+([\d.]+)%,\s*(.+)\)$/);
    if (mix) {
        const [, first, portion, second] = mix;
        return mixSrgb(colorValue(tokens, first), Number.parseFloat(portion) / 100, colorValue(tokens, second));
    }

    const reference = value.match(/^var\(--([\w-]+)\)$/);
    if (reference) return colorValue(tokens, resolvedToken(tokens, reference[1]));

    return parseColor(value);
}

function color(tokens: TokenMap, name: string): Color {
    return colorValue(tokens, resolvedToken(tokens, name));
}

function formatColor({ rgb, alpha }: Color): string {
    return alpha === 1 ? `rgb(${rgb.join(' ')})` : `rgb(${rgb.join(' ')} / ${alpha})`;
}

function composite(foreground: Color, background: Rgb): Rgb {
    return foreground.rgb.map((channel, index) =>
        Math.round(channel * foreground.alpha + background[index] * (1 - foreground.alpha)),
    ) as Rgb;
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

function contrastOn(tokens: TokenMap, foreground: string, background: string): number {
    const backgroundColor = color(tokens, background);
    if (backgroundColor.alpha !== 1) throw new Error(`Contrast background must be opaque: ${background}`);
    return contrast(composite(color(tokens, foreground), backgroundColor.rgb), backgroundColor.rgb);
}

function cssRule(selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return globalCss.match(new RegExp(`${escaped}\\s*{([^}]*)}`, 's'))?.[1] ?? '';
}

describe('theme palette contract', () => {
    it.each(Object.entries(THEME_NON_STATUS_EXPECTED))(
        '%s resolves every mapped non-status token exactly',
        (theme, expected) => {
            const tokens = THEME_TOKENS[theme as 'dark' | 'light'];
            for (const [name, value] of Object.entries(expected)) {
                // Compared as resolved colors, so a token may be written as a derivation.
                expect(formatColor(color(tokens, name)), `${theme} --${name}`).toBe(
                    formatColor(colorValue(tokens, value)),
                );
            }
        },
    );

    it('keeps the approved Dark extension surface hierarchy distinct without passive borders', () => {
        const tokens = THEME_TOKENS.dark;

        expect(formatColor(color(tokens, 'surface-page'))).toBe('rgb(28 28 28)');
        expect(formatColor(color(tokens, 'surface-card'))).toBe('rgb(54 54 54)');
        expect(formatColor(color(tokens, 'sheet-row'))).toBe('rgb(54 54 54)');
        expect(formatColor(color(tokens, 'sheet-secondary'))).toBe('rgb(42 42 42)');
        expect(formatColor(color(tokens, 'sheet-content-fill'))).toBe('rgb(54 54 54)');
        expect(formatColor(color(tokens, 'sheet-content-inactive-text'))).toBe('rgb(204 204 204)');
        expect(contrastOn(tokens, 'sheet-row', 'sheet-surface')).toBeGreaterThanOrEqual(1.08);
        expect(contrastOn(tokens, 'sheet-row-hover', 'sheet-surface')).toBeGreaterThanOrEqual(1.18);
        expect(contrastOn(tokens, 'sheet-secondary', 'sheet-surface')).toBeGreaterThanOrEqual(1.08);
    });

    it.each(['dark', 'light'] as const)('%s has every required semantic role', (theme) => {
        const tokens = THEME_TOKENS[theme];
        for (const name of [
            'bg-0',
            'bg-1',
            'bg-2',
            'bg-3',
            'surface-page',
            'surface-card',
            'surface-control',
            'border',
            'text-1',
            'text-2',
            'text-3',
            'accent',
            'accent-text',
            'accent-soft',
            'action',
            'action-hover',
            'focus-ring',
            'success',
            'success-text',
            'success-soft',
            'caution',
            'warning',
            'warning-text',
            'warning-on-solid',
            'warning-soft',
            'danger',
            'danger-text',
            'danger-soft',
            'danger-border',
        ]) {
            expect(resolvedToken(tokens, name), `${theme} --${name}`).not.toBe('');
        }
    });

    it.each(['dark', 'light'] as const)('%s status values and alpha derivations match Mobile PR #88', (theme) => {
        const tokens = THEME_TOKENS[theme];
        const expected = STATUS_EXPECTED[theme];

        expect(resolvedToken(tokens, 'success')).toBe(expected.success);
        expect(resolvedToken(tokens, 'caution')).toBe(expected.caution);
        expect(resolvedToken(tokens, 'danger')).toBe(expected.danger);
        expect(resolvedToken(tokens, 'warning')).toBe(expected.warning);
        expect(resolvedToken(tokens, 'success-text')).toBe(expected.success);
        expect(resolvedToken(tokens, 'danger-text')).toBe(expected.danger);
        expect(resolvedToken(tokens, 'warning-text')).toBe(expected.warning);
        expect(formatColor(color(tokens, 'success-soft'))).toBe(`rgb(${color(tokens, 'success').rgb.join(' ')} / 0.2)`);
        expect(formatColor(color(tokens, 'warning-soft'))).toBe(`rgb(${color(tokens, 'warning').rgb.join(' ')} / 0.2)`);
        expect(formatColor(color(tokens, 'danger-soft'))).toBe(`rgb(${color(tokens, 'danger').rgb.join(' ')} / 0.2)`);
        expect(formatColor(color(tokens, 'danger-border'))).toBe(`rgb(${color(tokens, 'danger').rgb.join(' ')} / 0.3)`);
        expect(formatColor(color(tokens, 'danger-ghost-bg'))).toBe(
            `rgb(${color(tokens, 'danger').rgb.join(' ')} / 0.1)`,
        );
        expect(resolvedToken(tokens, 'text-on-action')).toBe(expected.solidForeground);
    });

    it.each(Object.entries(HIDDEN_THEME_EFFECTIVE))(
        '%s resolves its approved effective surfaces',
        (theme, expected) => {
            const tokens = THEME_TOKENS[theme as 'deep-subnet' | 'rich'];
            for (const [name, value] of Object.entries(expected)) {
                expect(formatColor(color(tokens, name)), `${theme} --${name}`).toBe(
                    formatColor(colorValue(tokens, value)),
                );
            }
        },
    );

    it.each([
        ['dark', 'rgb(54 54 54)', 'rgb(204 204 204)'],
        ['light', 'rgb(215 215 211)', 'rgb(65 65 64)'],
        ['deep-subnet', 'rgb(36 41 49)', 'rgb(150 156 167)'],
        ['rich', 'rgb(36 41 49)', 'rgb(184 182 177)'],
    ] as const)('%s resolves the Operation Details content surface roles', (theme, fill, inactiveText) => {
        const tokens = THEME_TOKENS[theme];
        expect(formatColor(color(tokens, 'sheet-content-fill'))).toBe(fill);
        expect(formatColor(color(tokens, 'sheet-content-inactive-text'))).toBe(inactiveText);
    });
});

describe('resolved theme contrast', () => {
    it.each(['dark', 'light'] as const)('%s keeps borderless controls distinct from their parent surfaces', (theme) => {
        const tokens = THEME_TOKENS[theme];

        expect(contrastOn(tokens, 'surface-card', 'surface-page'), 'card on page').toBeGreaterThanOrEqual(1.08);
        expect(contrastOn(tokens, 'surface-hover', 'surface-card'), 'hover on card').toBeGreaterThanOrEqual(1.08);
        expect(contrastOn(tokens, 'surface-control', 'surface-page'), 'control on page').toBeGreaterThanOrEqual(1.08);
        expect(
            contrastOn(tokens, 'surface-control-nested', 'surface-card'),
            'nested control on card',
        ).toBeGreaterThanOrEqual(1.06);
        expect(contrastOn(tokens, 'surface-hover', 'surface-control'), 'hovered control').toBeGreaterThanOrEqual(1.08);
        expect(
            contrastOn(tokens, 'surface-hover', 'surface-control-nested'),
            'hovered nested control',
        ).toBeGreaterThanOrEqual(1.08);
    });

    it.each(['dark', 'light'] as const)(
        '%s text, controls, focus, and status foregrounds meet their applicable contrast',
        (theme) => {
            const tokens = THEME_TOKENS[theme];

            expect(contrastOn(tokens, 'text-1', 'bg-1'), 'primary text').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'text-2', 'bg-1'), 'secondary text').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'text-3', 'bg-1'), 'tertiary text').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'text-2', 'surface-card'), 'secondary text on card').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'navbar-text', 'surface-card'), 'navbar text').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'text-on-action', 'action'), 'solid action foreground').toBeGreaterThanOrEqual(
                4.5,
            );
            expect(
                contrastOn(tokens, 'text-on-action', 'action-hover'),
                'hovered solid action foreground',
            ).toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'success-text', 'bg-1'), 'success foreground').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'caution', 'bg-1'), 'caution foreground').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'warning-text', 'bg-1'), 'warning foreground').toBeGreaterThanOrEqual(4.5);
            expect(contrastOn(tokens, 'danger-text', 'bg-1'), 'error foreground').toBeGreaterThanOrEqual(4.5);

            for (const name of ['success', 'warning', 'danger']) {
                const page = color(tokens, 'bg-1').rgb;
                const soft = composite(color(tokens, `${name}-soft`), page);
                expect(
                    contrast(color(tokens, `${name}-text`).rgb, soft),
                    `${name} text on soft surface`,
                ).toBeGreaterThanOrEqual(4.5);
            }
        },
    );

    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)(
        '%s keeps Operation Details inactive segments readable on their content fill',
        (theme) => {
            const tokens = THEME_TOKENS[theme];
            expect(
                contrastOn(tokens, 'sheet-content-inactive-text', 'sheet-content-fill'),
                'inactive segment text',
            ).toBeGreaterThanOrEqual(4.5);
        },
    );

    it.each(['dark', 'light'] as const)('%s keeps subnet section badges distinct and readable', (theme) => {
        const tokens = THEME_TOKENS[theme];

        expect(cssRule('.subnet-detail-page .card__badge')).toContain('background: var(--action);');
        expect(cssRule('.subnet-detail-page .card__badge')).toContain('color: var(--text-on-action);');
        const card = color(tokens, 'surface-card').rgb;
        const badge = color(tokens, 'action').rgb;
        expect(contrast(color(tokens, 'text-on-action').rgb, badge)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(badge, card)).toBeGreaterThanOrEqual(1.08);
    });

    it('keeps light account accents distinct and readable on their real surfaces', () => {
        const tokens = THEME_TOKENS.light;
        const card = color(tokens, 'surface-card').rgb;
        const page = color(tokens, 'surface-page').rgb;

        for (const name of ['multisig', 'proxy', 'pure', 'watch', 'ledger', 'vault']) {
            const text = color(tokens, `${name}-text`).rgb;
            const soft = color(tokens, `${name}-soft`);

            expect(contrast(text, composite(soft, card)), `${name} soft accent on card`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(text, composite(soft, page)), `${name} soft accent on page`).toBeGreaterThanOrEqual(4.5);
        }
    });

    // Every foreground/background pair that a single CSS rule actually declares must clear
    // 4.5:1 in every theme. Pairs are listed explicitly rather than crawled, so adding a rule
    // that puts a fill colour where an ink role belongs fails here instead of shipping.
    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)('%s keeps declared ink/fill pairs readable', (theme) => {
        const tokens = THEME_TOKENS[theme];
        const pairs: ReadonlyArray<readonly [string, string]> = [
            ['token-icon-text', 'token-icon-bg'],
            ['token-icon-tao-text', 'token-icon-tao-bg'],
            ['accent-text', 'accent-soft'],
            ['danger-text', 'bg-3'],
            ['danger-ghost-text', 'danger-ghost-bg'],
            ['danger-ghost-text-hover', 'danger-ghost-bg-hover'],
            ['danger-ghost-text-hover', 'danger-ghost-bg-active'],
            ['success-text', 'success-soft'],
            ['warning-text', 'warning-soft'],
            ['danger-text', 'danger-soft'],
            ['multisig-text', 'multisig-soft'],
            ['proxy-text', 'proxy-soft'],
            ['pure-text', 'pure-soft'],
            ['watch-text', 'watch-soft'],
            ['ledger-text', 'ledger-soft'],
            ['vault-text', 'vault-soft'],
            ['text-on-action', 'action'],
            ['text-on-accent', 'danger'],
            ['warning-on-solid', 'warning'],
            ['control-selection-ink', 'control-selection'],
            ['stake-trade-text', 'stake-buy-fill'],
            ['stake-trade-text', 'stake-sell-fill'],
        ];
        const page = color(tokens, 'bg-1').rgb;
        for (const [ink, fill] of pairs) {
            const fillColor = color(tokens, fill);
            const ground = fillColor.alpha < 1 ? composite(fillColor, page) : fillColor.rgb;
            expect(contrast(color(tokens, ink).rgb, ground), `${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    // The text ramp is asserted against every ground it can legally land on — including the
    // pressed fill, which is not merely momentary: a selected row rests on it permanently
    // ([data-selected='true'] resolves --_surface-fill to --control-fill-active).
    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)(
        '%s keeps every text level readable on every surface it can sit on',
        (theme) => {
            const tokens = THEME_TOKENS[theme];
            const grounds = [
                'bg-1',
                'surface-page',
                'sheet-surface',
                'surface-control',
                'surface-control-nested',
                'surface-card',
                'surface-hover',
                'surface-pressed',
            ];
            for (const text of ['text-1', 'text-2', 'text-3', 'navbar-text', 'sheet-content-inactive-text']) {
                for (const ground of grounds) {
                    expect(contrastOn(tokens, text, ground), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
                }
            }
            // Secondary must stay visibly ahead of tertiary, or the hierarchy is decorative only.
            expect(
                contrast(color(tokens, 'text-2').rgb, color(tokens, 'text-3').rgb),
                'text-2 vs text-3 separation',
            ).toBeGreaterThanOrEqual(1.15);
        },
    );

    // Badge blocks derive both halves from one entity seed pushed apart — fill toward the
    // card, ink toward the theme's text. The contract is asserted in EVERY theme, because
    // a hand-tuned plate is exactly what used to leave Dark at 2.76:1 while Light passed.
    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)(
        '%s keeps account badge blocks readable and distinct from the card',
        (theme) => {
            const tokens = THEME_TOKENS[theme];
            const card = color(tokens, 'surface-card').rgb;

            for (const name of ['multisig', 'proxy', 'pure', 'watch', 'ledger', 'vault', 'dev']) {
                const badge = color(tokens, `badge-${name}-bg`);
                const ink = color(tokens, `badge-${name}-text`);
                expect(badge.alpha, `badge-${name}-bg opaque`).toBe(1);
                expect(contrast(ink.rgb, badge.rgb), `badge-${name} ink`).toBeGreaterThanOrEqual(4.5);
                expect(contrast(badge.rgb, card), `badge-${name} on card`).toBeGreaterThanOrEqual(1.08);
            }
        },
    );

    // Discover rows are transparent, so a market figure sits on the page at rest and on the list's
    // own hover ground when pointed at. Both directions are asserted in every theme: checking only
    // the rising trend on only two themes is how a 2.13:1 falling percentage shipped.
    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)(
        '%s keeps Discover market trends readable at rest and on hover',
        (theme) => {
            const tokens = THEME_TOKENS[theme];

            for (const trend of ['discover-trend-up', 'discover-trend-down']) {
                for (const ground of ['bg-1', 'discover-row-hover']) {
                    expect(contrastOn(tokens, trend, ground), `${trend} on ${ground}`).toBeGreaterThanOrEqual(4.5);
                }
            }
        },
    );

    // The receive code is painted with a gradient between these two tokens over the page, and a
    // camera has to separate every module from that ground. A theme is free to move either end,
    // so both are pinned in every theme rather than trusting the pair that ships today.
    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)('%s keeps the receive QR scannable', (theme) => {
        const tokens = THEME_TOKENS[theme];

        for (const ink of ['text-1', 'accent-text']) {
            expect(contrastOn(tokens, ink, 'bg-0'), `receive QR ${ink} on the page`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it('binds each solid status role to one production consumer', () => {
        expect(cssRule('.signed-check-dot')).toContain('background: var(--success);');
        expect(signatoryPicker).toMatch(
            /<div class="signed-check-dot">\s*<CheckIcon size=\{10\} color="var\(--control-on-knob\)" strokeWidth=\{3\} \/>/s,
        );
        expect(cssRule('.navbar-badge--warning')).toContain('background: var(--warning);');
        expect(cssRule('.navbar-badge--warning')).toContain('color: var(--warning-on-solid);');
        expect(cssRule('.confirm-bar__action--danger')).toContain('background: var(--danger);');
        expect(cssRule('.confirm-bar__action--danger')).toContain('color: var(--text-on-accent);');
    });

    it.each(['dark', 'light'] as const)('%s keeps bound solid status consumers readable', (theme) => {
        const tokens = THEME_TOKENS[theme];
        const expectedSolidForeground = STATUS_EXPECTED[theme].solidForeground;
        expect(resolvedToken(tokens, 'control-on-knob')).toBe(expectedSolidForeground);
        expect(contrastOn(tokens, 'control-on-knob', 'success'), 'signed check dot').toBeGreaterThanOrEqual(4.5);
        expect(resolvedToken(tokens, 'warning-on-solid')).toBe(expectedSolidForeground);
        expect(
            contrastOn(tokens, 'warning-on-solid', 'warning'),
            'Extension warning navbar badge',
        ).toBeGreaterThanOrEqual(4.5);
        expect(resolvedToken(tokens, 'text-on-accent')).toBe(expectedSolidForeground);
        expect(contrastOn(tokens, 'text-on-accent', 'danger'), 'danger confirmation action').toBeGreaterThanOrEqual(
            4.5,
        );
    });

    it.each(['dark', 'light'] as const)(
        '%s resolves the focus ring to the accessible accent on regular surfaces',
        (theme) => {
            const tokens = THEME_TOKENS[theme];
            expect(resolvedToken(tokens, 'focus-ring')).toBe(resolvedToken(tokens, 'accent'));

            for (const background of ['bg-1', 'bg-2', 'bg-3']) {
                expect(
                    contrastOn(tokens, 'focus-ring', background),
                    `${theme} focus on ${background}`,
                ).toBeGreaterThanOrEqual(3);
            }
        },
    );

    it.each(['dark', 'light'] as const)(
        '%s gives action-filled segmented controls a distinct focus foreground',
        (theme) => {
            const tokens = THEME_TOKENS[theme];
            expect(cssRule('.segmented__option--active:focus-visible')).toContain(
                'box-shadow: inset 0 0 0 2px var(--text-on-action);',
            );
            expect(cssRule('.segmented--sliding .segmented__option--active:focus-visible')).toContain(
                'box-shadow: inset 0 0 0 2px var(--text-on-action);',
            );
            expect(contrastOn(tokens, 'text-on-action', 'action')).toBeGreaterThanOrEqual(3);
        },
    );

    // Indicators are painted, not outlined: scrollbar thumbs, drag handles and progress dots
    // carry --indicator*, which must stay visible in every theme even though separators are faint.
    // Scrollbars apply to every scroll container, so both card and page grounds are asserted.
    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)('%s paints indicators visibly', (theme) => {
        const tokens = THEME_TOKENS[theme];
        for (const name of ['indicator', 'indicator-strong', 'separator', 'separator-strong']) {
            expect(color(tokens, name).alpha, `--${name}`).toBeGreaterThan(0);
        }
        for (const ground of ['surface-card', 'surface-page']) {
            // WCAG 1.4.11 asks 3:1 for meaningful non-text elements; separators stay below by design.
            expect(contrastOn(tokens, 'indicator-strong', ground), `strong on --${ground}`).toBeGreaterThanOrEqual(3);
            expect(contrastOn(tokens, 'indicator', ground), `on --${ground}`).toBeGreaterThanOrEqual(1.9);
        }
    });

    it.each(['dark', 'light', 'deep-subnet', 'rich'] as const)('%s derives the accent family', (theme) => {
        const tokens = THEME_TOKENS[theme];
        const accent = color(tokens, 'accent');

        expect(color(tokens, 'accent-soft').rgb).toEqual(accent.rgb);
        expect(color(tokens, 'selection').rgb).toEqual(accent.rgb);
        // Hover leans toward the theme's own ink, so it brightens on dark and deepens on light.
        expect(color(tokens, 'accent-hover')).toEqual(mixSrgb(accent, 0.78, color(tokens, 'text-1')));
        // The formula must also produce a readable color, or it has no business being pinned.
        expect(contrastOn(tokens, 'accent-hover', 'surface-card')).toBeGreaterThanOrEqual(3);
    });

    // Independent anchors for the derived hover values, computed by hand from the CSS color-mix
    // spec — so a bug in the test's own mix math cannot pass symmetrically on both sides.
    it.each([
        ['dark', 'rgb(183 204 252)'],
        ['light', 'rgb(67 94 124)'],
        ['deep-subnet', 'rgb(51 231 255)'],
        ['rich', 'rgb(211 171 85)'],
    ] as const)('%s resolves accent-hover to its anchored value', (theme, expected) => {
        expect(formatColor(color(THEME_TOKENS[theme], 'accent-hover'))).toBe(expected);
    });

    it.each([
        ['dark', 'rgb(60 60 60)'],
        ['light', 'rgb(207 206 203)'],
    ] as const)('resolves every %s row hover context through its theme tokens', (theme, expected) => {
        for (const token of ['control-fill-hover', 'sheet-row-hover', 'approval-row-hover']) {
            expect(formatColor(color(THEME_TOKENS[theme], token)), `--${token}`).toBe(expected);
        }
    });

    it.each([
        ['deep-subnet', '#2b3348'],
        ['rich', '#3d485c'],
    ] as const)('keeps selected approval rows on the %s active fill during hover', (theme, expected) => {
        expect(resolvedToken(THEME_TOKENS[theme], 'approval-row-active')).toBe(expected);
        expect(resolvedToken(THEME_TOKENS[theme], 'approval-row-active')).not.toBe(
            resolvedToken(THEME_TOKENS[theme], 'sheet-row-active'),
        );
    });
});
