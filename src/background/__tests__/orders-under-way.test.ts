import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PopupMessage } from '../../shared/messages';
import { startOnce } from '../orders-under-way';

const ended = new Set<string>();
let visits = 0;
let visit: string;
let started: number;

const start = vi.fn(async () => ({ operationId: `${visit}-${++started}` }));

function ask(change: Partial<PopupMessage> = {}) {
    const payload = { to: 'A', amountRao: '5', password: 'x' };
    const message = { channel: 'tao-wallet', scope: 'popup', action: 'start_send_tao', payload, visit, ...change };
    return startOnce(message as PopupMessage, start, (id) => !ended.has(id)).then(({ operationId }) => operationId);
}

describe('an order asked again while it is under way', () => {
    beforeEach(() => {
        visit = `visit_${++visits}`;
        started = 0;
        start.mockClear();
    });

    it('is followed and not started again, however it was authorized', async () => {
        const byPasskey = { payload: { to: 'A', amountRao: '5', passkeyPrfOutput: 'k' } };
        const ids = await Promise.all([ask(), ask(byPasskey), ask()]);
        expect([...ids, await ask(byPasskey)]).toEqual(Array(4).fill(`${visit}-1`));
        expect(start).toHaveBeenCalledOnce();
    });

    it('is started again once it has ended', async () => {
        ended.add(await ask());
        await expect(ask()).resolves.toBe(`${visit}-2`);
        await expect(ask()).resolves.toBe(`${visit}-2`);
        expect(start).toHaveBeenCalledTimes(2);
    });

    it('is started by the next press when the first was refused', async () => {
        start.mockRejectedValueOnce(new Error('Wrong password.'));
        const first = ask();
        const next = ask();
        await expect(first).rejects.toThrow('Wrong password.');
        await expect(next).resolves.toBe(`${visit}-1`);
        await expect(ask()).resolves.toBe(`${visit}-1`);
    });

    it.each([
        ['with other terms', { payload: { to: 'A', amountRao: '6' } }],
        ['by another action', { action: 'start_stake' as const }],
        ['from another opening of the screen', { visit: 'another' }],
    ])('is another order %s', async (_, change) => {
        await ask();
        await ask(change);
        expect(start).toHaveBeenCalledTimes(2);
    });

    it('is started each time by a message that names no screen', async () => {
        await ask({ visit: undefined });
        await ask({ visit: undefined });
        expect(start).toHaveBeenCalledTimes(2);
    });
});
