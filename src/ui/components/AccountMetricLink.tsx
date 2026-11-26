/**
 * Reusable popup/approval UI: AccountMetricLink.
 *
 * Renders an account metric value (e.g. balance, staked) as a subtle link that
 * navigates to the in-wallet Portfolio or Staked positions screen. Single
 * source of truth for where these metrics route. For the staked target it
 * activates the given account first so the positions screen shows it.
 */
import type { ComponentChildren } from 'preact';
import { push } from '../lib/navigate';
import { selectAccount } from '../lib/store';

export type AccountMetricTarget = 'portfolio' | 'stakes';

export interface AccountMetricLinkProps {
    target: AccountMetricTarget;
    /** Account to activate before opening the staked positions screen. */
    address?: string;
    children: ComponentChildren;
}

export function AccountMetricLink({ target, address, children }: AccountMetricLinkProps) {
    const handleClick = () => {
        if (target === 'stakes') {
            if (address) selectAccount(address);
            push('stakes');
            return;
        }
        push('portfolio');
    };

    return (
        <button type="button" class="link-subtle" onClick={handleClick}>
            {children}
        </button>
    );
}
