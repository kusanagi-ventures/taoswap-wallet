// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollWhileVisible } from '../poll-while-visible';

let hidden = false;
const show = (visible: boolean) => {
    hidden = !visible;
    document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
    hidden = false;
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('pollWhileVisible', () => {
    it('reads nothing behind another window, then once as soon as it is shown again', () => {
        const tick = vi.fn();
        const stop = pollWhileVisible(tick, 30_000);
        vi.advanceTimersByTime(60_000);
        expect(tick).toHaveBeenCalledTimes(2);

        show(false);
        vi.advanceTimersByTime(3_600_000);
        expect(tick).toHaveBeenCalledTimes(2);
        show(true);
        expect(tick).toHaveBeenCalledTimes(3);

        // Back before a read was due: the next one comes at its time.
        show(false);
        show(true);
        expect(tick).toHaveBeenCalledTimes(3);

        stop();
        show(false);
        vi.advanceTimersByTime(60_000);
        show(true);
        expect(tick).toHaveBeenCalledTimes(3);
    });
});
