// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { makePopupState } from '../../../test-helpers/popup-state';
import type { PopupState, TxOperationStatus } from '../../../shared/types';
import { openFromHome, push, replace } from '../../lib/navigate';
import { walletState } from '../../lib/store';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock('../../lib/api', () => ({ sendMessage }));

import { EarlierOrderSheet } from '../EarlierOrderSheet';

const OPENED_AT = Date.parse('2026-12-01T12:00:00Z');
const RUNNING = 'Your transaction is still running';
const [SAVINGS, STRANGER] = [
    '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
];
const paid = (amount: string, party: string) => ({ words: ['send:title', amount], party });
const records: Record<string, Partial<TxOperationStatus>> = {};
const running = { phase: 'submitting', message: 'tx:status.broadcast', totalSteps: 6, stepsDone: 3 } as const;
const unknown = {
    phase: 'error',
    dispatchOutcome: 'unknown',
    txHash: `0x${'ab'.repeat(32)}`,
    verificationContext: { genesisHash: '0x', rpcEndpoint: 'wss://node.example' },
    error: 'accounts:messageAuthority.verificationUnknown',
} as const;
const verified = {
    phase: 'done',
    dispatchOutcome: 'success',
    message: 'accounts:messageAuthority.verifiedSuccess',
} as const;

/** The state that the wallet gives, with orders asked so long before the window opened. */
function gives(operationIds: string | string[] = [], before = 1_000, state: Partial<PopupState> = {}) {
    const unseenOrders = [operationIds].flat().map((operationId) => ({ operationId, askedAt: OPENED_AT - before }));
    walletState.value = { ...makePopupState(), unseenOrders, ...state };
}
const polled = () => vi.advanceTimersByTimeAsync(1_000);
const title = () => screen.queryByRole('dialog')?.getAttribute('aria-label') ?? null;
const text = () => screen.getByRole('dialog').textContent;
const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }));

