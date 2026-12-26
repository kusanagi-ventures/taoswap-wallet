// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/preact';
import { setupI18nForTests } from '../../../../../i18n/test-setup';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

beforeAll(async () => {
    await setupI18nForTests();
});

vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, title, children }: { open: boolean; title?: string; children: preact.ComponentChildren }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
    catchDebug: vi.fn((_ctx: string, _msg: string, cb?: (err: unknown) => void) => (err: unknown) => {
        cb?.(err);
    }),
}));

import { InnerCallsList } from '../InnerCallsList';
import { useDecodeCallData } from '../../../../lib/useDecodeCallData';
import type { DecodedCallInfo } from '../../../../../shared/messages';

afterEach(() => {
    cleanup();
    sendMessageMock.mockReset();
});

const MOCK_INNER_CALLS: DecodedCallInfo[] = [
    {
        section: 'balances',
        method: 'transferKeepAlive',
        args: [
            { name: 'dest', value: '5abc' },
            { name: 'value', value: '123' },
        ],
    },
    {
        section: 'subtensorModule',
        method: 'addStake',
        args: [
            { name: 'hotkey', value: '5xyz' },
            { name: 'netuid', value: '14' },
            { name: 'amountStaked', value: '999' },
        ],
    },
];

function Read({ hex = '0x0b0204aabb' }: { hex?: string }) {
    return <InnerCallsList calls={useDecodeCallData(hex, 'Unable to decode batched calls.')} accounts={[]} />;
}

describe('InnerCallsList', () => {
    it('shows loading state initially', () => {
        sendMessageMock.mockReturnValue(new Promise(() => {}));
        render(<Read />);
        expect(screen.getByText(/Loading calls/)).toBeTruthy();
    });

    it('renders hint card with text and count badge', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: MOCK_INNER_CALLS,
        });

        const { container } = render(<Read />);

        await waitFor(() => {
            expect(screen.getByText('This call contains nested extrinsics')).toBeTruthy();
            const countBadge = container.querySelector('.call-summary__count');
            expect(countBadge).toBeTruthy();
            expect(countBadge!.textContent).toBe('2');
        });

        expect(sendMessageMock).toHaveBeenCalledWith('decode_call_data', { hex: '0x0b0204aabb' });
    });

    it('lists every call, however many and however little known', async () => {
        const transfer = (value: string) => ({
            section: 'balances',
            method: 'transferKeepAlive',
            args: [
                { name: 'dest', value: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' },
                { name: 'value', value },
            ],
        });
        sendMessageMock.mockResolvedValue({
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                ...['1000000', '2000000', '3000000'].map(transfer),
                { section: 'evm', method: 'withdraw', args: [] },
                transfer('900000000000'),
            ],
        });

        const { container } = render(<Read />);

        await waitFor(() => screen.getByText('900 TAO'));
        const rows = [...container.querySelectorAll('.nested-call')].map((row) => row.textContent);
        expect(rows).toEqual([
            'Transfer TAORecipient5FHneW46...jJM694tyAmount0.001 TAO',
            'Transfer TAORecipient5FHneW46...jJM694tyAmount0.002 TAO',
            'Transfer TAORecipient5FHneW46...jJM694tyAmount0.003 TAO',
            'evm.withdraw',
            'Transfer TAORecipient5FHneW46...jJM694tyAmount900 TAO',
        ]);
    });

    it('gives every argument of a call that others carry, however deep', async () => {
        const children = Array.from(
            { length: 14 },
            (_, i) => `${i + 1}%: 5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy`,
        );
        const setChildren = {
            section: 'subtensorModule',
            method: 'setChildren',
            args: [
                { name: 'hotkey', value: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' },
                { name: 'netuid', value: '7' },
                { name: 'children', value: children.join(', '), parts: children },
            ],
        };
        sendMessageMock.mockResolvedValue({
            section: 'proxy',
            method: 'proxy',
            args: [{ name: 'real', value: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' }],
            innerCalls: [
                { section: 'utility', method: 'ifElse', args: [], innerCalls: [setChildren, MOCK_INNER_CALLS[0]] },
            ],
        });
        const { container } = render(<Read />);
        await waitFor(() => screen.getByText('2 more lines, in the details'));
        const nested = [...container.querySelectorAll('.nested-call')];
        expect(nested.map((call) => call.querySelector('.nested-call__label')?.textContent)).toEqual([
            'Either of two calls',
            'Main: subtensorModule.setChildren',
            'Fallback: Transfer TAO',
        ]);
        expect([...nested[1].querySelectorAll('.arg-lines > span')].map((line) => line.textContent)).toEqual(
            children.slice(0, 12),
        );
        fireEvent.click(screen.getByText('2 more lines, in the details'));
        const sheet = screen.getByTestId('bottom-sheet');
        expect([...sheet.querySelectorAll('.arg-lines > span')].map((line) => line.textContent)).toEqual(children);
    });

    it('opens bottom sheet on hint card click', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: MOCK_INNER_CALLS,
        });

        const { container } = render(<Read />);

        await waitFor(() => screen.getByText('This call contains nested extrinsics'));

        fireEvent.click(container.querySelector('.inner-calls-hint')!);

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
        expect(screen.getByTestId('bottom-sheet').getAttribute('data-title')).toBe('Nested extrinsics');
    });

    it('shows error when decode fails', async () => {
        sendMessageMock.mockRejectedValue(new Error('RPC down'));

        render(<Read />);

        await waitFor(() => {
            expect(screen.getByText(/Unable to decode/)).toBeTruthy();
        });
    });

    it('gives the own arguments of a call beside the one it holds', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'crowdloan',
            method: 'create',
            args: [
                { name: 'deposit', value: '10000000000' },
                { name: 'call', value: 'Balances(transfer_keep_alive(...))' },
                { name: 'targetAddress', value: 'nobody' },
            ],
            innerCalls: [MOCK_INNER_CALLS[0]],
        });
        const { container } = render(<Read />);
        await waitFor(() => screen.getByText('This call contains nested extrinsics'));
        const own = [...container.querySelectorAll('.data-summary__row')]
            .filter((row) => !row.closest('.nested-call'))
            .map((row) => row.textContent);
        expect(own).toEqual([expect.stringMatching(/^Deposit1000000/), 'Target addressnobody']);
        expect(container.querySelectorAll('.nested-call')).toHaveLength(1);
    });

    it('gives the arguments of a call that holds no other', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'proxy',
            method: 'addProxy',
            args: [
                { name: 'delegate', value: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' },
                { name: 'proxyType', value: 'Any' },
            ],
        });
        const { container } = render(<Read hex="0x1001" />);
        await waitFor(() => screen.getByText('Delegate'));
        expect(container.textContent).toContain('5FHneW46');
        expect(container.textContent).toContain('Proxy typeAny');
    });

    it('renders nothing when no inner calls', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'utility',
            method: 'batchAll',
            args: [],
        });

        const { container } = render(<Read />);

        await waitFor(() => {
            expect(container.querySelector('.inner-calls-hint')).toBeNull();
        });
    });
});
