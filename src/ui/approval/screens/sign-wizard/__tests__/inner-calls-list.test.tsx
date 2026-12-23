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

describe('InnerCallsList', () => {
    it('shows loading state initially', () => {
        sendMessageMock.mockReturnValue(new Promise(() => {}));
        render(<InnerCallsList methodHex="0x0b0204aabb" accounts={[]} />);
        expect(screen.getByText(/Loading calls/)).toBeTruthy();
    });

    it('renders hint card with text and count badge', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: MOCK_INNER_CALLS,
        });

        const { container } = render(<InnerCallsList methodHex="0x0b0204aabb" accounts={[]} />);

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

        const { container } = render(<InnerCallsList methodHex="0x0b0204aabb" accounts={[]} />);

        await waitFor(() => screen.getByText('900 TAO'));
        const rows = [...container.querySelectorAll('.inner-calls-preview-row')].map((row) => row.textContent);
        expect(rows).toEqual([
            'Transfer TAO0.001 TAO5FHneW46...jJM694ty',
            'Transfer TAO0.002 TAO5FHneW46...jJM694ty',
            'Transfer TAO0.003 TAO5FHneW46...jJM694ty',
            'evm.withdraw',
            'Transfer TAO900 TAO5FHneW46...jJM694ty',
        ]);
    });

    it('opens bottom sheet on hint card click', async () => {
        sendMessageMock.mockResolvedValue({
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: MOCK_INNER_CALLS,
        });

        const { container } = render(<InnerCallsList methodHex="0x0b0204aabb" accounts={[]} />);

        await waitFor(() => screen.getByText('This call contains nested extrinsics'));

        fireEvent.click(container.querySelector('.inner-calls-hint')!);

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
        expect(screen.getByTestId('bottom-sheet').getAttribute('data-title')).toBe('Nested extrinsics');
    });

    it('shows error when decode fails', async () => {
        sendMessageMock.mockRejectedValue(new Error('RPC down'));

        render(<InnerCallsList methodHex="0x0b0204aabb" accounts={[]} />);

        await waitFor(() => {
            expect(screen.getByText(/Unable to decode/)).toBeTruthy();
        });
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
        const { container } = render(<InnerCallsList methodHex="0x1001" accounts={[]} />);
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

        const { container } = render(<InnerCallsList methodHex="0x0b0204aabb" accounts={[]} />);

        await waitFor(() => {
            expect(container.querySelector('.inner-calls-hint')).toBeNull();
        });
    });
});
