import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');

function themeBlock(selector: string): string {
    const start = tokensCss.indexOf(selector);
    if (start < 0) throw new Error(`Missing theme block: ${selector}`);
    const open = tokensCss.indexOf('{', start);
    const close = tokensCss.indexOf('\n}', open);
    return tokensCss.slice(open + 1, close);
}

describe('app shell background styling', () => {
    const dark = themeBlock(':root {');
    const light = themeBlock(":root[data-theme='light']");
    const deepSubnet = themeBlock(":root[data-theme='deep-subnet']");
    const rich = themeBlock(":root[data-theme='rich']");

    it('uses flat page surfaces for app and approval shells', () => {
        expect(globalCss).toMatch(/\.app-shell\s*{[^}]*background:\s*var\(--surface-page\);/s);
        expect(globalCss).toMatch(/\.app-shell > nav\s*{[^}]*background:\s*var\(--surface-card\);/s);
        expect(globalCss).toMatch(/\.approval-shell-content\s*{[^}]*background:\s*var\(--surface-page\);/s);
        expect(globalCss).toMatch(/\[data-surface='overlay'\]\s*{[^}]*--_surface-fill:\s*var\(--sheet-surface\);/s);
    });

    it('does not keep unused shell gradient tokens in any theme', () => {
        for (const block of [dark, deepSubnet, rich]) {
            expect(block).not.toContain('--bg-gradient');
            expect(block).not.toContain('--shell-glow');
            expect(block).not.toContain('--shell-veil');
        }
        expect(light).not.toContain('--bg-gradient');
    });
});
