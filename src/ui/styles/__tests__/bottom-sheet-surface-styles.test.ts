import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

function ruleBody(pattern: RegExp): string {
    return globalCss.match(pattern)?.[1] ?? '';
}

describe('bottom sheet surface styles', () => {
    it('uses a dedicated sheet surface ladder instead of page/card defaults', () => {
        expect(tokensCss).toMatch(/--sheet-surface:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--sheet-row:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--sheet-row-active:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--sheet-secondary-hover:\s*[^;]+;/);
        expect(globalCss).toMatch(/\[data-surface='overlay'\]\s*{[^}]*--_surface-fill:\s*var\(--sheet-surface\);/s);
        expect(globalCss).toMatch(
            /\.bottom-sheet-panel \.account-list-item,[\s\S]*?{[^}]*background:\s*var\(--sheet-row\);/s,
        );
        expect(globalCss).toMatch(
            /\.bottom-sheet-panel \[data-surface='row'\]\[data-selected='true'\]\s*{[^}]*--_surface-fill:\s*var\(--sheet-row-active\);/s,
        );
        expect(globalCss).toMatch(/\.u-sheet-sticky-top\s*{[^}]*background:\s*var\(--sheet-surface\);/s);
        expect(globalCss).not.toMatch(/\.u-sheet-sticky-top\s*{[^}]*background:\s*var\(--bg-elevated\);/s);
    });

    it('keeps secondary sheet button hover visually distinct from the idle fill', () => {
        expect(globalCss).toMatch(
            /\.bottom-sheet-panel \.btn--secondary:hover:not\(:disabled\)\s*{[^}]*background:\s*var\(--sheet-secondary-hover\);/s,
        );
        expect(tokensCss).not.toMatch(
            /--sheet-secondary:\s*var\(--bg-3\);\s*--sheet-secondary-hover:\s*var\(--bg-3\);/,
        );
        expect(tokensCss).not.toMatch(/--sheet-secondary:\s*#ffffff;\s*--sheet-secondary-hover:\s*#ffffff;/);
    });

    it('uses the card surface for sheet rows across themes', () => {
        expect(tokensCss).toMatch(/--sheet-row:\s*var\(--surface-card\);/);
        expect(tokensCss).not.toMatch(/--sheet-row:\s*var\(--surface-control\);/);
        expect(tokensCss).not.toMatch(/--sheet-row:\s*#252a32;/);
    });

    it('lets compound rows inherit base and sheet hover contexts from the row surface', () => {
        expect(ruleBody(/\[data-surface='row'\]\s*{([^}]*)}/s)).toContain(
            '--_surface-hover: var(--control-fill-hover);',
        );
        expect(ruleBody(/\.bottom-sheet-panel \[data-surface='row'\]\s*{([^}]*)}/s)).toContain(
            '--_surface-hover: var(--sheet-row-hover);',
        );

        const compoundHover = ruleBody(
            /\.list-row--compound:has\(> \[data-interactive='true'\]:not\(:disabled\):not\(\[aria-disabled='true'\]\)\):hover\s*{([^}]*)}/s,
        );
        expect(compoundHover).toContain('background: var(--_surface-hover);');
        expect(compoundHover).not.toContain('--_surface-hover:');
    });

    it('gives sheet and menu overlays shared semantic elevation without passive borders', () => {
        expect(tokensCss).toMatch(/--shadow-overlay:\s*[^;]+;/);
        expect(globalCss).toMatch(/\.bottom-sheet-panel\s*{[^}]*box-shadow:\s*var\(--shadow-overlay\);/s);
        expect(globalCss).toMatch(/\.menu-surface\s*{[^}]*box-shadow:\s*var\(--shadow-overlay\);/s);
        expect(globalCss).not.toMatch(/\.bottom-sheet-panel\s*{[^}]*border(?:-top)?:/s);
        expect(globalCss).not.toMatch(/\.menu-surface\s*{[^}]*border:/s);
    });
});
