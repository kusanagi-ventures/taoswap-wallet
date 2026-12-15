/**
 * Openers for external web destinations. Route all such navigations through
 * `openOrFocusTab` so an already-open tab is reused instead of spawning
 * duplicates. Single source of truth for opening external taoswap.org pages.
 */
import { taoswapPortfolioUrl, urlMatchPatternsWithQuery } from '../../shared/links';
import { openOrFocusTab } from './tabs';

/** Open (or focus) the taoswap.org portfolio page for an address. */
export function openTaoswapPortfolio(address: string): void {
    const url = taoswapPortfolioUrl(address);
    void openOrFocusTab({ url, matchUrl: urlMatchPatternsWithQuery(url), logTag: '[portfolio]' });
}