beforeEach(() => {
    vi.useFakeTimers({ now: OPENED_AT });
    replace('home');
    for (const id of Object.keys(records)) delete records[id];
    gives();
    sendMessage.mockReset().mockImplementation(async (_, { operationId }) => {
        const record = records[operationId];
        const asked = { askedAt: OPENED_AT - 1_000, summary: paid('0.01 TAO', STRANGER) };
        return record ? { operationId, kind: 'transfer', signerKind: 'software', ...asked, ...record } : null;
    });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

it('follows the order asked before the window opened, up to its end', async () => {
    records.first = running;
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBe(RUNNING);
    expect(text()).toContain('Wait for its end before you start it again: both may go through.');
    expect(text()).toContain('Broadcasting to network.');
    expect(document.querySelector('.tx-progress-blocker')).toBeNull();

    records.first = { phase: 'done', dispatchOutcome: 'success', message: 'tx:proxy.create.inBlock' };
    await polled();
    gives();
    await polled();
    expect(title()).toBe('Your transaction went through');
    expect(text()).toContain('Proxy created.');
    close();
    expect(title()).toBeNull();
});

it('says why an order failed', async () => {
    records.first = { phase: 'error', error: 'tx:error.orderDropped' };
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBe('Your transaction failed');
    expect(text()).toContain('Nothing was sent: you can try again.');
});

it('verifies an order whose outcome is unknown, and that one alone', async () => {
    Object.assign(records, { first: unknown, other: { ...unknown, summary: paid('0.02 TAO', STRANGER) } });
    gives(['first', 'other']);
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBe('Transaction result unverified');
    records.first = verified;
    fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
    await polled();
    expect(sendMessage).toHaveBeenCalledWith('get_tx_operation_status', { operationId: 'first', refresh: true });
    expect(title()).toBe('Your transaction went through');
    expect(text()).toContain('Transaction success verified.');
    close();
    await polled();
    expect(title()).toBe('Transaction result unverified');
    expect(text()).toContain('0.02 TAO');
});

it.each<[string, Partial<TxOperationStatus>, string]>([
    ['runs', running, RUNNING],
    ['went through', { phase: 'done', message: 'tx:status.inBlock' }, 'Your transaction went through'],
    ['failed', { phase: 'error', error: 'tx:error.orderDropped' }, 'Your transaction failed'],
    ['may have gone through', unknown, 'Transaction result unverified'],
])('names an order that %s by what its review showed and by its time', async (_, state, said) => {
    const own = { ...state, askedAt: OPENED_AT - 90_000, summary: paid('0.01 TAO', SAVINGS) };
    const other = { ...state, askedAt: OPENED_AT - 150_000, summary: paid('0.02 TAO', STRANGER) };
    Object.assign(records, { own, other });
    const accounts = [{ address: SAVINGS, label: 'Savings' }] as PopupState['accounts'];
    gives(['own', 'other'], 90_000, { accounts });
    render(<EarlierOrderSheet />);
    for (const [{ askedAt }, name] of [
        [own, 'Send · 0.01 TAO · Savings · 5GrwvaEF...GKutQY'],
        [other, 'Send · 0.02 TAO · 5FHneW46...M694ty'],
    ] as const) {
        await polled();
        expect(title()).toBe(said);
        const time = new Date(askedAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'medium' });
        expect(text()).toContain(`${name}Started ${time}`);
        close();
    }
    await polled();
    expect(title()).toBeNull();
});

it('leaves out an order asked since the window opened', async () => {
    records.own = running;
    render(<EarlierOrderSheet />);
    await polled();
    gives('own', -500);
    await polled();
    expect([title(), sendMessage.mock.calls]).toEqual([null, []]);
});

it('takes in an order whose record opens after the window', async () => {
    render(<EarlierOrderSheet />);
    await polled();
    records.first = running;
    gives('first');
    await polled();
    expect(title()).toBe(RUNNING);
});

it('tells each order in turn, once, whatever becomes of the others', async () => {
    Object.assign(records, {
        last: { ...running, summary: paid('0.02 TAO', STRANGER) },
        first: { ...running, summary: paid('0.01 TAO', STRANGER) },
    });
    gives(['last', 'first']);
    render(<EarlierOrderSheet />);
    await polled();
    expect(text()).toContain('0.02 TAO');
    records.first = { ...records.first, phase: 'error', error: 'tx:error.orderDropped' };
    close();
    await polled();
    gives('last');
    expect(title()).toBe('Your transaction failed');
    expect(text()).toContain('0.01 TAO');
    close();
    gives('last', 1_000, { currentBlock: 2 });
    await polled();
    expect(title()).toBeNull();
});

it('shows the order that it has begun to read, whatever the wallet gives meanwhile', async () => {
    Object.assign(records, { late: running, first: { phase: 'error', error: 'tx:error.orderDropped' } });
    const answers = sendMessage.getMockImplementation()!;
    sendMessage.mockImplementationOnce(async (...asked) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return answers(...asked);
    });
    gives('first');
    render(<EarlierOrderSheet />);
    await vi.advanceTimersByTimeAsync(5);
    gives(['late', 'first']);
    await polled();
    expect(title()).toBe('Your transaction failed');
    close();
    await polled();
    expect(title()).toBe(RUNNING);
});

it('takes no press made for what it said before', async () => {
    Object.assign(records, { last: running, first: { phase: 'error', error: 'tx:error.orderDropped' } });
    gives(['last', 'first']);
    render(<EarlierOrderSheet />);
    await vi.advanceTimersByTimeAsync(900);
    records.last = { phase: 'error', error: 'tx:error.orderChanged' };
    await vi.advanceTimersByTimeAsync(200);
    close();
    expect(text()).toContain('review it and try again');
    await polled();
    close();
    await vi.advanceTimersByTimeAsync(200);
    close();
    expect(text()).toContain('you can try again');
    await polled();
    close();
    await polled();
    expect(title()).toBeNull();
});

it('takes no press that lands as its words change', async () => {
    records.first = running;
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    const press = new MutationObserver(() => title() === 'Your transaction failed' && close());
    press.observe(document.body, { attributes: true, childList: true, subtree: true });
    records.first = { phase: 'error', error: 'tx:error.orderDropped' };
    await polled();
    press.disconnect();
    expect(title()).toBe('Your transaction failed');
});

it('tells of an order that still runs again after an unlock', async () => {
    records.first = running;
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    close();
    gives('first', 1_000, { isLocked: true });
    await polled();
    expect(title()).toBeNull();
    gives('first');
    await polled();
    expect(title()).toBe(RUNNING);
});

