import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

describe('account selected styles', () => {
    it('uses background-only selection without an outline ring', () => {
        expect(globalCss).toMatch(
            /\[data-surface\]\[data-selected='true'\]\s*{[^}]*--_surface-fill:\s*var\(--control-fill-active\);/s,
        );
        expect(globalCss).toMatch(/\.account-list-item\.is-selected\s*{[^}]*box-shadow:\s*none;/s);
        expect(globalCss).toMatch(
            /\.account-list-item\[data-selected='true'\] \.account-action-btn\s*{[^}]*background:\s*var\(--surface-raised\);/s,
        );
        expect(globalCss).not.toMatch(/\.account-list-item\.is-selected\s*{[^}]*inset 0 0 0 1px var\(--accent-line\)/s);
    });

    it('keeps account context triggers distinct across row states', () => {
        expect(tokensCss).toMatch(/--account-row-action-fill:\s*var\(--surface-card\);/);
        expect(tokensCss).toMatch(/--account-row-action-hover:\s*var\(--surface-hover\);/);
        expect(tokensCss).toMatch(
            /:root\[data-theme='light'\][\s\S]*?--account-row-action-fill:\s*var\(--surface-card\);/,
        );
        expect(tokensCss).toMatch(
            /:root\[data-theme='light'\]\s*{[^}]*--account-row-action-hover:\s*var\(--surface-hover\);/s,
        );
        expect(globalCss).toMatch(
            /\.account-list-item \.account-action-btn\s*{[^}]*background:\s*var\(--account-row-action-fill\);/s,
        );
        expect(globalCss).toMatch(
            /\.account-list-item \.account-action-btn:hover\s*{[^}]*background:\s*var\(--account-row-action-hover\);/s,
        );
        expect(globalCss).not.toMatch(/\.account-list-item \.account-action-btn\s*{[^}]*(?:border|box-shadow):/s);
    });

    it('keeps account badges square and full-height in every account list container', () => {
        expect(globalCss).toMatch(/\.account-list-item \.badge-blocks\s*{[^}]*height:\s*100%;[^}]*margin:\s*0;/s);
        expect(globalCss).toMatch(/\.account-list-item \.badge-blocks > \*\s*{[^}]*height:\s*100%;/s);
        expect(globalCss).toMatch(/\.badge-block\s*{[^}]*height:\s*100%;[^}]*aspect-ratio:\s*1;/s);
    });

    it('owns disabled account opacity once on the native primary action', () => {
        // The picker's disabled level is the product-wide one, not a private number.
        expect(tokensCss).toMatch(/--opacity-disabled:\s*0\.42;/);
        expect(tokensCss).toMatch(/--disabled-picker-content-opacity:\s*var\(--opacity-disabled\);/);
        expect(globalCss).toMatch(
            /\.account-list-item__main:disabled\s*{[^}]*opacity:\s*var\(--disabled-picker-content-opacity\);/s,
        );
        expect(globalCss).not.toMatch(
            /\.account-list-item\.is-disabled \.ali-identity,[\s\S]*?\.account-list-item\.is-disabled \.badge-blocks\s*{[^}]*opacity:/s,
        );
    });
});
