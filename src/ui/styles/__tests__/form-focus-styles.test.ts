import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const resetCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/reset.css'), 'utf8');
const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');

function cssRule(selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return globalCss.match(new RegExp(`${escaped}\\s*{([^}]*)}`, 's'))?.[1] ?? '';
}

describe('form control focus styles', () => {
    it('uses an underline instead of an external or full internal focus frame', () => {
        expect(resetCss).toMatch(/:where\(input, textarea, select\):focus-visible\s*{[^}]*outline:\s*none;/s);
        expect(resetCss).toMatch(
            /:where\(input, textarea, select\):focus-visible\s*{[^}]*box-shadow:\s*inset 0 -1px 0 var\(--focus-ring\);/s,
        );
        expect(resetCss).not.toMatch(/inset 0 0 0 1px var\(--focus-ring\)/);
        expect(resetCss).not.toMatch(/input:focus-visible\s*{[^}]*border-color:\s*var\(--accent\)/s);
    });

    it('uses nested fills without passive boundaries for composite field shells', () => {
        expect(cssRule("[data-surface='control']")).toContain('--_surface-fill: var(--surface-control);');
        expect(cssRule('[data-surface]')).toContain('background: var(--_surface-fill);');
        expect(cssRule('.field-control')).toContain('box-shadow: none;');
        expect(cssRule('.field-control--error')).toContain('background: var(--danger-soft);');
        expect(cssRule('.field-control--error')).toContain('box-shadow: none;');
        expect(cssRule('.field-shell')).toContain('background: var(--surface-control);');
        expect(cssRule('.field-shell')).toContain('box-shadow: none;');
        expect(globalCss).toMatch(
            /\.field-shell:has\(input:focus-visible\)\s*{[^}]*box-shadow:\s*inset 0 -1px 0 var\(--focus-ring\);/s,
        );
        expect(globalCss).toMatch(/\.field-shell input:focus-visible\s*{[^}]*box-shadow:\s*none;/s);
        expect(cssRule('.field-shell--error,\n.field-shell--error:has(input:focus-visible)')).toContain(
            'background: var(--danger-soft);',
        );
        expect(
            cssRule(
                '.surface-raised .field-control:not(.field-control--error),\n.surface-raised .field-shell:not(.field-shell--error),\n.card .field-control:not(.field-control--error),\n.card .field-shell:not(.field-shell--error),\n.bottom-sheet-panel .field-control:not(.field-control--error),\n.bottom-sheet-panel .field-shell:not(.field-shell--error)',
            ),
        ).toContain('background: var(--surface-control-nested);');
        expect(cssRule('.password-input-shell')).toContain('min-height: var(--ali-h);');
        expect(cssRule('.password-input-shell input')).toContain('min-height: var(--ali-h);');
        expect(cssRule('.password-input-shell input')).toContain('padding: var(--sp-3) var(--sp-4);');
    });

    it('keeps input, textarea, and password errors on the danger surface through hover and focus contexts', () => {
        expect(globalCss).toMatch(
            /\.field-shell:not\(\.field-shell--error\):hover,[\s\S]*?\.field-shell:not\(\.field-shell--error\):focus-within,[\s\S]*?{[^}]*background:\s*var\(--control-fill-hover\);/s,
        );
        expect(globalCss).toMatch(
            /\.surface-raised \.field-control:not\(\.field-control--error\),[\s\S]*?\.bottom-sheet-panel \.field-shell:not\(\.field-shell--error\)\s*{[^}]*background:\s*var\(--surface-control-nested\);/s,
        );
        expect(globalCss).toMatch(
            /\.surface-raised \.field-control:not\(\.field-control--error\):hover,[\s\S]*?\.bottom-sheet-panel \.field-shell:not\(\.field-shell--error\):hover\s*{[^}]*background:\s*var\(--control-fill-hover\);/s,
        );
        expect(cssRule('.field-control--error')).toContain('background: var(--danger-soft);');
        expect(cssRule('.field-shell--error,\n.field-shell--error:has(input:focus-visible)')).toContain(
            'background: var(--danger-soft);',
        );
    });

    it('keeps Savant footer input styling in shared CSS instead of inline styles', () => {
        expect(cssRule('.savant-field-shell')).toContain('background: var(--savant-field-fill);');
        expect(cssRule('.savant-input')).toContain('background: transparent;');
        expect(cssRule('.savant-input')).toContain('border: 0;');
        expect(cssRule('.savant-placeholder')).toContain('overflow: hidden;');
        expect(cssRule('.savant-placeholder')).toContain('text-overflow: ellipsis;');
        expect(cssRule('.savant-placeholder')).toContain('white-space: nowrap;');
        expect(cssRule('.savant-submit')).toContain('width: var(--savant-submit-size);');
        expect(cssRule(".savant-submit[data-active='true']")).toContain('background: var(--accent-soft);');
    });

    it('keeps segmented control keyboard focus visible after removing borders', () => {
        expect(globalCss).toMatch(
            /\.segmented__option:focus-visible\s*{[^}]*outline:\s*none;[^}]*box-shadow:\s*inset 0 0 0 2px var\(--focus-ring\);/s,
        );
    });

    it('gives borderless field and picker surfaces visible hover feedback', () => {
        expect(
            cssRule("[data-surface][data-interactive='true']:hover:not(:disabled):not([aria-disabled='true'])"),
        ).toContain('background: var(--_surface-hover);');
        expect(globalCss).toMatch(
            /\.field-shell:not\(\.field-shell--error\):hover,[\s\S]*?{[^}]*background:\s*var\(--control-fill-hover\);/,
        );
        expect(globalCss).not.toContain('.msig-threshold-btn:hover');
        expect(globalCss).not.toContain('.validator-pill:hover');
        expect(globalCss).not.toContain('.proxy-picker');
        expect(globalCss).not.toContain('.file-picker-zone');
        expect(globalCss).not.toContain('.dev-account-row');
    });

    it('keeps confirm summary fields borderless and uses a solid accent keyboard focus state', () => {
        const rule = globalCss.match(/(?:^|\n)\.confirm-info-card\s*{([^}]*)}/s)?.[1] ?? '';
        expect(rule).toContain('background: var(--_surface-fill, var(--control-fill));');
        expect(rule).toContain('box-shadow: none;');
        expect(rule).not.toContain('border:');
        expect(globalCss).toMatch(
            /\[data-surface\]\[data-interactive='true'\]:not\(input\):not\(textarea\):not\(select\):focus-visible\s*{[^}]*background:\s*var\(--action\);[^}]*color:\s*var\(--text-on-action\);/s,
        );
        expect(globalCss).not.toMatch(
            /\[data-surface\]\[data-interactive='true'\]:not\(input\):not\(textarea\):not\(select\):focus-visible\s*{[^}]*box-shadow:/s,
        );
    });

    it('uses tokenized flat onboarding hero backgrounds', () => {
        expect(cssRule('.onboarding-hero-icon--accent')).toContain('background: var(--accent-soft);');
        expect(cssRule('.onboarding-hero-icon--vault')).toContain('background: var(--vault-soft);');
        expect(cssRule('.onboarding-hero-icon--ledger')).toContain('background: var(--ledger-soft);');
    });

    it('keeps ledger account picker layout styles in shared CSS', () => {
        expect(cssRule('.ledger-accounts-scroll')).toContain('min-height: 0;');
        expect(cssRule('.ledger-accounts-scroll')).toContain('overscroll-behavior: contain;');
        expect(cssRule('.ledger-index-field')).toContain('flex: 1 1 50%;');
        expect(cssRule('.ledger-index-field')).toContain('max-width: calc(50% - var(--sp-2) / 2);');
    });

    it('keeps derived address preview styles in shared CSS', () => {
        expect(cssRule('.derived-address-card')).toContain('background: var(--success-soft);');
        expect(cssRule('.derived-address-card')).toContain('border: none;');
        expect(cssRule('.derived-address-card__title')).toContain('color: var(--success);');
        expect(cssRule('.derived-address-card--danger')).toContain('background: var(--danger-soft);');
        expect(cssRule('.derived-address-card--danger')).toContain('border: none;');
        expect(cssRule('.derived-address-card__title--danger')).toContain('color: var(--danger);');
        expect(cssRule('.seed-confirm-row')).toContain('padding: var(--sp-1) 0;');
    });

    it('provides a forced-colors fallback', () => {
        expect(resetCss).toMatch(
            /@media \(forced-colors: active\)[^{]*{[\s\S]*?:where\(input, textarea, select\):focus-visible\s*{[^}]*outline:\s*2px solid CanvasText;/,
        );
    });
});
