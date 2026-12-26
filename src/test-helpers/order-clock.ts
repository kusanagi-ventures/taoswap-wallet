import { expect, vi, type Mock } from 'vitest';
import { ORDER_TIME_MS } from '../shared/constants';
import { SILENT_NETWORK_ERROR } from '../shared/tx-messages';
import type { OrderTime } from '../background/signing/order-time';

/**
 * Presses an order twice, over a played context and engine. Its checks first last longer than it is awaited: no record
 * opens. Then the engine is handed the clock of its record, not a later one.
 */
export async function expectOwnClock(ctx: object, engine: Mock, press: () => Promise<unknown>): Promise<void> {
    const { verifyAuthForTransaction: authenticate, createTxOperation: open } = ctx as Record<string, Mock>;
    const passes = (ms: number) => void vi.setSystemTime(Date.now() + ms);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
        for (const { mockClear } of [open, engine]) mockClear();
        authenticate.mockImplementationOnce(async () => passes(ORDER_TIME_MS + 1));
        await expect(press()).rejects.toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
        expect([open.mock.calls, engine.mock.calls]).toEqual([[], []]);

        const played = open.getMockImplementation()!;
        open.mockImplementationOnce(async (init) => {
            passes(1_000);
            return played(init);
        });
        engine.mockRejectedValueOnce(new Error('not sent'));
        await press();
        await vi.waitFor(() => expect(engine).toHaveBeenCalled());
        const { deadlineAt } = open.mock.lastCall![0];
        const { time } = engine.mock.lastCall!.find((argument) => argument?.time) as { time: OrderTime };
        vi.setSystemTime(deadlineAt);
        expect(() => time.assertAwaited()).not.toThrow();
        passes(1);
        expect(() => time.assertAwaited()).toThrow();
    } finally {
        vi.useRealTimers();
    }
}
