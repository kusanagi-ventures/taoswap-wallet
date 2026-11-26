// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { useSecretCopyWarningSession } from '../useSecretCopyWarningSession';

describe('useSecretCopyWarningSession', () => {
    it('opens once for an unacknowledged revision and opens again for a new revision', () => {
        const onAcknowledgedRevisionChange = vi.fn();
        const { result, rerender } = renderHook(
            ({ revision, acknowledgedRevision }) =>
                useSecretCopyWarningSession({
                    revision,
                    acknowledgedRevision,
                    onAcknowledgedRevisionChange,
                }),
            { initialProps: { revision: 1, acknowledgedRevision: null as number | null } },
        );

        act(() => result.current.onCopySucceeded());
        expect(result.current.warningOpen).toBe(true);

        act(() => result.current.acknowledge());
        expect(onAcknowledgedRevisionChange).toHaveBeenLastCalledWith(1);
        expect(result.current.warningOpen).toBe(false);

        rerender({ revision: 1, acknowledgedRevision: 1 });
        act(() => result.current.onCopySucceeded());
        expect(result.current.warningOpen).toBe(false);

        rerender({ revision: 2, acknowledgedRevision: 1 });
        act(() => result.current.onCopySucceeded());
        expect(result.current.warningOpen).toBe(true);
    });

    it('acknowledges the copied revision when an older callback finishes late', () => {
        const onAcknowledgedRevisionChange = vi.fn();
        const { result, rerender } = renderHook(
            ({ revision }) =>
                useSecretCopyWarningSession({
                    revision,
                    acknowledgedRevision: null,
                    onAcknowledgedRevisionChange,
                }),
            { initialProps: { revision: 4 } },
        );
        const staleCopySucceeded = result.current.onCopySucceeded;

        rerender({ revision: 5 });
        act(() => staleCopySucceeded());

        act(() => result.current.acknowledge());
        expect(onAcknowledgedRevisionChange).toHaveBeenCalledWith(4);
        expect(onAcknowledgedRevisionChange).not.toHaveBeenCalledWith(5);
    });

    it('ignores another late success callback after the same revision was acknowledged', () => {
        const onAcknowledgedRevisionChange = vi.fn();
        const { result } = renderHook(() =>
            useSecretCopyWarningSession({
                revision: 7,
                acknowledgedRevision: null,
                onAcknowledgedRevisionChange,
            }),
        );
        const concurrentCopySucceeded = result.current.onCopySucceeded;

        act(() => concurrentCopySucceeded());
        act(() => result.current.acknowledge());
        act(() => concurrentCopySucceeded());

        expect(onAcknowledgedRevisionChange).toHaveBeenCalledTimes(1);
        expect(onAcknowledgedRevisionChange).toHaveBeenCalledWith(7);
        expect(result.current.warningOpen).toBe(false);
    });

    it('ignores a late success callback after its session is invalidated', () => {
        const { result, rerender } = renderHook(
            ({ revision }) =>
                useSecretCopyWarningSession({
                    revision,
                    acknowledgedRevision: null,
                    onAcknowledgedRevisionChange: vi.fn(),
                }),
            { initialProps: { revision: 8 } },
        );
        const staleCopySucceeded = result.current.onCopySucceeded;

        act(() => result.current.invalidatePendingCopies());
        rerender({ revision: 9 });
        act(() => staleCopySucceeded());

        expect(result.current.warningOpen).toBe(false);
    });
});
