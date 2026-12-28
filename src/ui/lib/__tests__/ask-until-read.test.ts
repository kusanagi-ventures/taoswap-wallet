// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_AGAIN_MS } from '../../../shared/constants';
import { askUntilRead } from '../ask-until-read';

let isHidden = false;
const show = (isShown: boolean) => {
    isHidden = !isShown;
    document.dispatchEvent(new Event('visibilitychange'));
};
const ask = vi.fn<() => Promise<string | null>>();
const tell = vi.fn();
let stop: () => void;
const start = (holdsMs?: number) => {
    stop = askUntilRead({ scope: '[test]', ask, tell, holdsMs });
};
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const told = () => tell.mock.calls.flat();

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden);
    ask.mockReset().mockResolvedValue('read');
    tell.mockReset();
});
afterEach(() => {
    stop();
    isHidden = false;
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('askUntilRead', () => {
    it('asks once for what is read', async () => {
        start();
        await wait(10 * READ_AGAIN_MS);
        expect(ask).toHaveBeenCalledOnce();
        expect(told()).toEqual(['read']);
    });

    it('asks again for what is not read, whether it fails or gives nothing, until it is', async () => {
        ask.mockRejectedValueOnce(new Error('no line')).mockResolvedValueOnce(null);
        start();
        await wait(10 * READ_AGAIN_MS);
        expect(ask).toHaveBeenCalledTimes(3);
        expect(told()).toEqual([null, null, 'read']);
    });

    it('asks nothing while an answer is awaited, however long', async () => {
        let answer = (_: string) => {};
        ask.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
        start();
        await wait(10 * READ_AGAIN_MS);
        expect(ask).toHaveBeenCalledOnce();
        answer('late');
        await wait(10 * READ_AGAIN_MS);
        expect(ask).toHaveBeenCalledOnce();
        expect(told()).toEqual(['late']);
    });

    it('asks nothing behind another window, and as soon as the page is shown again', async () => {
        ask.mockResolvedValueOnce(null);
        start();
        await wait(0);
        show(false);
        await wait(3_600_000);
        expect(ask).toHaveBeenCalledOnce();
        show(true);
        await wait(0);
        expect(told()).toEqual([null, 'read']);
    });

    it('asks again for a value that no longer holds', async () => {
        ask.mockResolvedValueOnce('first').mockResolvedValueOnce(null);
        start(30_000);
        await wait(29_999);
        expect(told()).toEqual(['first']);
        await wait(1);
        expect(told()).toEqual(['first', null]);
        await wait(READ_AGAIN_MS);
        expect(told()).toEqual(['first', null, 'read']);
        await wait(29_999);
        expect(ask).toHaveBeenCalledTimes(3);
    });

    it('tells nothing once it is stopped', async () => {
        start();
        stop();
        await wait(10 * READ_AGAIN_MS);
        expect(ask).toHaveBeenCalledOnce();
        expect(tell).not.toHaveBeenCalled();
    });
});
