import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');

describe('token row group styles', () => {
    it('separates adjacent grouped rows and removes dividers around hover or selection', () => {
        expect(globalCss).toMatch(
            /\.list-group \.list-row \+ \.list-row\s*{[^}]*box-shadow:\s*inset 0 1px 0 var\(--separator\);/s,
        );
        expect(globalCss).toMatch(
            /\.list-group \.list-row\[data-interactive='true'\]:hover\s*{[^}]*background:\s*var\(--_surface-hover\);[^}]*box-shadow:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.list-group \.list-row\[data-interactive='true'\]:hover \+ \.list-row\s*{[^}]*box-shadow:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.list-group \.list-row\[data-selected='true'\]\s*{[^}]*background:\s*var\(--_surface-fill\);[^}]*box-shadow:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.list-group \.list-row\[data-selected='true'\] \+ \.list-row\s*{[^}]*box-shadow:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.home-account-overview \.list-row \+ \.list-row::before\s*{[^}]*left:\s*calc\(var\(--sp-2\) \+ var\(--token-icon-size\) \+ var\(--sp-3\)\);[^}]*background:\s*var\(--separator\);/s,
        );
        expect(globalCss).toMatch(/\.list-group \.option-desc\s*{[^}]*color:\s*var\(--text-2\);/s);
        expect(globalCss).toMatch(
            /\.home-account-overview \.list-row\[data-interactive='true'\]:hover::before,[\s\S]*?content:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /:root\[data-theme='light'\] \.home-account-overview \.token-icon\s*{[^}]*background:\s*var\(--surface-control\);[^}]*color:\s*var\(--text-2\);/s,
        );
        expect(globalCss).toMatch(
            /:root\[data-theme='light'\] \.home-account-overview \.list-row\[data-interactive='true'\]:hover \.token-icon\s*{[^}]*background:\s*var\(--surface-pressed\);[^}]*color:\s*var\(--accent-text\);/s,
        );
        expect(globalCss).toMatch(/\.discover-page \.list-group \.list-row \+ \.list-row\s*{[^}]*box-shadow:\s*none;/s);
    });

    it('keeps Quick Controls rows on the shared account-list row height', () => {
        expect(globalCss).toMatch(
            /\.quick-controls-sheet__row\s*{[^}]*min-height:\s*var\(--ali-h\);[^}]*height:\s*var\(--ali-h\);[^}]*padding:\s*0 var\(--sp-3\) 0 0;/s,
        );
        expect(globalCss).toMatch(
            /\.quick-controls-sheet__row > svg:first-child\s*{[^}]*padding:\s*0 calc\(\(var\(--ali-h\) - var\(--nav-icon-size\)\) \/ 2\);/s,
        );
        expect(globalCss).toMatch(/\.quick-controls-sheet__row--danger\s*{[^}]*color:\s*var\(--danger\);/s);
        expect(globalCss).toMatch(
            /\.quick-controls-sheet__row--disabled,[\s\S]*?\.quick-controls-sheet__row:disabled\s*{[^}]*opacity:\s*var\(--disabled-picker-content-opacity\);[^}]*pointer-events:\s*none;/s,
        );
    });
});
