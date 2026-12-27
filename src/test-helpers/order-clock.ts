import { expect, vi, type Mock } from 'vitest';
import { resolveTranslation } from '../i18n/resolve-translation';
import { ORDER_TIME_MS } from '../shared/constants';
import { REVIEW_CHANGED_ERROR, SILENT_NETWORK_ERROR } from '../shared/tx-messages';
import { OrderTime } from '../background/signing/order-time';

/** The clock of an order in a wallet that nothing happens to. */
export const orderTime = () => new OrderTime({ unlockedState: null, signingSessionRevision: 0 });

/**
 * Presses an order over a played context and engine. No record opens when its checks last longer than it is awaited, nor when
 * the wallet is locked and unlocked, or moves to another network, under them. Then the record keeps the time of the press and
 * the words that name the order, and the engine is handed the clock of its record, not a later one, which holds to the wallet
 * of the press. It opens as soon as its signer is made: a signer that waits is taken by the next record, whichever it is.
 */
export async function expectOwnClock(
    ctx: object,
    engine: Mock,
    press: () => Promise<unknown>,
    named: string,
): Promise<void> {
    const { verifyAuthForTransaction: authenticate, createTxOperation: open } = ctx as Record<string, Mock>;
    const { createAdapterFromUnlockedState: makeSigner } = ctx as Record<string, Mock>;
    const { vault } = ctx as { vault: { signingSessionRevision?: unknown; unlockedState?: { settings: object } } };
    const { signingSessionRevision, unlockedState } = vault;
    const passes = (ms: number) => void vi.setSystemTime(Date.now() + ms);
    const locks = () => void (vault.signingSessionRevision = 'the next one');
    const moves = () => {
        const network = { genesisHash: 'another', rpcEndpoint: 'another' };
        vault.unlockedState = { ...unlockedState, settings: { ...unlockedState?.settings, network } };
    };
    const comesBack = () => void Object.assign(vault, { signingSessionRevision, unlockedState });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
        for (const { mockClear } of [open, engine]) mockClear();
        authenticate.mockImplementationOnce(async () => passes(ORDER_TIME_MS + 1));
        await expect(press()).rejects.toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
        for (const changes of [locks, moves]) {
            authenticate.mockImplementationOnce(async () => changes());
            const refused = press().catch(({ i18nKey, message }) => i18nKey ?? message);
            expect(await refused).toBe(REVIEW_CHANGED_ERROR);
            comesBack();
        }
        expect([open.mock.calls, engine.mock.calls]).toEqual([[], []]);

        const played = open.getMockImplementation()!;
        let hasWaited = false;
        const makes = (...args: unknown[]) => {
            queueMicrotask(() => (hasWaited = true));
            return makeSigner(...args);
        };
        Object.assign(ctx, { createAdapterFromUnlockedState: makes });
        open.mockImplementationOnce(async (init) => {
            expect(hasWaited).toBe(false);
            passes(1_000);
            return played(init);
        });
        engine.mockRejectedValueOnce(new Error('not sent'));
        authenticate.mockImplementationOnce(async () => passes(1_000));
        const pressedAt = Date.now();
        await press();
        await vi.waitFor(() => expect(engine).toHaveBeenCalled());
        const { askedAt, deadlineAt, summary } = open.mock.lastCall![0];
        expect(askedAt).toBe(pressedAt);
        expect([...summary.words.map(resolveTranslation), summary.party].filter(Boolean).join(' · ')).toBe(named);
        const { time } = engine.mock.lastCall!.find((argument) => argument?.time) as { time: OrderTime };
        vi.setSystemTime(deadlineAt);
        expect(() => time.assertAwaited()).not.toThrow();
        passes(1);
        expect(() => time.assertAwaited()).toThrow('The order is no longer awaited.');
        passes(-1);
        locks();
        expect(() => time.assertAwaited()).toThrow('Signing session changed.');
    } finally {
        Object.assign(ctx, { createAdapterFromUnlockedState: makeSigner });
        comesBack();
        vi.useRealTimers();
    }
}
