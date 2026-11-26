import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');

describe('navbar state styles', () => {
    it('keeps non-active hover distinct from the active tab', () => {
        expect(globalCss).toMatch(
            /\.navbar-btn\s*{[^}]*color:\s*var\(--navbar-text\);[^}]*border-radius:\s*0;[^}]*background var\(--duration-fast\);/s,
        );
        expect(globalCss).toMatch(
            /\.navbar-btn:not\(\[data-active\]\):hover\s*{[^}]*background:\s*var\(--control-fill-hover\);[^}]*color:\s*var\(--text-1\);/s,
        );
        expect(globalCss).not.toMatch(/\.navbar-btn\[data-active\]\s*{[^}]*background:/s);
        expect(globalCss).not.toMatch(/\.navbar-btn\[data-active\]:hover\s*{/s);
    });

    it('uses the shared selection token for navbar indicators', () => {
        expect(globalCss).toMatch(/\.navbar-btn\[data-active\]\s*{[^}]*color:\s*var\(--control-selection\);/s);
        expect(globalCss).toMatch(/\.navbar-badge\s*{[^}]*background:\s*var\(--control-selection\);/s);
        expect(globalCss).toMatch(/\.navbar-badge\s*{[^}]*color:\s*var\(--control-selection-ink\);/s);
        expect(globalCss).toMatch(/\.navbar-btn::after\s*{[^}]*background:\s*var\(--control-selection\);/s);
    });

    it('uses warning styling for pending approval badges on the Wallet tab', () => {
        expect(globalCss).toMatch(/\.navbar-badge--warning\s*{[^}]*background:\s*var\(--warning\);/s);
        expect(globalCss).toMatch(/\.navbar-badge--warning\s*{[^}]*color:\s*var\(--warning-on-solid\);/s);
        expect(globalCss).toMatch(/\.navbar-badge--pending\s*{[^}]*background:\s*var\(--control-selection\);/s);
    });

    it('keeps dark-theme active navbar icons white', () => {
        const darkNavbarRule = globalCss.match(
            /:root:not\(\[data-theme\]\)\s+\.navbar-btn\[data-active\]\s+\.navbar-icon,[^}]*color:\s*var\(--text-1\);[^}]*}/s,
        )?.[0];

        expect(darkNavbarRule).toContain(":root[data-theme='dark'] .navbar-btn[data-active] .navbar-icon");
        expect(darkNavbarRule).toContain(":root[data-theme='dark'] .navbar-btn[data-active] .navbar-label");
        expect(darkNavbarRule).not.toContain('.navbar-btn:hover');
    });

    it('uses the stronger light accent for active navbar content', () => {
        const lightNavbarRule = globalCss.match(
            /:root\[data-theme='light'\]\s+\.navbar-btn\[data-active\]\s+\.navbar-icon,[^}]*color:\s*var\(--accent-text\);[^}]*}/s,
        )?.[0];

        expect(lightNavbarRule).toContain(":root[data-theme='light'] .navbar-btn[data-active] .navbar-label");
        expect(lightNavbarRule).not.toContain('.navbar-btn:hover');
    });
});
