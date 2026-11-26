/**
 * Popup/sidepanel helper: open (or focus/re-navigate) the single reusable
 * "Inspect on chain" tab. Reuses `openOrFocusTab` and the shared page contract
 * so opening details for a second operation re-navigates the same tab.
 */
import { openOrFocusTab } from './tabs';
import { urlMatchPatternsWithQuery } from '../../shared/links';
import {
    OPERATION_DETAILS_PAGE_PATH,
    buildOperationDetailsQuery,
    type OperationDetailsParams,
} from '../../shared/operation-details';

const LOG_TAG = '[operation-details]';

/** Opens the standalone on-chain details tab for a completed operation. */
export async function openOperationDetailsTab(params: OperationDetailsParams): Promise<void> {
    const { webext } = await import('../../platform/browser');
    const base = webext.runtime.getURL(OPERATION_DETAILS_PAGE_PATH);
    const url = `${base}?${buildOperationDetailsQuery(params)}`;
    await openOrFocusTab({
        url,
        matchUrl: urlMatchPatternsWithQuery(base),
        navigateOnReuse: true,
        logTag: LOG_TAG,
    });
}
