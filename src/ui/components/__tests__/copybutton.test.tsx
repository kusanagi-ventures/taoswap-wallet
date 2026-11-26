// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { CopyButton } from '../ui';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

describe('CopyButton', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        cleanup();
        vi.clearAllTimers();
        vi.useRealTimers();
    });

    it('publishes success only after the clipboard write resolves', async () => {
        const clipboardWrite = deferred<void>();
        const onCopied = vi.fn();
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText: vi.fn(() => clipboardWrite.promise) },
            configurable: true,
        });

        render(<CopyButton text="secret seed phrase" label="Copy" copiedLabel="Copied" onCopied={onCopied} />);

        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        expect(onCopied).not.toHaveBeenCalled();

        clipboardWrite.resolve();
        await waitFor(() => expect(onCopied).toHaveBeenCalledTimes(1));
        expect(screen.getByText('Copied')).toBeDefined();
    });

    it('does not publish success when the clipboard write is rejected', async () => {
        const onCopied = vi.fn();
        const onCopyError = vi.fn();
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
            configurable: true,
        });

        render(<CopyButton text="secret seed phrase" label="Copy" onCopied={onCopied} onCopyError={onCopyError} />);

        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(onCopyError).toHaveBeenCalledTimes(1);
        expect(onCopied).not.toHaveBeenCalled();
    });

    it('resets visual copied feedback without another clipboard write', async () => {
        const writeText = vi.fn(async () => undefined);
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });

        const { unmount } = render(
            <CopyButton text="secret seed phrase" label="Copy" copiedLabel="Copied" copiedDurationMs={5_000} />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        await waitFor(() => expect(screen.getByText('Copied')).toBeDefined());

        act(() => {
            vi.advanceTimersByTime(5_000);
        });
        expect(screen.getByText('Copy')).toBeDefined();

        unmount();
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenCalledWith('secret seed phrase');
        expect(writeText).not.toHaveBeenCalledWith('');
    });

    it('clears the pending copied feedback timer on unmount', async () => {
        const writeText = vi.fn(async () => undefined);
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });

        const { unmount } = render(
            <CopyButton text="secret seed phrase" label="Copy" copiedLabel="Copied" copiedDurationMs={60_000} />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        await act(async () => {
            await Promise.resolve();
        });

        expect(screen.getByText('Copied')).toBeDefined();
        expect(vi.getTimerCount()).toBe(1);

        unmount();

        expect(vi.getTimerCount()).toBe(0);
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText).not.toHaveBeenCalledWith('');
    });
});
