// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { makePopupState } from '../../../test-helpers/popup-state';
import type { PopupState, TxOperationStatus } from '../../../shared/types';
import { walletState } from '../../lib/store';

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock('../../lib/api', () => ({ sendMessage }));

import { EarlierOrderSheet } from '../EarlierOrderSheet';

const OPENED_AT = Date.parse('2026-12-01T12:00:00Z');
const RUNNING = 'Your last transaction is still running';
const records: Record<string, Partial<TxOperationStatus>> = {};
const running = { phase: 'submitting', message: 'tx:status.broadcast', totalSteps: 6, stepsDone: 3 } as const;
const unknown = {
    phase: 'error',
    dispatchOutcome: 'unknown',
    txHash: `0x${'ab'.repeat(32)}`,
    verificationContext: { genesisHash: '0x', rpcEndpoint: 'wss://node.example' },
    error: 'accounts:messageAuthority.verificationUnknown',
} as const;

/** The state that the wallet gives, with an order asked so long before the window opened. */
function gives(operationId?: string, before = 1_000, state: Partial<PopupState> = {}) {
    const unseenOrder = operationId ? { operationId, askedAt: OPENED_AT - before } : undefined;
    walletState.value = { ...makePopupState(), unseenOrder, ...state };
}
const polled = () => vi.advanceTimersByTimeAsync(1_000);
const title = () => screen.queryByRole('dialog')?.getAttribute('aria-label') ?? null;
const text = () => screen.getByRole('dialog').textContent;
const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }));

beforeEach(() => {
    vi.useFakeTimers({ now: OPENED_AT });
    for (const id of Object.keys(records)) delete records[id];
    gives();
    sendMessage.mockReset().mockImplementation(async (_, { operationId }) => {
        const record = records[operationId];
        return record ? { operationId, kind: 'transfer', signerKind: 'software', ...record } : null;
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
    expect(text()).toContain('If you start it again, both will go through.');
    expect(text()).toContain('Broadcasting to network.');
    expect(document.querySelector('.tx-progress-blocker')).toBeNull();

    records.first = { phase: 'done', dispatchOutcome: 'success', message: 'tx:proxy.create.inBlock' };
    await polled();
    gives();
    await polled();
    expect(title()).toBe('Your last transaction went through');
    expect(text()).toContain('Proxy created.');
    close();
    expect(title()).toBeNull();
});

it('says why an order failed', async () => {
    records.first = { phase: 'error', error: 'tx:error.orderDropped' };
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBe('Your last transaction failed');
    expect(text()).toContain('Nothing was sent: you can try again.');
});

it('verifies an order whose outcome is unknown', async () => {
    records.first = unknown;
    gives('first');
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBe('Transaction result unverified');
    records.first = { ...unknown, phase: 'done', dispatchOutcome: 'success', message: 'tx:status.broadcast' };
    fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
    await polled();
    expect(sendMessage).toHaveBeenCalledWith('get_tx_operation_status', { operationId: 'first', refresh: true });
    expect(title()).toBe('Your last transaction went through');
    expect(text()).toContain('Transaction success verified.');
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

it('stays closed on the order that it was closed on, and opens on the one before', async () => {
    Object.assign(records, { last: running, first: running });
    gives('last');
    render(<EarlierOrderSheet />);
    await polled();
    close();
    gives('last', 1_000, { currentBlock: 2 });
    await polled();
    expect(title()).toBeNull();
    gives('first', 2_000);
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

it('shows nothing of an order that the wallet no longer keeps', async () => {
    gives('forgotten');
    render(<EarlierOrderSheet />);
    await polled();
    expect(title()).toBeNull();
});
