import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

describe('discover subnet list styles', () => {
    it('balances name and compact numeric columns', () => {
        // The three data columns exist once and the header composes the star column onto them,
        // so a width change cannot move the header without moving the data under it.
        expect(globalCss).toMatch(
            /\.discover-page\s*{[^}]*--discover-grid-data:\s*minmax\(104px,\s*1fr\)\s*92px\s*78px;/s,
        );
        expect(globalCss).toMatch(
            /\.discover-page\s*{[^}]*--discover-grid-template:\s*14px var\(--discover-grid-data\);/s,
        );
        expect(globalCss).toMatch(
            /\.discover-page \.discover-row__action\s*{[^}]*grid-template-columns:\s*var\(--discover-grid-data\);/s,
        );
        expect(globalCss.match(/minmax\(104px, 1fr\) 92px 78px/g)).toHaveLength(1);
        expect(globalCss).toMatch(/\.discover-table-header\s*{[^}]*column-gap:\s*var\(--sp-2\);/s);
        expect(globalCss).toMatch(/\.discover-page \.discover-row\s*{[^}]*column-gap:\s*var\(--sp-2\);/s);
        expect(globalCss).toMatch(
            /\.discover-page \.discover-row__metric\s*{[^}]*color:\s*var\(--text-2\);[^}]*font-size:\s*var\(--fs-xs\);/s,
        );
        expect(globalCss).toMatch(
            /\.discover-page \.discover-row__price > span\s*{[^}]*font-family:\s*var\(--role-amount-face\);[^}]*font-weight:\s*var\(--role-amount-weight\);/s,
        );
    });

    it('uses a transparent flat list with hover and no header divider', () => {
        expect(globalCss).toMatch(/\.discover-page \.column-header\s*{[^}]*border-bottom:\s*0;/s);
        expect(globalCss).toMatch(
            /\.discover-page \.list-group\s*{[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.discover-page \.list-row\s*{[^}]*background:\s*transparent;[^}]*border:\s*0;[^}]*box-shadow:\s*none;[^}]*padding:\s*var\(--sp-2\);/s,
        );
        expect(globalCss).toMatch(/\.discover-page \.list-row \+ \.list-row\s*{[^}]*box-shadow:\s*none;/s);
        expect(globalCss).toMatch(
            /\[data-surface\]\[data-interactive='true'\]:hover:not\(:disabled\):not\(\[aria-disabled='true'\]\)\s*{[^}]*background:\s*var\(--_surface-hover\);/s,
        );
        expect(globalCss).toMatch(/\.discover-page \.discover-row__action\s*{[^}]*grid-column:\s*2 \/ -1;/s);
    });

    it('uses accent text for the active discover sort control and selected menu items', () => {
        expect(globalCss).toMatch(/\.column-header__sort-btn\[data-active\]\s*{[^}]*color:\s*var\(--accent-text\);/s);
        expect(globalCss).toMatch(/\.menu-item\[data-selected='true'\]\s*{[^}]*color:\s*var\(--accent-text\);/s);
        expect(globalCss).toMatch(/\.menu-item\[data-selected='true'\]\s*{[^}]*box-shadow:\s*none;/s);
        expect(globalCss).toMatch(
            /\.menu-item\[data-selected='true'\] \.context-menu-item__icon\s*{[^}]*color:\s*var\(--accent\);/s,
        );
    });

    it('uses the Discover filter menu visual standard for every context menu', () => {
        expect(globalCss).toMatch(
            /\.context-menu\s*{[^}]*width:\s*max-content;[^}]*min-width:\s*0;[^}]*max-width:\s*calc\(var\(--popup-w\) - \(var\(--_pad-x\) \* 2\)\);[^}]*overflow-x:\s*auto;/s,
        );
        expect(globalCss).toMatch(
            /\.context-menu-item\s*{[^}]*position:\s*relative;[^}]*display:\s*grid;[^}]*white-space:\s*nowrap;/s,
        );
    });

    it('keeps discover context menu overrides limited to positioning', () => {
        expect(globalCss).toMatch(
            /\.discover-page \.context-menu--discover\s*{[^}]*position:\s*absolute;[^}]*top:\s*calc\(100% \+ var\(--sp-1\)\);[^}]*z-index:\s*var\(--z-menu\);/s,
        );
        expect(globalCss).not.toMatch(/\.discover-page \.context-menu--discover\s*{[^}]*background:/s);
        expect(globalCss).not.toMatch(/\.discover-page \.context-menu--discover\s*{[^}]*width:\s*max-content;/s);
    });

    it('uses readable semantic market trend colors by theme', () => {
        // Market direction is a status. Both directions read from the status palette in the base
        // block, so every theme inherits one definition and neither can drift into a hand-picked
        // hex that nobody contrast-checks.
        expect(tokensCss).toMatch(
            /:root\s*{[^}]*--discover-trend-up:\s*var\(--success\);[^}]*--discover-trend-down:\s*var\(--danger\);/s,
        );
        for (const theme of ['light', 'deep-subnet', 'rich']) {
            expect(tokensCss, `${theme} must not redeclare a trend colour`).not.toMatch(
                new RegExp(`:root\\[data-theme='${theme}'\\]\\s*{[^}]*--discover-trend-(?:up|down):`, 's'),
            );
        }
        // The flat list owns its hover ground; the shared control hover is too heavy to carry
        // status text.
        expect(tokensCss).toMatch(/--discover-row-hover:\s*color-mix\(in srgb, var\(--text-1\) 9%, var\(--bg-0\)\);/);
        expect(globalCss).toMatch(
            /\.discover-page \.list-row\s*{[^}]*--_surface-hover:\s*var\(--discover-row-hover\);/s,
        );
        expect(globalCss).toMatch(
            /\.discover-page \.change-badge\.u-color-success\s*{[^}]*color:\s*var\(--discover-trend-up, var\(--success\)\);/s,
        );
        expect(globalCss).toMatch(
            /\.discover-page \.change-badge\.u-color-danger\s*{[^}]*color:\s*var\(--discover-trend-down, var\(--danger\)\);/s,
        );
    });
});
