/**
 * Each UI window loads the stylesheet once.
 *
 * Before this, every window pulled CSS in twice — a `<link>` to the tokens in the HTML head, and
 * an `import '../styles/global.css'` in the entry bundle, which pulls the same tokens in again.
 * Vite keeps both paths, so the built stylesheet carried two copies of the tokens and two copies
 * of every `@font-face`; the minifier folded the duplicate rule blocks together and hid all of it
 * except the font faces. One `<link>` in the head is the whole contract: it is render-blocking,
 * so it also covers the inline `<style>` in each head, which reads tokens such as `--bg-0`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const uiDir = resolve(root, 'src/ui');

/** Every window with its own HTML entry. */
const windows = readdirSync(uiDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => {
        try {
            readFileSync(resolve(uiDir, name, 'index.html'));
            return true;
        } catch {
            return false;
        }
    });

const read = (...parts: string[]) => readFileSync(resolve(uiDir, ...parts), 'utf8');

describe('stylesheet entry', () => {
    it('covers every window that has an HTML entry', () => {
        expect(windows.sort()).toEqual([
            'approval',
            'ledger-auth',
            'operation-details',
            'popup',
            'sidepanel',
            'tab',
            'vault-scan',
            'webauthn',
        ]);
    });

    // The shell is drawn in `#app`, which the flex body of a tab shrinks to nothing: a tab without this rule stays black.
    it.each(['ledger-auth', 'operation-details', 'vault-scan', 'webauthn'])('gives the tab %s its width', (tab) => {
        expect(read(tab, 'index.html')).toMatch(/#app\s*{[^}]*width:\s*100%;/s);
    });

    it('links the stylesheet from the head, once, in every window', () => {
        for (const window of windows) {
            const links = [...read(window, 'index.html').matchAll(/<link[^>]+rel="stylesheet"[^>]*>/g)].map(
                (match) => match[0],
            );

            expect(links, window).toHaveLength(1);
            expect(links[0], window).toContain('href="../styles/global.css"');
        }
    });

    it('never pulls a stylesheet through the entry bundle as well', () => {
        // A second path into the CSS graph is a second copy in the build.
        for (const window of windows) {
            expect(read(window, 'main.tsx'), window).not.toMatch(/^import\s+'[^']*\.css';$/m);
        }
    });

    it('keeps the linked stylesheet self-contained', () => {
        // The one link has to bring everything, so global.css owns the imports.
        expect(readFileSync(resolve(root, 'src/ui/styles/global.css'), 'utf8')).toMatch(
            /^@import '\.\/tokens\.css';\n@import '\.\/reset\.css';\n@import '\.\/utilities\.css';/,
        );
    });
});