it('goes on to the next order after a lock under a sheet whose record has gone since', async () => {
    Object.assign(records, { last: { phase: 'done', message: 'tx:status.inBlock' }, first: running });
    gives(['last', 'first']);
    render(<EarlierOrderSheet />);
    await polled();
    delete records.last;
    gives('first', 1_000, { isLocked: true });
    await polled();
    gives('first');
    await polled();
    expect(title()).toBe(RUNNING);
});

it('waits for the wallet to be open, and asks for nothing before', async () => {
    records.first = running;
    gives('first', 1_000, { isLocked: true });
    render(<EarlierOrderSheet />);
    await polled();
    expect([title(), sendMessage.mock.calls]).toEqual([null, []]);
    gives('first');
    await polled();
    expect(title()).toBe(RUNNING);
});

it('says again after an unlock what was verified', async () => {
    records.first = unknown;
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    records.first = verified;
    fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
    for (const isLocked of [false, true, false]) {
        gives([], 0, { isLocked });
        await polled();
        expect(title()).toBe(isLocked ? null : 'Your transaction went through');
    }
    expect(text()).toContain('Transaction success verified.');
});

it('takes in an order asked in a window that has locked since', async () => {
    records.own = running;
    render(<EarlierOrderSheet />);
    await polled();
    gives('own', -500);
    await polled();
    gives('own', -500, { isLocked: true });
    await polled();
    expect([title(), sendMessage.mock.calls]).toEqual([null, []]);
    gives('own', -500);
    await polled();
    expect(title()).toBe(RUNNING);
});

it('shows nothing of an order that the wallet no longer keeps, and goes on to the next', async () => {
    records.first = running;
    gives(['forgotten', 'first']);
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBeNull();
    gives('first');
    await polled();
    expect(title()).toBe(RUNNING);
});

it.each([
    ['another screen', () => push('receive')],
    ['the same one, opened again from the home', () => openFromHome(() => push('send'))],
])('tells of an order that %s has left on its way', async (_, leave) => {
    push('send');
    records.own = running;
    render(<EarlierOrderSheet />);
    await polled();
    gives('own', -500);
    await polled();
    expect(title()).toBeNull();
    act(leave);
    await polled();
    expect(title()).toBe(RUNNING);
    close();
    act(() => replace('home'));
    await polled();
    expect(title()).toBeNull();
});

it.each(['done', 'error'] as const)('says nothing of an order whose own screen has told its end: %s', async (phase) => {
    const OwnScreen = () => <p>{useTxOperationStatus({ operationId: 'own' }).status?.phase}</p>;
    records.own = { phase, error: 'tx:error.orderDropped' };
    render(
        <>
            <OwnScreen />
            <EarlierOrderSheet />
        </>,
    );
    gives('own', -500);
    await polled();
    expect(screen.getByText(phase)).toBeTruthy();
    act(() => replace('home'));
    act(() => push('receive'));
    await polled();
    expect(title()).toBeNull();
});

it('stays closed on a running order that something else follows', async () => {
    const Follower = () => <p>{useTxOperationStatus({ operationId: 'own' }).status?.phase}</p>;
    records.own = running;
    gives('own');
    render(
        <>
            <Follower />
            <EarlierOrderSheet />
        </>,
    );
    await polled();
    expect(title()).toBe(RUNNING);
    close();
    for (let second = 0; second < 3; second++) {
        await polled();
        expect(title()).toBeNull();
    }
});

it('tells of an order that failed and was signed again before its screen was left', async () => {
    const OwnScreen = () => <p>{useTxOperationStatus({ operationId: 'own', stopOnTerminal: false }).status?.phase}</p>;
    records.own = { phase: 'error', error: 'tx:error.orderDropped' };
    const view = (own: boolean) => (
        <>
            {own && <OwnScreen />}
            <EarlierOrderSheet />
        </>
    );
    const { rerender } = render(view(true));
    await polled();
    expect(screen.getByText('error')).toBeTruthy();
    records.own = running;
    gives('own', -500);
    await polled();
    expect([screen.queryByText('submitting') !== null, title()]).toEqual([true, null]);
    act(() => push('receive'));
    rerender(view(false));
    await polled();
    expect(title()).toBe(RUNNING);
});

it('waits for the offer of the unlock screen to be answered, and reads nothing before', async () => {
    replace('unlock');
    records.first = running;
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    expect([title(), sendMessage.mock.calls]).toEqual([null, []]);
    act(() => replace('home'));
    await polled();
    expect(title()).toBe(RUNNING);
});
