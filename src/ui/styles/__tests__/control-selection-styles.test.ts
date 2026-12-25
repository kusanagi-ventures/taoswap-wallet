import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const resetCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/reset.css'), 'utf8');

function cssRule(selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return globalCss.match(new RegExp(`${escaped}\\s*{([^}]*)}`, 's'))?.[1] ?? '';
}

describe('control selection styles', () => {
    it('uses the shared row selection contract for radio controls', () => {
        expect(cssRule("[data-surface][data-selected='true']")).toContain(
            '--_surface-fill: var(--control-fill-active);',
        );
        expect(cssRule(".list-row[data-selected='true'] .radio-dot")).toContain(
            'border-color: var(--control-selection);',
        );
        expect(cssRule('.radio-dot-inner')).toContain('background: var(--control-selection);');
    });

    it('uses the control selection token for checkboxes and toggles', () => {
        expect(cssRule('.checkbox-box')).toContain('background: var(--surface-pressed);');
        expect(cssRule('.checkbox-box')).toContain('border: 0;');
        expect(cssRule('.checkbox-box--checked')).toContain(
            'background: var(--checkbox-color, var(--control-selection));',
        );
        expect(cssRule('.checkbox-box:has(.checkbox-input:focus-visible)')).toContain(
            'outline: 2px solid var(--focus-ring);',
        );
        expect(cssRule('.checkbox-input:disabled')).toContain('cursor: default;');
        expect(cssRule('.toggle-switch--on .toggle-switch__track')).toContain('background: var(--control-selection);');
        expect(cssRule('.toggle-switch--on .toggle-switch__track::before')).toContain(
            'background: var(--control-selection-ink);',
        );
        expect(cssRule('.select-checkbox')).toContain('background: var(--surface-pressed);');
        expect(cssRule('.select-checkbox')).toContain('border: 0;');
        expect(cssRule('.select-checkbox--checked')).toContain('background: var(--control-selection);');
    });

    it('left-aligns every semantic switch label', () => {
        expect(resetCss).toMatch(/button\[role='switch'\]\s*{[^}]*text-align:\s*left;/s);
    });

    it('keeps the label of a chosen option readable under the pointer', () => {
        const [any, chosen] = ['.segmented__option', '.segmented__option--active'].map(
            (option) => `${option}:not(:disabled):hover`,
        );
        expect(cssRule(chosen)).toContain('color: var(--text-on-action);');
        expect(globalCss.indexOf(chosen)).toBeGreaterThan(globalCss.indexOf(any));
    });

    it('uses the control selection token for home action icon hover', () => {
        expect(cssRule('.action-link--vertical:hover svg')).toContain('color: var(--control-selection);');
        expect(cssRule('.action-link--vertical:hover svg')).toContain('stroke: var(--control-selection);');
    });

    it('uses dedicated danger ghost tokens for destructive secondary actions', () => {
        expect(cssRule('.btn--ghost-danger')).toContain('background: var(--danger-ghost-bg);');
        expect(cssRule('.btn--ghost-danger')).toContain('color: var(--danger-ghost-text);');
        expect(cssRule('.btn--ghost-danger')).not.toContain('border');
        expect(cssRule('.btn--ghost-danger:hover:not(:disabled)')).toContain(
            'background: var(--danger-ghost-bg-hover);',
        );
        expect(cssRule('.btn--ghost-danger:active:not(:disabled)')).toContain(
            'background: var(--danger-ghost-bg-active);',
        );
        expect(cssRule('.btn--ghost-danger:focus-visible')).toContain('0 0 0 2px var(--focus-ring);');
    });
});
