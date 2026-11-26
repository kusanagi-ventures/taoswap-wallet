// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { initLanguage } from '../../../i18n';
import { BackupQrDisplay } from '../BackupQrDisplay';
import {
    QR_TRANSFER_FRAME_INTERVAL_MS,
    QR_TRANSFER_MAX_MESSAGE_BYTES,
    QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS,
} from '../../../shared/constants';

const { toCanvasMock } = vi.hoisted(() => ({ toCanvasMock: vi.fn() }));

vi.mock('qrcode', async (importOriginal) => {
    const actual = await importOriginal<typeof import('qrcode')>();
    const real = (actual as { default?: typeof actual }).default ?? actual;
    return { default: { ...real, toCanvas: (...args: unknown[]) => toCanvasMock(...args) } };
});

if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

/** The text a `toCanvas` call drew: the frame, decoded from its byte segment. */
const drawn = (call: unknown[]) => new TextDecoder().decode((call[1] as { data: Uint8Array }[])[0].data).split(':')[3];

/** Lets a draw already on its way land: Preact runs effects after the browser paints. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

function setHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    toCanvasMock.mockReset().mockResolvedValue(undefined);
    setHidden(false);
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('BackupQrDisplay', () => {
    it('says how many parts loop, and draws them one after another', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        render(<BackupQrDisplay message={'x'.repeat(1200)} onError={vi.fn()} />);

        expect((await screen.findByTestId('backup-qr-parts')).textContent).toBe('Parts in the loop: 3');
        await vi.waitFor(() => expect(toCanvasMock).toHaveBeenCalled());
        expect(drawn(toCanvasMock.mock.calls[0])).toBe('1/3');

        await vi.advanceTimersByTimeAsync(QR_TRANSFER_FRAME_INTERVAL_MS);
        // Preact runs effects after the browser paints, so the next draw lands a moment later.
        await vi.waitFor(() => expect(drawn(toCanvasMock.mock.calls.at(-1)!)).toBe('2/3'));
        // Every frame is drawn at the series' one version.
        const versions = new Set(toCanvasMock.mock.calls.map((call) => (call[2] as { version: number }).version));
        expect(versions.size).toBe(1);
    });

    it('stops while the window is hidden, and for good once it is gone', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const { unmount } = render(<BackupQrDisplay message={'x'.repeat(1200)} onError={vi.fn()} />);
        await screen.findByTestId('backup-qr-parts');
        await vi.waitFor(() => expect(toCanvasMock).toHaveBeenCalled());

        setHidden(true);
        await settle();
        const whileHidden = toCanvasMock.mock.calls.length;
        await vi.advanceTimersByTimeAsync(QR_TRANSFER_FRAME_INTERVAL_MS * 5);
        await settle();
        expect(toCanvasMock.mock.calls.length).toBe(whileHidden);

        // Shown again, the loop picks up where it stopped.
        setHidden(false);
        await settle();
        await vi.advanceTimersByTimeAsync(QR_TRANSFER_FRAME_INTERVAL_MS);
        await vi.waitFor(() => expect(toCanvasMock.mock.calls.length).toBeGreaterThan(whileHidden));

        unmount();
        await settle();
        // Gone means no interval left behind, not merely nothing drawn: an unmounted canvas
        // could not be drawn on either way.
        expect(vi.getTimerCount()).toBe(0);
    });

    it('slows the loop to under three changes a second when the system asks for reduced motion', async () => {
        const original = window.matchMedia;
        window.matchMedia = ((query: string) => ({
            matches: query === '(prefers-reduced-motion: reduce)',
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        })) as unknown as typeof window.matchMedia;
        try {
            vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
            render(<BackupQrDisplay message={'x'.repeat(1200)} onError={vi.fn()} />);
            await screen.findByTestId('backup-qr-parts');
            await vi.waitFor(() => expect(toCanvasMock).toHaveBeenCalled());

            await vi.advanceTimersByTimeAsync(QR_TRANSFER_FRAME_INTERVAL_MS * 5);
            await settle();
            expect(drawn(toCanvasMock.mock.calls.at(-1)!)).toBe('1/3');

            await vi.advanceTimersByTimeAsync(QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS);
            await vi.waitFor(() => expect(drawn(toCanvasMock.mock.calls.at(-1)!)).toBe('2/3'));
        } finally {
            window.matchMedia = original;
        }
    });

    it('draws a single part for a short backup', async () => {
        render(<BackupQrDisplay message="short" onError={vi.fn()} />);
        expect((await screen.findByTestId('backup-qr-parts')).textContent).toBe('Parts in the loop: 1');
    });

    it('reports a backup past what the phone accepts instead of showing it', async () => {
        const onError = vi.fn();
        render(<BackupQrDisplay message={'x'.repeat(QR_TRANSFER_MAX_MESSAGE_BYTES + 1)} onError={onError} />);

        await waitFor(() => expect(onError).toHaveBeenCalledWith('encode'));
        expect(screen.queryByTestId('backup-qr-parts')).toBeNull();
    });

    it('reports a code it cannot draw instead of leaving a blank box', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        toCanvasMock.mockRejectedValue(new Error('no canvas'));
        const onError = vi.fn();
        render(<BackupQrDisplay message={'x'.repeat(1200)} onError={onError} />);

        await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('render'));
        // Every later frame fails to draw too; the screen hears about it once.
        await vi.advanceTimersByTimeAsync(QR_TRANSFER_FRAME_INTERVAL_MS * 3);
        await vi.waitFor(() => expect(toCanvasMock.mock.calls.length).toBeGreaterThan(2));
        expect(onError).toHaveBeenCalledTimes(1);
    });
});
