/**
 * Openers for external web destinations. Route all such navigations through
 * `openOrFocusTab` so an already-open tab is reused instead of spawning
 * duplicates. Single source of truth for opening external tao.app pages.
 */
import { taoAppPortfolioUrl, urlMatchPatternsWithQuery } from '../../shared/links';
import { openOrFocusTab } from './tabs';

/** Open (or focus) the tao.app portfolio page for an address. */
export function openTaoAppPortfolio(address: string): void {
    const url = taoAppPortfolioUrl(address);
    void openOrFocusTab({ url, matchUrl: urlMatchPatternsWithQuery(url), logTag: '[portfolio]' });
}
