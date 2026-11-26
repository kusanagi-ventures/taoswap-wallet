import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

function rule(selector: string): string {
    const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return globalCss.match(new RegExp(`(?:^|\\n)${escapedSelector}\\s*{(?<body>[^}]*)}`, 's'))?.groups?.body ?? '';
}

describe('DataSummary styles', () => {
    it('owns the shared surface and responsive geometry', () => {
        expect(rule('.data-summary')).toContain('padding: var(--sp-2);');
        expect(rule('.data-summary')).toContain('background: var(--surface-card);');
        expect(rule('.data-summary')).toContain('border-radius: var(--r-md);');
        expect(rule('.data-summary')).toContain('gap: var(--sp-1);');
        expect(rule('.data-summary__row')).toContain('grid-template-columns: minmax(0, 1fr) auto;');
        expect(rule('.data-summary__row')).toContain('column-gap: var(--sp-2);');
        expect(rule('.data-summary__row')).toContain('align-items: center;');
        expect(rule('.data-summary__row')).toContain('min-block-size: var(--inline-action-size-sm);');
        expect(tokensCss).toContain('--inline-action-size-sm: 18px;');
        expect(globalCss).not.toMatch(/\[data-ui-mode=[^\]]+\][^{]*\.data-summary/);
    });

    it('owns supporting, amount, and address typography', () => {
        const sharedTextRule = rule('.data-summary__label,\n.data-summary__value');
        expect(sharedTextRule).toContain('font-family: var(--role-medium-face);');
        expect(sharedTextRule).toContain('font-size: var(--fs-supporting);');
        expect(sharedTextRule).toContain('font-weight: var(--role-medium-weight);');
        expect(rule('.data-summary__label')).toContain('letter-spacing: var(--ls-wide);');
        expect(rule('.data-summary__label')).toContain('text-transform: uppercase;');
        expect(globalCss).toMatch(
            /\.data-summary__value\s*{[^}]*color:\s*var\(--text-1\);[^}]*font-variant-numeric:\s*tabular-nums;/s,
        );
        expect(rule('.data-summary__value--amount')).toContain('font-family: var(--role-amount-face);');
        expect(rule('.data-summary__value--amount')).toContain('font-weight: var(--role-amount-weight);');
        expect(rule('.data-summary__value--address')).toContain('font-family: var(--role-address-face);');
        expect(rule('.data-summary__value--address')).toContain('font-weight: var(--role-address-weight);');
    });

    it('owns separators, notes, and semantic tones', () => {
        expect(rule('.data-summary__row--header')).toContain('border-bottom: 1px solid var(--separator);');
        expect(rule('.data-summary__row--total')).toContain('border-top: 1px solid var(--separator-strong);');
        expect(rule('.data-summary__row--note .data-summary__label')).toContain('grid-column: 1 / -1;');
        expect(rule('.data-summary__value--success')).toContain('color: var(--success);');
        expect(rule('.data-summary__value--caution')).toContain('color: var(--caution);');
        expect(rule('.data-summary__value--warning')).toContain('color: var(--warning);');
        expect(rule('.data-summary__value--danger')).toContain('color: var(--danger);');
    });
});
