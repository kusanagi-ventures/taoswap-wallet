import { describe, expect, it } from 'vitest';
import { getApproveButtonVariant } from '../StepConfirm';

describe('getApproveButtonVariant', () => {
    it('forces the danger affordance for raw message signing regardless of signer', () => {
        expect(getApproveButtonVariant({ isRaw: true, hasLedgerError: false, isQrSigner: false })).toBe('danger');
        expect(getApproveButtonVariant({ isRaw: true, hasLedgerError: true, isQrSigner: false })).toBe('danger');
        expect(getApproveButtonVariant({ isRaw: true, hasLedgerError: false, isQrSigner: true })).toBe('danger');
    });

    it('reflects the active hardware signer for verifiable transactions', () => {
        expect(getApproveButtonVariant({ isRaw: false, hasLedgerError: true, isQrSigner: false })).toBe('ledger');
        expect(getApproveButtonVariant({ isRaw: false, hasLedgerError: false, isQrSigner: true })).toBe('vault');
        expect(getApproveButtonVariant({ isRaw: false, hasLedgerError: false, isQrSigner: false })).toBe('primary');
    });
});
