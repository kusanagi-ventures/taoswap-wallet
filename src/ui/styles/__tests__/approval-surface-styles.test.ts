import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_CHARS } from '../../components/TruncatedAddress';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

function ruleBody(pattern: RegExp): string {
    return globalCss.match(pattern)?.[1] ?? '';
}

describe('approval surface styles', () => {
    it('uses approval surface tokens for dApp cards and rows', () => {
        expect(tokensCss).toMatch(/--approval-card:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--approval-row:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--approval-row-hover:\s*[^;]+;/);
        expect(tokensCss).toMatch(/--approval-row-active:\s*[^;]+;/);
        expect(globalCss).toMatch(
            /\[data-ui-mode='approval'\] \.sign-card,[\s\S]*?{[^}]*background:\s*var\(--approval-card\);/s,
        );
        expect(globalCss).toMatch(
            /\[data-ui-mode='approval'\] \.multisig-op-trigger\s*{[^}]*background:\s*var\(--approval-row\);/s,
        );
    });

    it('does not globally flatten semantic badges inside approval screens', () => {
        expect(globalCss).not.toMatch(
            /\[data-ui-mode='approval'\][^{]*\.badge[^{]*{[^}]*border-color:\s*transparent;/s,
        );
    });

    it('preserves selected approval row fill during enabled compound hover', () => {
        expect(ruleBody(/\[data-ui-mode='approval'\] \[data-surface='row'\]\s*{([^}]*)}/s)).toContain(
            '--_surface-hover: var(--approval-row-hover);',
        );
        expect(globalCss).toContain(
            ".list-row--compound:has(> [data-interactive='true']:not(:disabled):not([aria-disabled='true'])):hover",
        );
        expect(
            ruleBody(
                /\.list-row--compound\[data-selected='true'\]:has\([\s\S]*?> \[data-interactive='true'\]:not\(:disabled\):not\(\[aria-disabled='true'\]\)[\s\S]*?\):hover\s*{([^}]*)}/s,
            ),
        ).toContain('background: var(--_surface-fill);');

        const selected = ruleBody(
            /\[data-ui-mode='approval'\] \[data-surface='row'\]\[data-selected='true'\]\s*{([^}]*)}/s,
        );
        expect(selected).toContain('--_surface-fill: var(--approval-row-active);');
        expect(selected).toContain('background: var(--_surface-fill);');
    });

    it('keeps sign-wizard account pickers on shared surfaces with sheet-owned row states', () => {
        const pickerSurface = ruleBody(/\[data-ui-mode='approval'\] \.sign-layout \.picker-surface\s*{([^}]*)}/s);
        expect(pickerSurface).toContain('gap: var(--sp-2);');
        expect(pickerSurface).toContain('min-height: auto;');
        expect(pickerSurface).toContain('padding: var(--sp-2);');
        expect(pickerSurface).toContain('border-radius: var(--r-sm);');
        expect(globalCss).toMatch(/\[data-ui-mode='approval'\] \.sign-picker-content\s*{/);
        expect(globalCss).not.toMatch(/(?:^|\n)\.sign-picker-content\s*{/);

        const sheetRow = ruleBody(/\[data-ui-mode='approval'\] \.bottom-sheet-panel \.sign-picker-row\s*{([^}]*)}/s);
        expect(sheetRow).toContain('--_surface-fill: var(--sheet-row);');
        expect(sheetRow).toContain('--_surface-hover: var(--sheet-row-hover);');

        const selectedSheetRow = ruleBody(
            /\[data-ui-mode='approval'\] \.bottom-sheet-panel \.sign-picker-row\[data-selected='true'\]\s*{([^}]*)}/s,
        );
        expect(selectedSheetRow).toContain('--_surface-fill: var(--sheet-row-active);');
        expect(globalCss).not.toContain('.sign-sheet-list');
    });

    it('shares wallet account typography declarations with approval account summaries', () => {
        expect(globalCss).toMatch(
            /\.account-label,\s*\[data-ui-mode='approval'\] \.account-info-card__label\s*{[^}]*font-weight:\s*var\(--role-body-weight\);[^}]*font-size:\s*var\(--fs-sm\);/s,
        );
        expect(globalCss).toMatch(
            /\[data-ui-mode='approval'\] \.account-info-card__label\s*{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s,
        );
        expect(globalCss).toMatch(
            /\.account-address,\s*\[data-ui-mode='approval'\] \.account-info-card__address\s*{[^}]*font-size:\s*var\(--fs-supporting\);[^}]*font-family:\s*var\(--role-address-face\);[^}]*font-weight:\s*var\(--role-address-weight\);/s,
        );
    });

    it('dims only incapable account identity while preserving warning and Copy affordances', () => {
        expect(globalCss).toMatch(
            /\[data-ui-mode='approval'\] \.sign-picker-row\.is-disabled \.identicon,[\s\S]*?\.account-info-card__text,[\s\S]*?\.account-info-card__balance\s*{[^}]*opacity:\s*var\(--disabled-picker-content-opacity\);/s,
        );
        expect(globalCss).not.toMatch(
            /\[data-ui-mode='approval'\] \.sign-picker-row\.is-disabled (?:\.copy-btn|\.badge)[^{]*\{[^}]*opacity:/s,
        );
    });

    it('keeps amount review cards separated from following detail cards', () => {
        expect(globalCss).toMatch(/\.sign-amount-card \+ \.sign-card\s*{[^}]*margin-top:\s*var\(--sp-2\);/s);
    });

    it('ends a party row with its account, whose address keeps a width of its own', () => {
        const value = ruleBody(/\n\.sign-party-value\s*{([^}]*)}/s);
        expect(value).toContain('margin-left: auto;');
        expect(value).toContain('text-align: right;');
        // The row is as tall before its name arrives as after.
        expect(value).toContain('min-height: calc((var(--fs-sm) + var(--fs-supporting)) * var(--lh-normal));');
        expect(ruleBody(/\.sign-party-value \.account-info-card__text\s*{([^}]*)}/s)).toContain('flex: 0 1 auto;');
        const address = ruleBody(/\.sign-party-value \.account-info-card__address\s*{([^}]*)}/s);
        expect(address).toContain(`width: calc(${MAX_CHARS}ch + 1px);`);
        expect(address).toContain('max-width: 100%;');
    });

    it('gives an address alone the size and the ink of a name, in every window', () => {
        const alone = ruleBody(/\n\.account-info-card__address:only-child\s*{([^}]*)}/s);
        expect(alone).toContain('font-size: var(--fs-sm);');
        expect(alone).toContain('color: var(--text-1);');
    });

    it('stacks approval origin badges vertically against the right edge', () => {
        expect(globalCss).toMatch(
            /\.approval-origin__badges\s*{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*align-items:\s*flex-end;[^}]*gap:\s*var\(--sp-1\);/s,
        );
    });
});
