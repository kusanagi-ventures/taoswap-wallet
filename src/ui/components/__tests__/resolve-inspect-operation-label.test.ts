// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { i18n, initLanguage } from '../../../i18n';
import { UNKNOWN_CALL_DESCRIPTION } from '../../../shared/constants';
import { resolveInspectOperationLabel } from '../MultisigOperationSection';
import type { PendingMultisigOp } from '../../../shared/types';

beforeAll(async () => {
    await initLanguage();
});

const BASE_OP: PendingMultisigOp = {
    callHash: '0xcallhash',
    when: { height: 1, index: 0 },
    depositRao: '0',
    depositor: '5Depositor',
    approvals: [],
    callDataHex: '0xabcd',
    decodedCall: { palletName: 'balances', callName: 'transferKeepAlive' },
    decodedProxyWrapper: null,
};

describe('resolveInspectOperationLabel', () => {
    it('returns the call-data-unavailable status text when callDataHex is null', () => {
        const op: PendingMultisigOp = { ...BASE_OP, callDataHex: null };
        expect(resolveInspectOperationLabel(op)).toBe(i18n.t('common:multisigOp.callDataUnavailable'));
    });

    it('returns the inner call label (technical + human) for a proxy-wrapped op', () => {
        const op: PendingMultisigOp = {
            ...BASE_OP,
            decodedProxyWrapper: {
                realAddress: '5Real',
                innerCall: { palletName: 'balances', callName: 'transferKeepAlive' },
            },
        };
        expect(resolveInspectOperationLabel(op)).toBe('balances.transferKeepAlive (Transfer TAO)');
    });

    it('returns the op call label (technical + human) for a non-proxy op', () => {
        expect(resolveInspectOperationLabel(BASE_OP)).toBe('balances.transferKeepAlive (Transfer TAO)');
    });

    it('falls back to the unknown-call description when a non-proxy op has no decoded call', () => {
        const op: PendingMultisigOp = { ...BASE_OP, decodedCall: null };
        expect(resolveInspectOperationLabel(op)).toBe(UNKNOWN_CALL_DESCRIPTION);
    });

    it('falls back to the unknown-call description when the proxy wrapper inner call could not be decoded', () => {
        const op: PendingMultisigOp = {
            ...BASE_OP,
            decodedProxyWrapper: { realAddress: '5Real', innerCall: null },
        };
        expect(resolveInspectOperationLabel(op)).toBe(UNKNOWN_CALL_DESCRIPTION);
    });
});
