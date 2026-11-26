/**
 * Maps `ledger_is_app_open` results into UI flow state (open vs locked vs wrong app).
 */
import { LEDGER_ERROR, mapLedgerError } from './ledger-errors';
import type { LedgerErrorCode } from './ledger-errors';
import type { LedgerIsAppOpenResult } from './messages';

/** Ledger readiness as shown in onboarding / connect flows. */
export interface LedgerIsAppOpenFlowState {
    appOpen: boolean;
    errorCode: LedgerErrorCode | null;
    errorMessage: string;
}

/** Maps a successful `ledger_is_app_open` payload to popup flow state (aligned with ledger-manager.js: locked vs ready). */
export function reduceLedgerIsAppOpenSuccess(result: LedgerIsAppOpenResult): LedgerIsAppOpenFlowState {
    if (result.open) {
        return { appOpen: true, errorCode: null, errorMessage: '' };
    }
    if (result.deviceLocked) {
        return {
            appOpen: false,
            errorCode: LEDGER_ERROR.LOCKED,
            errorMessage: mapLedgerError({ code: LEDGER_ERROR.LOCKED }),
        };
    }
    return {
        appOpen: false,
        errorCode: LEDGER_ERROR.APP_NOT_OPEN,
        errorMessage: mapLedgerError({ code: LEDGER_ERROR.APP_NOT_OPEN }),
    };
}
