import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');
const tokensCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/tokens.css'), 'utf8');
const homeSource = readFileSync(resolve(process.cwd(), 'src/ui/popup/screens/Home.tsx'), 'utf8');

describe('home controls styles', () => {
    it('lets header right actions fit multiple icon buttons without stretching context menu triggers', () => {
        expect(globalCss).toMatch(
            /\.screen-header__right\s*{[^}]*width:\s*auto;[^}]*min-width:\s*var\(--header-side-slot\);[^}]*align-items:\s*center;[^}]*flex-shrink:\s*0;/s,
        );
        expect(globalCss).toMatch(
            /\.screen-header__right \.account-action-btn\s*{[^}]*width:\s*var\(--header-action-size\);[^}]*height:\s*var\(--header-action-size\);[^}]*align-self:\s*center;[^}]*padding:\s*0;/s,
        );
        expect(globalCss).toMatch(/\.screen-header__spacer\s*{[^}]*width:\s*var\(--header-side-slot\);/s);
        expect(globalCss).toMatch(
            /\.portfolio-header-visibility-toggle\s*{[^}]*width:\s*var\(--header-action-size\);[^}]*height:\s*var\(--header-action-size\);/s,
        );
    });

    it('keeps tooltip wrappers from changing segmented button geometry', () => {
        expect(globalCss).toMatch(/\.home-controls\s*{[^}]*border-radius:\s*var\(--r-md\);/s);
        expect(globalCss).not.toMatch(/\.home-controls\s*{[^}]*box-shadow:/s);
        expect(globalCss).toMatch(
            /\.home-controls \.account-pill,[\s\S]*?\.home-controls \.account-action-btn\s*{[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s,
        );
        expect(globalCss).toMatch(
            /\.home-controls__network-slot,[\s\S]*?\.home-controls__quick-slot\s*{[^}]*display:\s*flex;[^}]*align-self:\s*stretch;[^}]*flex-shrink:\s*0;/s,
        );
        expect(globalCss).toMatch(
            /\.home-controls__network-slot\s*{[^}]*box-shadow:\s*inset -1px 0 0 var\(--separator\);/s,
        );
        expect(globalCss).toMatch(
            /\.home-controls__quick-slot\s*{[^}]*box-shadow:\s*inset 1px 0 0 var\(--separator\);/s,
        );
        expect(globalCss).toMatch(
            /\.home-controls__network-slot > \.account-action-btn\s*{[^}]*border-top-right-radius:\s*0;[^}]*border-bottom-right-radius:\s*0;/s,
        );
        expect(globalCss).toMatch(
            /\.home-controls__quick-slot > \.account-action-btn\s*{[^}]*border-top-left-radius:\s*0;[^}]*border-bottom-left-radius:\s*0;/s,
        );
        expect(globalCss).toMatch(
            /\.btn\.action-link--vertical\s*{[^}]*gap:\s*var\(--sp-1\);[^}]*padding:\s*var\(--sp-2\) var\(--sp-1\);[^}]*white-space:\s*nowrap;/s,
        );
        expect(globalCss).not.toMatch(/\.btn\.action-link--vertical\s*{[^}]*overflow-wrap:\s*anywhere;/s);
    });

    it('keeps square icon buttons from inheriting horizontal button padding', () => {
        expect(homeSource).toMatch(
            /class="btn--icon-square"[\s\S]*?aria-label=\{t\('manageAccounts'\)\}[\s\S]*?<EcosystemIcon\s+name="accounts"\s+size=\{16\}/,
        );
        expect(globalCss).toMatch(/\.btn\.btn--icon-square\s*{[^}]*padding:\s*0;/s);
    });

    it('groups home actions on their tray with interaction-only fills', () => {
        expect(tokensCss).toMatch(
            /:root\s*{[\s\S]*?--surface-card:\s*color-mix\(in srgb, var\(--text-1\) var\(--mixp-card\), var\(--bg-0\)\);/,
        );
        expect(tokensCss).toMatch(
            /:root\[data-theme='light'\][\s\S]*?--surface-card:\s*color-mix\(in srgb, var\(--text-1\) var\(--mixp-card\), var\(--bg-0\)\);/,
        );
        expect(tokensCss).toMatch(/--home-action-fill:\s*transparent;/);
        expect(tokensCss).toMatch(/:root\[data-theme='light'\][\s\S]*?--home-action-fill:\s*transparent;/);
        expect(globalCss).toMatch(
            /\.home-action-grid \.btn--secondary\s*{[^}]*--_surface-fill:\s*var\(--home-action-fill\);[^}]*--_surface-hover:\s*var\(--home-action-hover\);[^}]*background:\s*var\(--home-action-fill\);/s,
        );
        expect(globalCss).not.toMatch(/\.home-action-grid \.btn--secondary\s*{[^}]*(?:border|box-shadow):/s);
    });

    it('uses the shared card surface for home controls, grouped lists, and navigation', () => {
        expect(globalCss).toMatch(/\.list-group\s*{[^}]*background:\s*var\(--surface-card\);/s);
        expect(globalCss).toMatch(/\.home-action-grid\s*{[^}]*background:\s*var\(--surface-card\);/s);
        expect(globalCss).toMatch(/\.app-shell > nav\s*{[^}]*background:\s*var\(--surface-card\);/s);
    });
});
