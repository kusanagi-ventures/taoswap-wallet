/**
 * Unit tests for the "View block details" tab opener (src/ui/lib/__tests__/operation-details-tab.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { urlMatchPatternsWithQuery } from '../../../shared/links';
import {
    OPERATION_DETAILS_PAGE_PATH,
    buildOperationDetailsQuery,
    type OperationDetailsParams,
} from '../../../shared/operation-details';

const { openOrFocusTabMock, getURLMock } = vi.hoisted(() => ({
    openOrFocusTabMock: vi.fn(),
    getURLMock: vi.fn((path: string) => `chrome-extension://id/${path}`),
}));

vi.mock('../tabs', () => ({
    openOrFocusTab: (...args: unknown[]) => openOrFocusTabMock(...args),
}));

vi.mock('../../../platform/browser', () => ({
    webext: { runtime: { getURL: (path: string) => getURLMock(path) } },
}));

import { openOperationDetailsTab } from '../operation-details-tab';

const PARAMS: OperationDetailsParams = {
    variant: 'single',
    txHash: '0xtx',
    blockHash: '0xblock',
    genesisHash: '0xgenesis',
    rpcEndpoint: 'wss://node:443',
};

beforeEach(() => {
    openOrFocusTabMock.mockReset();
    getURLMock.mockClear();
});

describe('openOperationDetailsTab', () => {
    it('opens the standalone page URL and re-navigates a single reusable tab', async () => {
        await openOperationDetailsTab(PARAMS);

        const base = `chrome-extension://id/${OPERATION_DETAILS_PAGE_PATH}`;
        expect(getURLMock).toHaveBeenCalledWith(OPERATION_DETAILS_PAGE_PATH);
        expect(openOrFocusTabMock).toHaveBeenCalledTimes(1);
        expect(openOrFocusTabMock).toHaveBeenCalledWith({
            url: `${base}?${buildOperationDetailsQuery(PARAMS)}`,
            matchUrl: urlMatchPatternsWithQuery(base),
            navigateOnReuse: true,
            logTag: '[operation-details]',
        });
    });
});
