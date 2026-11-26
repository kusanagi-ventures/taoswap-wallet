/**
 * Unit tests for AccountMetricLink.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';

const { pushMock, selectAccountMock } = vi.hoisted(() => ({
    pushMock: vi.fn(),
    selectAccountMock: vi.fn(),
}));

vi.mock('../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
}));

vi.mock('../../lib/store', () => ({
    selectAccount: (...args: unknown[]) => selectAccountMock(...args),
}));

import { AccountMetricLink } from '../AccountMetricLink';

describe('AccountMetricLink', () => {
    beforeEach(() => {
        pushMock.mockClear();
        selectAccountMock.mockClear();
    });
    afterEach(() => cleanup());

    it('renders children inside a subtle link button', () => {
        render(<AccountMetricLink target="portfolio">12.5 TAO</AccountMetricLink>);
        const btn = screen.getByRole('button', { name: '12.5 TAO' });
        expect(btn).toBeTruthy();
        expect(btn.classList.contains('link-subtle')).toBe(true);
    });

    it('navigates to the portfolio screen without activating any account', () => {
        render(
            <AccountMetricLink target="portfolio" address="5Addr1">
                12.5 TAO
            </AccountMetricLink>,
        );
        fireEvent.click(screen.getByRole('button'));

        expect(pushMock).toHaveBeenCalledWith('portfolio');
        expect(selectAccountMock).not.toHaveBeenCalled();
    });

    it('activates the given account before opening the staked positions screen', () => {
        render(
            <AccountMetricLink target="stakes" address="5Addr2">
                3.0 TAO
            </AccountMetricLink>,
        );
        fireEvent.click(screen.getByRole('button'));

        expect(selectAccountMock).toHaveBeenCalledWith('5Addr2');
        expect(pushMock).toHaveBeenCalledWith('stakes');
        expect(selectAccountMock.mock.invocationCallOrder[0]).toBeLessThan(pushMock.mock.invocationCallOrder[0]);
    });

    it('opens the staked positions screen without activation when no address is given', () => {
        render(<AccountMetricLink target="stakes">3.0 TAO</AccountMetricLink>);
        fireEvent.click(screen.getByRole('button'));

        expect(selectAccountMock).not.toHaveBeenCalled();
        expect(pushMock).toHaveBeenCalledWith('stakes');
    });
});
