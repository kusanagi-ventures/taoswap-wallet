import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');

describe('unlock layout styles', () => {
    it('keeps the Savant footer close to the bottom edge without changing the top spacing', () => {
        expect(globalCss).toMatch(/\.unlock-screen\s*{[^}]*padding:\s*var\(--sp-4\) 0 var\(--sp-2\);/s);
    });

    it('reserves a stable control-height slot for pending approvals', () => {
        expect(globalCss).toMatch(
            /\.unlock-screen__pending-slot\s*{[^}]*min-height:\s*var\(--ali-h\);[^}]*display:\s*flex;/s,
        );
        expect(globalCss).toMatch(/\.unlock-screen__pending\s*{[^}]*min-height:\s*var\(--ali-h\);/s);
    });

    it('softens only the dark-theme passkey hover', () => {
        expect(globalCss).toMatch(
            /:root\[data-theme='dark'\] \.unlock-screen \.auth-confirm__passkey:hover:not\(:disabled\)\s*{[^}]*background:\s*color-mix\(in srgb, var\(--action\) 88%, var\(--surface-hover\)\);/s,
        );
    });
});
