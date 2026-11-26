/**
 * Unit tests for HighlightedJsonBlock Savant action (highlighted-json-block.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { initLanguage, i18n } from '../../../i18n';

const { openOrFocusTabMock } = vi.hoisted(() => ({ openOrFocusTabMock: vi.fn() }));
vi.mock('../../lib/tabs', () => ({
    openOrFocusTab: (...args: unknown[]) => openOrFocusTabMock(...args),
}));

import { HighlightedJsonBlock } from '../ui';
import { taoAppSavantUrl, TAO_APP_SAVANT_MATCH_PATTERNS } from '../../../shared/links';
import { buildSavantExplainQuery } from '../../../shared/savant';
import { getLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});

afterEach(() => {
    cleanup();
    openOrFocusTabMock.mockReset();
});

describe('HighlightedJsonBlock Savant action', () => {
    it('renders safe shared syntax content and gives both actions one presentation hook', () => {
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
        expect(actions).toHaveLength(2);
        expect(screen.getByRole('button', { name: i18n.t('common:copyJson') }).className).toContain('copy-btn');
    });

    it('opens Savant with built query (no extra context)', () => {
        const json = '{"call":"transfer","value":1}';
        render(<HighlightedJsonBlock json={json} />);

        fireEvent.click(screen.getByRole('button', { name: i18n.t('common:explainWithSavant') }));

        const expectedQuery = buildSavantExplainQuery({
            contextLines: [],
            subject: json,
            language: getLanguage(),
        });
        expect(openOrFocusTabMock).toHaveBeenCalledTimes(1);
        expect(openOrFocusTabMock).toHaveBeenCalledWith({
            url: taoAppSavantUrl(expectedQuery),
            matchUrl: TAO_APP_SAVANT_MATCH_PATTERNS,
            navigateOnReuse: true,
            logTag: '[savant]',
        });
    });

    it('includes savantContextLines in the built query', () => {
        const json = '{"call":"stake"}';
        const ctx = ['Source: dApp sign request', 'Network: Finney'];
        render(<HighlightedJsonBlock json={json} savantContextLines={ctx} />);

        fireEvent.click(screen.getByRole('button', { name: i18n.t('common:explainWithSavant') }));

        const expectedQuery = buildSavantExplainQuery({
            contextLines: ctx,
            subject: json,
            language: getLanguage(),
        });
        expect(openOrFocusTabMock).toHaveBeenCalledWith(
            expect.objectContaining({ url: taoAppSavantUrl(expectedQuery) }),
        );
    });
});
