/**
 * Initial popup route stack resolution for externally opened routed screens.
 */
import type { ScreenName } from '../../lib/navigate';

const ADD_ACCOUNT_CHILD_ROUTES: Partial<Record<ScreenName, true>> = {
    'account-ledger': true,
    'account-vault': true,
};

export function getInitialRoutedScreenStack(requested: ScreenName): readonly ScreenName[] {
    if (ADD_ACCOUNT_CHILD_ROUTES[requested]) {
        return ['home', 'add-account', requested];
    }
    return [requested];
}
