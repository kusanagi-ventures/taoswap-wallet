/**
 * Unit tests for HighlightedJsonBlock (highlighted-json-block.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { initLanguage, i18n } from '../../../i18n';

import { HighlightedJsonBlock } from '../ui';

beforeAll(async () => {
    await initLanguage();
});

afterEach(() => {
    cleanup();
});

describe('HighlightedJsonBlock', () => {
    it('renders safe shared syntax content with its copy action', () => {
        const json = '{\n  "html": "<img src=x>",\n  "count": -2.5e-4,\n  "ready": true\n}';
        const { container } = render(<HighlightedJsonBlock json={json} />);

        const code = container.querySelector('pre.json-code.decoded-json-block__pre');
        expect(code?.textContent).toBe(json);
        expect(code?.querySelector('.json-code__key')?.textContent).toContain('"html"');
        expect(code?.querySelector('.json-code__string')?.textContent).toBe('"<img src=x>"');
        expect(code?.querySelector('.json-code__number')?.textContent).toBe('-2.5e-4');
        expect(code?.querySelector('.json-code__literal')?.textContent).toBe('true');
        expect(code?.querySelector('img')).toBeNull();

        const actions = container.querySelectorAll('.decoded-json-block__action');
        expect(actions).toHaveLength(1);
        expect(screen.getByRole('button', { name: i18n.t('common:copyJson') }).className).toContain('copy-btn');
    });
});
