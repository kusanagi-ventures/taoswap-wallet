/**
 * Unit tests for ledger-is-app-open-flow (src/shared/__tests__/ledger-is-app-open-flow.test.ts).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { LEDGER_ERROR, ledgerConnectSetupWaitMessage } from '../ledger-errors';
import { reduceLedgerIsAppOpenSuccess } from '../ledger-is-app-open-flow';

describe('reduceLedgerIsAppOpenSuccess', () => {
    it('treats open:true as ready', () => {
        expect(reduceLedgerIsAppOpenSuccess({ open: true, version: '1.0.0' })).toEqual({
            appOpen: true,
            errorCode: null,
            errorMessage: '',
        });
    });

    it('treats deviceLocked as LEDGER_LOCKED', () => {
        const r = reduceLedgerIsAppOpenSuccess({ open: false, deviceLocked: true });
        expect(r.appOpen).toBe(false);
        expect(r.errorCode).toBe(LEDGER_ERROR.LOCKED);
        expect(r.errorMessage).toContain('locked');
    });

    it('falls back to APP_NOT_OPEN when open is false without deviceLocked (legacy payloads)', () => {
        const r = reduceLedgerIsAppOpenSuccess({ open: false });
        expect(r.appOpen).toBe(false);
        expect(r.errorCode).toBe(LEDGER_ERROR.APP_NOT_OPEN);
        expect(r.errorMessage).toMatch(/polkadot|open/i);
    });
});

describe('ledgerConnectSetupWaitMessage', () => {
    it('returns locked copy for LEDGER_LOCKED', () => {
        const msg = ledgerConnectSetupWaitMessage(LEDGER_ERROR.LOCKED);
        expect(msg).toContain('PIN');
    });

    it('returns Polkadot copy otherwise', () => {
        const msg = ledgerConnectSetupWaitMessage(LEDGER_ERROR.APP_NOT_OPEN);
        expect(msg).toMatch(/polkadot|open/i);
        expect(ledgerConnectSetupWaitMessage(null)).toMatch(/polkadot|open/i);
    });
});
