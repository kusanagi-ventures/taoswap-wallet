import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

const tokensCss = read('src/ui/styles/tokens.css');
const globalCss = read('src/ui/styles/global.css');
const uiSource = read('src/ui/components/ui.tsx');
const operationDetailsSource = read('src/ui/operation-details/OperationDetailsPage.tsx');

describe('JSON surfaces', () => {
    it('uses one safe Preact syntax renderer in both JSON surfaces', () => {
        expect(uiSource).toContain('export function JsonSyntax');
        expect(uiSource).toContain('<JsonSyntax json={json} class="decoded-json-block__pre" />');
        expect(operationDetailsSource).toContain('<JsonSyntax json={json} class="json-panel__pre" />');
        expect(operationDetailsSource).not.toContain('dangerouslySetInnerHTML');
        expect(operationDetailsSource).not.toContain('highlightJson');
        expect(operationDetailsSource).not.toContain('escapeHtml');
    });

    it('owns one tokenized code surface and action presentation', () => {
        expect(tokensCss).toContain('--role-code-face: var(--font-mono);');
        expect(tokensCss).toContain('--type-code: var(--role-code-weight) var(--fs-supporting) / var(--lh-normal)');
        expect(globalCss).toMatch(/\.json-code\s*{[^}]*overflow-wrap:\s*anywhere;[^}]*font:\s*var\(--type-code\);/s);
        expect(globalCss).toMatch(/\.json-code\s*{[^}]*color:\s*var\(--text-2\);/s);
        expect(globalCss).toMatch(/\.json-panel__pre\s*{(?![^}]*color:)[^}]*overflow:\s*auto;/s);
        expect(globalCss).toMatch(/\.decoded-json-block__action\s*{[^}]*width:\s*var\(--json-action-size\);/s);
        expect(globalCss).toMatch(
            /\.copy-btn\.decoded-json-block__action\s*{[^}]*width:\s*var\(--json-action-size\);[^}]*height:\s*var\(--json-action-size\);/s,
        );
        expect(globalCss).toMatch(
            /\.decoded-json-block__action\.copy-btn--copied,[\s\S]*?\.decoded-json-block__action\.copy-btn--copied:focus-visible\s*{[^}]*color:\s*var\(--success\);/,
        );
        expect(globalCss).toMatch(
            /\.decoded-json-block__action\.copy-btn--copied:hover,[\s\S]*?\.decoded-json-block__action\.copy-btn--copied:focus-visible\s*{[^}]*background:\s*var\(--bg-3\);/,
        );
        expect(uiSource).toContain('class="decoded-json-block__action"');
        expect(uiSource).toContain('bubbleClass="tooltip-bubble--savant"');
    });

    it('removes the obsolete overlay, ancestor, and duplicate syntax paths', () => {
        expect(globalCss).not.toContain('.decoded-json-block__savant-btn');
        expect(globalCss).not.toContain('.decoded-json-block__actions .copy-btn--icon-only.copy-btn--sm');
        expect(globalCss).not.toContain('.bottom-sheet-panel .decoded-json-block');
        expect(globalCss).not.toContain('body:has(.bottom-sheet-panel .decoded-json-block');
        expect(globalCss).not.toMatch(/\.json-(?:key|str|num|null|bracket|lit)\s*{/);
        expect(globalCss).toContain('.tooltip-bubble--savant');
    });
});
