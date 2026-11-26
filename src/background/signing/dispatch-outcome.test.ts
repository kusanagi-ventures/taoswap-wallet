import { describe, expect, it } from 'vitest';
import { verifyDispatchOutcome } from './dispatch';
import type { InclusionEvent, RawDecodedCall } from '../chain';

const chain = { decodeModuleError: () => 'Balances.InsufficientBalance' };
const transfer: RawDecodedCall = { palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} };
const proxy: RawDecodedCall = { palletName: 'Proxy', methodName: 'proxy', args: {}, innerCalls: [transfer] };
const multisig: RawDecodedCall = { palletName: 'Multisig', methodName: 'as_multi', args: {}, innerCalls: [proxy] };
const event = (section: string, method: string, result?: unknown, index = 3): InclusionEvent => ({
    phase: { isApplyExtrinsic: true, asApplyExtrinsic: index },
    event: {
        section,
        method,
        data: { length: result === undefined ? 0 : 1, ...(result === undefined ? {} : { result }) },
    },
});
const success = event('system', 'ExtrinsicSuccess');
const ok = { success: true, value: undefined };
const err = { success: false, value: { type: 'BadOrigin' } };

describe('positive scoped dispatch evidence', () => {
    it('requires the exact index and a decoded call', () => {
        expect(verifyDispatchOutcome([success], undefined, transfer, chain).outcome).toBe('unknown');
        expect(verifyDispatchOutcome([success], 3, undefined, chain).outcome).toBe('unknown');
        expect(verifyDispatchOutcome([], 3, transfer, chain).outcome).toBe('unknown');
        expect(verifyDispatchOutcome([success], 3, transfer, chain).outcome).toBe('success');
    });
    it('rejects an inner Err even with outer ExtrinsicSuccess', () => {
        expect(verifyDispatchOutcome([event('proxy', 'ProxyExecuted', err), success], 3, proxy, chain)).toMatchObject({
            outcome: 'failure',
            error: expect.stringContaining('BadOrigin'),
        });
    });
    it('does not accept absent, null or malformed required wrapper results', () => {
        for (const result of [null, {}, { type: 'Other' }]) {
            expect(
                verifyDispatchOutcome([event('proxy', 'ProxyExecuted', result), success], 3, proxy, chain).outcome,
            ).toBe('unknown');
        }
        expect(verifyDispatchOutcome([success], 3, proxy, chain).outcome).toBe('unknown');
    });
    it('ignores foreign successes and failures', () => {
        expect(verifyDispatchOutcome([success, event('proxy', 'ProxyExecuted', ok, 2)], 3, proxy, chain).outcome).toBe(
            'unknown',
        );
        expect(
            verifyDispatchOutcome([success, event('proxy', 'ProxyExecuted', err, 2)], 3, transfer, chain).outcome,
        ).toBe('success');
    });
    it('requires positive evidence from every nested wrapper', () => {
        expect(
            verifyDispatchOutcome([success, event('multisig', 'MultisigExecuted', ok)], 3, multisig, chain).outcome,
        ).toBe('unknown');
        expect(
            verifyDispatchOutcome(
                [event('proxy', 'ProxyExecuted', ok), event('multisig', 'MultisigExecuted', ok), success],
                3,
                multisig,
                chain,
            ),
        ).toEqual({ outcome: 'success', execution: 'executed' });
        const nested = { ...proxy, innerCalls: [proxy] };
        expect(verifyDispatchOutcome([success, event('proxy', 'ProxyExecuted', ok)], 3, nested, chain).outcome).toBe(
            'unknown',
        );
    });
    it('distinguishes a multisig approval from execution', () => {
        expect(verifyDispatchOutcome([event('multisig', 'NewMultisig'), success], 3, multisig, chain)).toEqual({
            outcome: 'success',
            execution: 'approval',
        });
    });
    it('requires utility completion and rejects partial failure', () => {
        const batch: RawDecodedCall = {
            palletName: 'Utility',
            methodName: 'batch_all',
            args: { calls: [{ type: 'Proxy', value: { type: 'proxy', value: {} } }] },
            innerCalls: [proxy],
        };
        expect(verifyDispatchOutcome([success, event('proxy', 'ProxyExecuted', ok)], 3, batch, chain).outcome).toBe(
            'unknown',
        );
        expect(
            verifyDispatchOutcome(
                [success, event('proxy', 'ProxyExecuted', ok), event('utility', 'BatchCompleted')],
                3,
                batch,
                chain,
            ).outcome,
        ).toBe('success');
        expect(
            verifyDispatchOutcome([success, event('utility', 'BatchCompleted')], 3, { ...batch, args: {} }, chain)
                .outcome,
        ).toBe('unknown');
        expect(verifyDispatchOutcome([success, event('utility', 'BatchInterrupted')], 3, batch, chain).outcome).toBe(
            'failure',
        );
    });
});
