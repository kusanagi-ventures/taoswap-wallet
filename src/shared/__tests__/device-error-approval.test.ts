/**
 * Unit tests for shouldKeepApprovalPendingOnDeviceError.
 */
import { describe, expect, it } from 'vitest';
import {
    shouldKeepApprovalPendingOnDeviceError,
    shouldKeepApprovalPendingOnLedgerError,
    LEDGER_ERROR,
    LedgerError,
} from '../ledger-errors';

describe('shouldKeepApprovalPendingOnDeviceError', () => {
    it('returns true for retryable Ledger errors', () => {
        const err = new LedgerError({ code: LEDGER_ERROR.DEVICE_BUSY, message: 'busy' });
        expect(shouldKeepApprovalPendingOnDeviceError(err)).toBe(true);
    });

    it('returns true for LEDGER_USER_REJECTED', () => {
        const err = new LedgerError({ code: LEDGER_ERROR.USER_REJECTED, message: 'rejected' });
        expect(shouldKeepApprovalPendingOnDeviceError(err)).toBe(true);
    });

    it('returns true for LEDGER_APP_NOT_OPEN', () => {
        const err = new LedgerError({ code: LEDGER_ERROR.APP_NOT_OPEN, message: 'not open' });
        expect(shouldKeepApprovalPendingOnDeviceError(err)).toBe(true);
    });

    it('returns true for QrSigningCancelledError', () => {
        const err = new Error('QR signing was cancelled.');
        err.name = 'QrSigningCancelledError';
        expect(shouldKeepApprovalPendingOnDeviceError(err)).toBe(true);
    });

    it('returns false for generic Error', () => {
        expect(shouldKeepApprovalPendingOnDeviceError(new Error('boom'))).toBe(false);
    });

    it('returns false for null/undefined', () => {
        expect(shouldKeepApprovalPendingOnDeviceError(null)).toBe(false);
        expect(shouldKeepApprovalPendingOnDeviceError(undefined)).toBe(false);
    });

    it('returns false for string', () => {
        expect(shouldKeepApprovalPendingOnDeviceError('some error')).toBe(false);
    });

    it('delegates Ledger checks to shouldKeepApprovalPendingOnLedgerError', () => {
        const ledgerErr = new LedgerError({ code: LEDGER_ERROR.METADATA_MISMATCH, message: 'mm' });
        expect(shouldKeepApprovalPendingOnLedgerError(ledgerErr)).toBe(true);
        expect(shouldKeepApprovalPendingOnDeviceError(ledgerErr)).toBe(true);
    });
});
