/**
 * Unit tests for external-link openers (src/ui/lib/__tests__/external-links.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { taoAppPortfolioUrl, urlMatchPatternsWithQuery } from '../../../shared/links';

const { openOrFocusTabMock } = vi.hoisted(() => ({ openOrFocusTabMock: vi.fn() }));
vi.mock('../tabs', () => ({
    openOrFocusTab: (...args: unknown[]) => openOrFocusTabMock(...args),
}));

import { openTaoAppPortfolio } from '../external-links';

beforeEach(() => {
    openOrFocusTabMock.mockReset();
});

describe('openTaoAppPortfolio', () => {
    it('opens or focuses the portfolio tab with query-tolerant match patterns', () => {
        const address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        const url = taoAppPortfolioUrl(address);

        openTaoAppPortfolio(address);

        expect(openOrFocusTabMock).toHaveBeenCalledTimes(1);
        expect(openOrFocusTabMock).toHaveBeenCalledWith({
            url,
            matchUrl: urlMatchPatternsWithQuery(url),
            logTag: '[portfolio]',
        });
    });
});
