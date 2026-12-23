// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/preact';
import type { DecodedCallInfo } from '../../../shared/messages';
import { setupI18nForTests } from '../../../i18n/test-setup';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

beforeAll(async () => {
    await setupI18nForTests();
});

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({ open, title, children }: { open: boolean; title?: string; children: preact.ComponentChildren }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

vi.mock('../CallExplorer', () => ({
    CallExplorer: ({ root }: { root: DecodedCallInfo }) => (
        <div data-testid="call-explorer">
            {root.section}.{root.method}
        </div>
    ),
}));

import { InnerCallsSheet } from '../InnerCallsSheet';

const ROOT: DecodedCallInfo = {
    section: 'utility',
    method: 'batchAll',
    args: [],
    innerCalls: [
        { section: 'balances', method: 'transferKeepAlive', args: [{ name: 'value', value: '2000000000' }] },
        {
            section: 'subtensorModule',
            method: 'addStake',
            args: [
                { name: 'hotkey', value: '5xyz' },
                { name: 'netuid', value: '18' },
                { name: 'amountStaked', value: '1000000000' },
            ],
        },
    ],
};

afterEach(cleanup);

describe('InnerCallsSheet', () => {
    it('renders hint row with text and count badge', () => {
        const { container } = render(<InnerCallsSheet root={ROOT} count={2} />);

        expect(screen.getByText('This call contains nested extrinsics')).toBeTruthy();
        const badge = container.querySelector('.call-summary__count');
        expect(badge).toBeTruthy();
        expect(badge!.textContent).toBe('2');
    });

    it('groups the hint and preview rows inside a single card', () => {
        const { container } = render(<InnerCallsSheet root={ROOT} count={2} />);

        const card = container.querySelector('.nested-calls-card');
        expect(card).toBeTruthy();
        expect(card!.querySelector('.inner-calls-hint')).toBeTruthy();
        expect(card!.querySelectorAll('.inner-calls-preview-row').length).toBe(2);
    });

    it('renders preview rows as separate card-style buttons', () => {
        const { container } = render(<InnerCallsSheet root={ROOT} count={2} />);

        const rows = container.querySelectorAll('.inner-calls-preview-row');
        expect(rows.length).toBe(2);

        const labels = container.querySelectorAll('.inner-calls-preview-row__label');
        expect(labels[0].textContent).toBe('Transfer TAO');
        expect(labels[1].textContent).toBe('Stake');

        const details = container.querySelectorAll('.inner-calls-preview-row__detail');
        expect(details[0].textContent).toBe('2 TAO');
        expect(details[1].textContent).toBe('1 TAO5xyz');
    });

    it('opens bottom sheet on hint click', () => {
        const { container } = render(<InnerCallsSheet root={ROOT} count={2} />);

        expect(screen.queryByTestId('bottom-sheet')).toBeNull();

        fireEvent.click(container.querySelector('.inner-calls-hint')!);

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
        expect(screen.getByTestId('bottom-sheet').getAttribute('data-title')).toBe('Nested extrinsics');
        expect(screen.getByTestId('call-explorer')).toBeTruthy();
    });

    it('opens bottom sheet on preview row click', () => {
        const { container } = render(<InnerCallsSheet root={ROOT} count={2} />);

        expect(screen.queryByTestId('bottom-sheet')).toBeNull();

        fireEvent.click(container.querySelectorAll('.inner-calls-preview-row')[0]);

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
    });
});
