import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

describe('staking surface styles', () => {
    it('does not keep removed staking tab chrome styles', () => {
        expect(globalCss).not.toMatch(/\.stake-form-tabs\s*{/);
    });

    it('keeps stake form scroll content clear of the footer separator', () => {
        expect(globalCss).toMatch(/\.stake-form-content\s*{[^}]*padding-bottom:\s*var\(--sp-2\);/s);
    });

    it('defines card, control, and nested control surface roles for staking hierarchy', () => {
        expect(tokensCss).toMatch(/--surface-card:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--surface-control:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--surface-control-nested:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--control-fill:\s*var\(--surface-control\);/);
    });

    it('keeps subnet and validator pickers on nested control surfaces', () => {
        expect(globalCss).toMatch(/\.stake-token-chip\s*{[^}]*background:\s*var\(--surface-control-nested\);/s);
        expect(globalCss).toMatch(/\.validator-pill\s*{[^}]*background:\s*var\(--surface-control-nested\);/s);
        expect(globalCss).toMatch(
            /\[data-surface\]\[data-interactive='true'\]:hover:not\(:disabled\):not\(\[aria-disabled='true'\]\)\s*{[^}]*background:\s*var\(--_surface-hover\);/s,
        );
        expect(globalCss).toMatch(
            /\.validator-pill--locked:hover\s*{[^}]*background:\s*var\(--surface-control-nested\);/s,
        );
        expect(globalCss).toMatch(/\.picker-surface\.subnet-summary-card\s*{[^}]*align-items:\s*flex-start;/s);
    });

    it('separates amount column from token picker with a spacing token gap', () => {
        expect(globalCss).toMatch(/\.stake-card-row1\s*{[^}]*gap:\s*var\(--sp-2\);/s);
    });

    it('reserves solid action styling for staking tabs and max control', () => {
        expect(globalCss).toMatch(/\.segmented__option--active\s*{[^}]*background:\s*var\(--action\);/s);
        expect(globalCss).toMatch(/\.stake-max-link\s*{[^}]*background:\s*var\(--action\);/s);
        expect(globalCss).toMatch(/\.stake-max-link:hover\s*{[^}]*background:\s*var\(--action-hover\);/s);
    });

    it('keeps subnet price badges opaque and readable', () => {
        expect(globalCss).toMatch(
            /\.stake-card__price-badge\s*{[^}]*background:\s*var\(--action\);[^}]*color:\s*var\(--text-on-action\);/s,
        );
    });

    it('keeps Max chip compact next to the balance row', () => {
        expect(globalCss).toMatch(/\.stake-max-link\s*{[^}]*font-size:\s*var\(--fs-xs\);/s);
        expect(globalCss).toMatch(/\.stake-max-link\s*{[^}]*font-weight:\s*var\(--role-medium-weight\);/s);
        expect(globalCss).toMatch(/\.stake-max-link\s*{[^}]*padding:\s*var\(--sp-1\) var\(--sp-1\);/s);
        expect(globalCss).not.toMatch(/\.stake-max-link\s*{[^}]*font-size:\s*var\(--fs-sm\);/s);
    });

    it('keeps operation details text and chevron pinned to opposite sides', () => {
        expect(globalCss).toMatch(/\.btn\.stake-operation-details-button\s*{[^}]*justify-content:\s*space-between;/s);
        expect(globalCss).toMatch(/\.btn\.stake-operation-details-button\s*>\s*span\s*{[^}]*text-align:\s*left;/s);
    });

    it('keeps proxy execution sheet descriptions readable', () => {
        expect(globalCss).toMatch(/\.execution-sheet-hint\s*{[^}]*font-size:\s*var\(--fs-sm\);/s);
        expect(globalCss).not.toMatch(/\.execution-sheet-hint,\s*\.staking-proxy-sheet-context\s*{[^}]*font-size:/s);
    });

    it('keeps the sliding indicator opaque and the active option transparent for smooth animation', () => {
        expect(globalCss).toMatch(/\.segmented__indicator\s*{[^}]*background:\s*var\(--action\);/s);
        expect(globalCss).toMatch(
            /\.segmented--sliding \.segmented__option--active\s*{[^}]*background:\s*transparent;/s,
        );
    });

    it('keeps approval sliding segmented controls on the shared indicator styling', () => {
        expect(globalCss).toMatch(
            /\[data-ui-mode='approval'\] \.segmented--sliding \.segmented__option--active\s*{[^}]*background:\s*transparent;/s,
        );
        expect(globalCss).toMatch(/\.segmented__indicator\s*{[^}]*background:\s*var\(--action\);/s);
    });

    it('uses readable foreground tokens on solid action surfaces', () => {
        expect(globalCss).toMatch(/\.segmented__option--active\s*{[^}]*color:\s*var\(--text-on-action\);/s);
        expect(globalCss).toMatch(/\.stake-max-link\s*{[^}]*color:\s*var\(--text-on-action\);/s);
        expect(globalCss).not.toMatch(/\.segmented__option--active\s*{[^}]*color:\s*var\(--accent-text/);
        expect(globalCss).not.toMatch(/\.stake-token-chip\s*{[^}]*background:\s*var\(--action\);/);
        expect(globalCss).not.toMatch(/\.validator-pill\s*{[^}]*background:\s*var\(--action\);/);
    });

    it('keeps inactive segmented hover neutral instead of accent text', () => {
        expect(globalCss).toMatch(/\.segmented__option:not\(:disabled\):hover\s*{[^}]*color:\s*var\(--text-1\);/s);
        expect(globalCss).not.toMatch(/\.segmented__option:not\(:disabled\):hover\s*{[^}]*accent-text/);
        expect(globalCss).toMatch(/\.segmented__option:focus-visible\s*{[^}]*color:\s*var\(--text-1\);/s);
    });

    it('uses a fill-only control-selection affordance for validator nudge state', () => {
        expect(globalCss).toMatch(
            /\.validator-pill--nudge\s*{[^}]*background:\s*var\(--control-selection-soft\);[^}]*box-shadow:\s*none;/s,
        );
    });
    it('keeps staking execution mode control thin and uppercase like form labels', () => {
        expect(globalCss).toMatch(/\.staking-execution-mode\s*{/);
        expect(globalCss).toMatch(
            /\.staking-execution-mode \.segmented__option\s*{[^}]*font-size:\s*var\(--fs-segment-dense\);/s,
        );
        expect(globalCss).toMatch(/\.staking-execution-mode \.segmented__option\s*{[^}]*font-family:\s*inherit;/s);
        expect(globalCss).toMatch(/\.staking-execution-mode \.segmented__option\s*{[^}]*text-transform:\s*uppercase;/s);
        // An option that does outgrow its segment makes the control taller, it does not spill.
        expect(globalCss).toMatch(/\.segmented__option\s*{[^}]*min-height:\s*var\(--seg-h\);/s);
        expect(globalCss).not.toMatch(/\.segmented__option\s*{[^}]*[;{]\s*height:\s*var\(--seg-h\);/s);
        expect(globalCss).toMatch(/\.segmented__option-wrap\s*{/);
        expect(globalCss).toMatch(/\.segmented__option-wrap > \.segmented__tip\s*{/);
        expect(globalCss).toMatch(
            /\.stake-swap-arrow-btn:disabled\s*{[^}]*opacity:\s*var\(--disabled-picker-content-opacity\);/s,
        );
    });
});
