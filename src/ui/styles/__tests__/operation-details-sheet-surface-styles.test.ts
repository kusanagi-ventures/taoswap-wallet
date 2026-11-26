import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
const globalCss = read('src/ui/styles/global.css');
const operationDetailsSource = read('src/ui/components/OperationDetailsSheet.tsx');
const INTERACTIVE_HOVER_SELECTOR =
    "[data-surface][data-interactive='true']:hover:not(:disabled):not([aria-disabled='true'])";
const CLOSE_HOVER_SELECTOR =
    ".operation-details-sheet__close[data-surface][data-interactive='true']:hover:not(:disabled):not([aria-disabled='true'])";
const CLOSE_HOVER_RULE =
    /\.operation-details-sheet__close\[data-surface\]\[data-interactive='true'\]:hover:not\(:disabled\):not\(\s*\[aria-disabled='true'\]\s*\)\s*{([^}]*)}/s;

function classLikeSpecificity(selector: string): number {
    return (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?:hover|disabled|not)/g) ?? []).length;
}

function cssRule(selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return globalCss.match(new RegExp(`${escaped}\\s*{([^}]*)}`, 's'))?.[1] ?? '';
}

describe('OperationDetailsSheet content surface', () => {
    it('scopes its fills and inactive segment text without borders or nested-sheet leakage', () => {
        const segmentedRule = cssRule('.operation-details-sheet__content > .segmented');
        const jsonRule = cssRule('.operation-details-sheet__content > .decoded-json-block');
        const closeRule = cssRule('.bottom-sheet-panel .operation-details-sheet__close');
        const closeHoverRule = globalCss.match(CLOSE_HOVER_RULE)?.[1] ?? '';

        expect(operationDetailsSource).toContain('operation-details-sheet__content');
        expect(operationDetailsSource).toContain('operation-details-sheet__close');
        expect(cssRule('.segmented__option')).toContain('color: var(--segmented-inactive-text, var(--text-3));');
        expect(segmentedRule).toContain('--segmented-inactive-text: var(--sheet-content-inactive-text);');
        expect(segmentedRule).toContain('background: var(--sheet-content-fill);');
        expect(jsonRule).toContain('background: var(--sheet-content-fill);');
        expect(closeRule).toContain('background: var(--sheet-content-fill);');
        expect(closeHoverRule).toContain('background: var(--sheet-secondary-hover);');
        expect(CLOSE_HOVER_SELECTOR).toBe(`.operation-details-sheet__close${INTERACTIVE_HOVER_SELECTOR}`);
        expect(classLikeSpecificity(CLOSE_HOVER_SELECTOR)).toBeGreaterThan(
            classLikeSpecificity(INTERACTIVE_HOVER_SELECTOR),
        );
        expect(globalCss.search(CLOSE_HOVER_RULE)).toBeGreaterThan(globalCss.indexOf(INTERACTIVE_HOVER_SELECTOR));
        expect(globalCss).not.toMatch(/\.operation-details-sheet__content\s+\.segmented\s*{/);
        expect(globalCss).not.toMatch(/\.operation-details-sheet__content\s+\.decoded-json-block\s*{/);
        for (const rule of [segmentedRule, jsonRule, closeRule]) {
            expect(rule).not.toMatch(/\b(?:border|outline)\s*:/);
            expect(rule).not.toMatch(/box-shadow:\s*inset/);
        }
    });
});
