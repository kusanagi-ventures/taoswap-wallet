import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A `var(--x)` whose token is never declared, and which carries no fallback, is dropped at
 * computed-value time: the property silently keeps its inherited or initial value. The rule
 * still reads correctly in the stylesheet, so the missing hover, colour or tracking is
 * invisible both on screen and in review. This guards the whole class at once.
 */
const STYLE_DIR = resolve(process.cwd(), 'src/ui/styles');
const read = (file: string) => readFileSync(resolve(STYLE_DIR, file), 'utf8');

const tokensCss = read('tokens.css');
const consumerCss = ['global.css', 'utilities.css', 'reset.css'].map(read).join('\n');
const allCss = `${tokensCss}\n${consumerCss}`;

/** Tokens a rule sets on itself or on its subtree — component-local, not theme-wide. */
function locallyDeclared(css: string): Set<string> {
    return new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name.slice(2)));
}

/** `var(--x)` references that supply no fallback, so an undeclared token cannot degrade. */
function unguardedReferences(css: string): Map<string, number> {
    const references = new Map<string, number>();
    for (const match of css.matchAll(/var\(\s*--([\w-]+)\s*\)/g)) {
        const name = match[1];
        const line = css.slice(0, match.index).split('\n').length;
        if (!references.has(name)) references.set(name, line);
    }
    return references;
}

describe('token references', () => {
    it('declares every token that a rule reads without a fallback', () => {
        const declared = locallyDeclared(allCss);
        const missing = [...unguardedReferences(consumerCss)]
            .filter(([name]) => !declared.has(name))
            .map(([name, line]) => `--${name} (first read around line ${line})`);

        expect(missing, 'tokens read by a rule but never declared anywhere').toEqual([]);
    });

    it('actually catches an undeclared token', () => {
        // Without this the first test could pass by finding nothing to look at.
        const declared = locallyDeclared(tokensCss);
        const synthetic = '.probe { color: var(--definitely-not-a-token); }';
        const missing = [...unguardedReferences(synthetic)].filter(([name]) => !declared.has(name));

        expect(missing.map(([name]) => name)).toEqual(['definitely-not-a-token']);
    });

    it('ignores a reference that carries its own fallback', () => {
        const declared = locallyDeclared(tokensCss);
        const guarded = '.probe { color: var(--also-not-a-token, var(--text-3)); }';
        const missing = [...unguardedReferences(guarded)].filter(([name]) => !declared.has(name));

        // `--text-3` resolves, and the outer name is never read unguarded, so nothing is reported.
        expect(missing.map(([name]) => name)).toEqual([]);
    });
});
