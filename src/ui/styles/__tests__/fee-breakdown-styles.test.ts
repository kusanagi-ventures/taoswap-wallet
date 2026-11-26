import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const componentSource = readFileSync(resolve(process.cwd(), 'src/ui/components/FeeBreakdown.tsx'), 'utf8');

function rule(selector: string): string {
    const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return globalCss.match(new RegExp(`(?:^|\\n)${escapedSelector}\\s*{(?<body>[^}]*)}`, 's'))?.groups?.body ?? '';
}

describe('FeeBreakdown styles', () => {
    it('owns the complete action appearance and interactive feedback', () => {
        const actionRule = rule('.fee-summary__action-badge');

        expect(actionRule).toContain('display: flex;');
        expect(actionRule).toContain('justify-content: flex-end;');
        expect(actionRule).toContain('padding: var(--sp-micro) var(--sp-2);');
        expect(actionRule).toContain('border-radius: var(--r-pill);');
        expect(actionRule).toContain('background: var(--action);');
        expect(actionRule).toContain('color: var(--text-on-action);');
        expect(actionRule).toContain('font-family: var(--role-medium-face);');
        expect(actionRule).toContain('font-size: var(--fs-badge);');
        expect(actionRule).not.toContain('position: absolute;');
        expect(globalCss).not.toContain('.fee-summary__action-badge .badge');
        expect(rule('.fee-summary--interactive')).toContain('cursor: pointer;');
        expect(rule('.fee-summary--interactive:focus-visible')).toContain('outline: 2px solid var(--focus-ring);');
        expect(globalCss).toMatch(
            /\.fee-summary--interactive:hover \.fee-summary__action-badge\s*{[^}]*background:\s*var\(--action-hover\);/s,
        );
    });

    it('maps fee values without accepting caller CSS classes', () => {
        expect(componentSource).not.toContain('displayClass');
        expect(componentSource).not.toContain('u-color-');
        expect(componentSource).toContain('<DataSummary');
    });
});
