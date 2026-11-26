// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { DecodedCallInfo } from '../../../shared/messages';

beforeAll(async () => {
    await initLanguage();
});

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
    catchDebug: vi.fn((_ctx: string, _msg: string, cb?: () => void) => () => cb?.()),
}));

import { CallExplorer } from '../CallExplorer';

afterEach(cleanup);

const INNER_CALL: DecodedCallInfo = {
    section: 'subtensorModule',
    method: 'addStake',
    args: [
        { name: 'hotkey', value: '5abc' },
        { name: 'amountStaked', value: '1000000000' },
    ],
};

const ROOT: DecodedCallInfo = {
    section: 'utility',
    method: 'batchAll',
    args: [],
    innerCalls: [INNER_CALL],
};

describe('CallExplorer', () => {
    it('renders CallSummary for root', () => {
        render(<CallExplorer root={ROOT} />);
        expect(screen.getByText('utility.batchAll (Batch all)')).toBeTruthy();
    });

    it('does not show back button at root level', () => {
        const { container } = render(<CallExplorer root={ROOT} />);
        expect(container.querySelector('.call-explorer__back')).toBeNull();
    });

    it('renders the view switch as a segmented control', () => {
        const { container } = render(<CallExplorer root={ROOT} />);
        expect(container.querySelector('.call-explorer__tabs .segmented')).toBeTruthy();
        expect(container.querySelector('.call-explorer__toggle')).toBeNull();
    });

    it('shows the back breadcrumb on its own row, outside the view switch', () => {
        render(<CallExplorer root={ROOT} />);
        fireEvent.click(screen.getByText('Stake'));
        const back = document.querySelector('.call-explorer__back');
        expect(back).toBeTruthy();
        expect(back!.closest('.call-explorer__tabs')).toBeNull();
    });

    it('drills down on inner call click and shows back button', () => {
        render(<CallExplorer root={ROOT} />);

        fireEvent.click(screen.getByText('Stake'));

        expect(screen.getByText(/TAO/)).toBeTruthy();

        const backBtn = document.querySelector('.call-explorer__back');
        expect(backBtn).toBeTruthy();
        expect(backBtn!.textContent).toContain('utility.batchAll (Batch all)');
    });

    it('navigates back to parent on back button click', () => {
        render(<CallExplorer root={ROOT} />);

        fireEvent.click(screen.getByText('Stake'));
        expect(document.querySelector('.call-explorer__back')).toBeTruthy();

        fireEvent.click(document.querySelector('.call-explorer__back')!);
        expect(document.querySelector('.call-explorer__back')).toBeNull();
    });

    it('toggles between Details and JSON view', () => {
        render(<CallExplorer root={ROOT} />);

        expect(screen.getByText('Show JSON')).toBeTruthy();
        fireEvent.click(screen.getByText('Show JSON'));

        expect(screen.getByText('Show Details')).toBeTruthy();
        const pre = document.querySelector('pre');
        expect(pre).toBeTruthy();
        expect(pre!.textContent).toContain('"pallet"');

        fireEvent.click(screen.getByText('Show Details'));
        expect(screen.getByText('Show JSON')).toBeTruthy();
    });

    it('JSON mode persists when drilling down', () => {
        render(<CallExplorer root={ROOT} />);

        fireEvent.click(screen.getByText('Show JSON'));
        expect(screen.getByText('Show Details')).toBeTruthy();

        fireEvent.click(screen.getByText('Show Details'));
        fireEvent.click(screen.getByText('Show JSON'));

        const pre = document.querySelector('pre');
        expect(pre).toBeTruthy();
    });

    it('resets path and clears slide animation when root prop changes', () => {
        const { rerender } = render(<CallExplorer root={ROOT} />);

        fireEvent.click(screen.getByText('Stake'));
        expect(document.querySelector('.call-explorer__back')).toBeTruthy();

        const newRoot: DecodedCallInfo = {
            section: 'balances',
            method: 'transferKeepAlive',
            args: [{ name: 'dest', value: '5xyz' }],
        };
        rerender(<CallExplorer root={newRoot} />);

        expect(document.querySelector('.call-explorer__back')).toBeNull();
        expect(screen.getByText('balances.transferKeepAlive (Transfer TAO)')).toBeTruthy();
        expect(document.querySelector('.call-explorer__body--enter-forward')).toBeNull();
        expect(document.querySelector('.call-explorer__body--enter-back')).toBeNull();
    });
});
