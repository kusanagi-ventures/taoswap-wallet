// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/preact';
import type { WizardSelections } from '../types';
import { useFeeEstimation } from '../useFeeEstimation';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

const SIGNING_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const SELECTIONS = { multisigSigningMode: 'signatory' } as unknown as WizardSelections;

describe('useFeeEstimation', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
    });

    it('keeps the last numbers on screen while the next estimate is on its way', async () => {
        let resolvePending: ((value: unknown) => void) | undefined;
        sendMessageMock
            .mockResolvedValueOnce({ estimatedFeeRao: '127000', announcementDepositRao: '9000' })
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolvePending = resolve;
                    }),
            );

        const { result, rerender } = renderHook(
            ({ methodHex }: { methodHex: string }) =>
                useFeeEstimation(false, methodHex, null, SELECTIONS, SIGNING_ADDRESS),
            { initialProps: { methodHex: '0x0600' } },
        );
        await waitFor(() => expect(result.current.estimatedFee).toBe('127000'));

        rerender({ methodHex: '0x0601' });
        await waitFor(() => expect(resolvePending).toBeDefined());

        expect(result.current.estimatedFee).toBe('127000');
        expect(result.current.announcementDepositRao).toBe('9000');

        resolvePending?.({ estimatedFeeRao: '131000' });
        await waitFor(() => expect(result.current.estimatedFee).toBe('131000'));
    });

    it('ignores an answer that a newer estimate has already replaced', async () => {
        let resolveFirst: ((value: unknown) => void) | undefined;
        sendMessageMock
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    }),
            )
            .mockResolvedValueOnce({ estimatedFeeRao: '131000' });

        const { result, rerender } = renderHook(
            ({ methodHex }: { methodHex: string }) =>
                useFeeEstimation(false, methodHex, null, SELECTIONS, SIGNING_ADDRESS),
            { initialProps: { methodHex: '0x0600' } },
        );
        await waitFor(() => expect(resolveFirst).toBeDefined());

        rerender({ methodHex: '0x0601' });
        await waitFor(() => expect(result.current.estimatedFee).toBe('131000'));

        resolveFirst?.({ estimatedFeeRao: '127000' });
        await waitFor(() => expect(result.current.estimatedFee).toBe('131000'));
    });
});
