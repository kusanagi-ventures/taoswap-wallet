/**
 * Lock-aware route stack resolution for routes opened from outside the popup app.
 */
import type { PopupState } from '../../../shared/types';
import type { ScreenName } from '../../lib/navigate';
import { getInitialRoutedScreenStack } from './routedScreenStack';

export const EXTERNAL_ROUTE_GUARD_BYPASS_SCREENS: readonly ScreenName[] = [
    'welcome',
    'create-password',
    'create-seed',
    'verify-seed',
    'import-seed',
    'onboard-ledger',
    'onboard-vault',
    'forgot-password',
    'restore-backup',
];

export function resolveExternalRouteStack(requested: ScreenName, state: PopupState): readonly ScreenName[] {
    const canBypassVaultGuard = EXTERNAL_ROUTE_GUARD_BYPASS_SCREENS.includes(requested);

    if (!state.hasVault && !canBypassVaultGuard) {
        return ['welcome'];
    }

    if (state.hasVault && state.isLocked && requested !== 'unlock' && !canBypassVaultGuard) {
        return ['unlock'];
    }

    return getInitialRoutedScreenStack(requested);
}
