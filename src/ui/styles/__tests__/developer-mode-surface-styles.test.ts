import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');

describe('developer mode surface styles', () => {
    it('uses the standard control surface for developer setting blocks', () => {
        expect(globalCss).toMatch(/\.dev-surface-card\s*{[^}]*background:\s*var\(--control-fill\);/s);
        expect(globalCss).toMatch(
            /\[data-surface\]\[data-interactive='true'\]:hover:not\(:disabled\):not\(\[aria-disabled='true'\]\)\s*{[^}]*background:\s*var\(--_surface-hover\);/s,
        );
    });
});
