// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { BalanceCard } from '../BalanceCard';
import { portfolio, portfolioLoading, displayCurrency, walletState } from '../../lib/store';
import type { PortfolioSummary } from '../../../shared/types';
import { TOUR_TARGETS } from '../../tour/tourTargets';

const ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

// Exceeds the shared Tooltip's internal hover delay so the bubble becomes visible.
const TOOLTIP_SHOW_DELAY_MS = 500;

function setPortfolio(price: number | null) {
    const p: PortfolioSummary = {
        address: ADDR,
        available: 10,
        staked: 0,
        reserved: 0,
        rewards: 0,
        lending: [],
        taoPriceInFiat: price,
        fiatCurrency: 'usd',
        source: null,
        fetchedAt: Date.now(),
    };
    portfolio.value = p;
    portfolioLoading.value = false;
}

afterEach(() => {
    cleanup();
    portfolio.value = null;
    displayCurrency.value = 'tao';
});

describe('BalanceCard — a price that comes after the balances', () => {
    it('shows the balance in fiat once the state brings the price', async () => {
        const before = walletState.value;
        displayCurrency.value = 'fiat';
        setPortfolio(null);
        const { container } = render(<BalanceCard address={ADDR} showBalances />);
        expect(container.querySelector('.balance-hero-value')?.textContent).toBe('— USD');

        walletState.value = { ...before, taoPriceInFiat: 250, fiatCurrency: 'usd' };
        await vi.waitFor(() =>
            expect(container.querySelector('.balance-hero-value')?.textContent).toBe('2,500.00 USD'),
        );
        walletState.value = before;
    });
});

describe('BalanceCard — small balances', () => {
    it.each([
        [0.004, '0.0040 TAO'],
        [12.345, '12.35 TAO'],
        [0, '0 TAO'],
    ])('%d reads %s', (available, text) => {
        setPortfolio(5);
        portfolio.value = { ...portfolio.value!, available };
        const { container } = render(<BalanceCard address={ADDR} showBalances />);
        expect(container.querySelector('.balance-hero-value')?.textContent).toBe(text);
    });
});

describe('BalanceCard — rate tooltip', () => {
    it('exposes the stable home balance tour target', () => {
        setPortfolio(5);
        const { container } = render(<BalanceCard address={ADDR} showBalances />);

        expect(container.firstElementChild?.getAttribute('data-tour-id')).toBe(TOUR_TARGETS.homeFirstAccount.balance);
    });

    it('shows the TAO/fiat rate via a hover tooltip (no native title)', async () => {
        vi.useFakeTimers();
        try {
            displayCurrency.value = 'tao';
            setPortfolio(5);
            render(<BalanceCard address={ADDR} showBalances />);

            const suffix = screen.getByRole('button', { name: /switch to/i });
            expect(suffix.textContent).toBe('TAO');
            expect(suffix.getAttribute('title')).toBeNull();

            fireEvent.mouseEnter(suffix.parentElement as HTMLElement);
            await vi.advanceTimersByTimeAsync(TOOLTIP_SHOW_DELAY_MS);
            expect(screen.getByRole('tooltip').textContent).toContain('TAO/USD');
        } finally {
            vi.runOnlyPendingTimers();
            vi.useRealTimers();
        }
    });

    it('renders no tooltip when the price is unavailable', async () => {
        vi.useFakeTimers();
        try {
            displayCurrency.value = 'tao';
            setPortfolio(null);
            render(<BalanceCard address={ADDR} showBalances />);

            const suffix = screen.getByRole('button', { name: /switch to/i });
            fireEvent.mouseEnter(suffix.parentElement as HTMLElement);
            await vi.advanceTimersByTimeAsync(TOOLTIP_SHOW_DELAY_MS);
            expect(screen.queryByRole('tooltip')).toBeNull();
        } finally {
            vi.runOnlyPendingTimers();
            vi.useRealTimers();
        }
    });

    it('toggles the display currency when the suffix is clicked', () => {
        displayCurrency.value = 'tao';
        setPortfolio(5);
        render(<BalanceCard address={ADDR} showBalances />);

        fireEvent.click(screen.getByRole('button', { name: /switch to/i }));
        expect(displayCurrency.value).toBe('fiat');
    });
});
