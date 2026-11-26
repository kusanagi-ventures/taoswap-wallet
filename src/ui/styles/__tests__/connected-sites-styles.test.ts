import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/global.css'), 'utf8');

describe('connected sites styles', () => {
    it('keeps the site and its pending approvals on one shared control surface', () => {
        expect(globalCss).toMatch(
            /\.connected-site-card\s*{[^}]*overflow:\s*hidden;[^}]*background:\s*var\(--control-fill\);[^}]*border-radius:\s*var\(--r-md\);/s,
        );
        expect(globalCss).toMatch(
            /\.connected-site-card > \.site-card\s*{[^}]*--_surface-fill:\s*transparent;[^}]*--_surface-hover:\s*var\(--control-fill-hover\);[^}]*border-radius:\s*0;/s,
        );
        expect(globalCss).toMatch(
            /\.connected-site-pending\s*{[^}]*border-top:\s*1px solid var\(--separator\);[^}]*background:\s*var\(--surface-control-nested\);/s,
        );
    });

    it('owns the shared origin icon size in one class', () => {
        expect(globalCss).toMatch(
            /\.site-card__icon\s*{[^}]*width:\s*var\(--icon-xl\);[^}]*height:\s*var\(--icon-xl\);[^}]*font-size:\s*var\(--fs-sm\);/s,
        );
    });
});
