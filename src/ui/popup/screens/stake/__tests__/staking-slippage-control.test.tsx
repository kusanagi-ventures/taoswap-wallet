// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { StakingSlippageControl } from '../StakingSlippageControl';
import type { SlippageSetting, LimitPriceDescriptor } from '../slippage';
import { rateToLimitPriceRao, deviationPercentToRate } from '../slippage';

afterEach(cleanup);

const defaultDescriptor: LimitPriceDescriptor = {
    available: false,
    currentRate: null,
    direction: 'ceiling',
    unitSymbol: 'τ',
    unitLabel: 'τ',
};

function renderPercent(percent: number, onSlippageChange = vi.fn(), descriptor = defaultDescriptor) {
    const setting: SlippageSetting = { mode: 'percent', percent };
    const result = render(
        <StakingSlippageControl setting={setting} onSlippageChange={onSlippageChange} descriptor={descriptor} />,
    );
    return { ...result, onSlippageChange };
}

describe('StakingSlippageControl (percent mode)', () => {
    it('renders percent suffix and the wallet slippage range', () => {
        renderPercent(0.1);
        expect(screen.getByText('%')).toBeTruthy();
        expect(screen.getByPlaceholderText('0.1\u201310')).toBeTruthy();
    });

    it('emits preset values as SlippageSetting', () => {
        const onSlippageChange = vi.fn();
        renderPercent(0.1, onSlippageChange);
        fireEvent.click(screen.getByText('1%'));
        expect(onSlippageChange).toHaveBeenCalledWith({ mode: 'percent', percent: 1 });
    });

    it('emits custom valid values as SlippageSetting', () => {
        const onSlippageChange = vi.fn();
        renderPercent(0.1, onSlippageChange);
        fireEvent.input(screen.getByPlaceholderText('0.1\u201310'), { target: { value: '2.5' } });
        expect(onSlippageChange).toHaveBeenCalledWith({ mode: 'percent', percent: 2.5 });
    });

    it('reflects the active preset in the sliding indicator', () => {
        const { container } = renderPercent(1);
        const root = container.querySelector('.segmented') as HTMLElement;
        expect(root.style.getPropertyValue('--seg-index')).toBe('2');
        expect(root.classList.contains('segmented--no-active')).toBe(false);
    });

    it('hides the indicator when a custom (non-preset) value is active', () => {
        const { container } = renderPercent(2.5);
        const root = container.querySelector('.segmented') as HTMLElement;
        expect(root.classList.contains('segmented--no-active')).toBe(true);
    });

    it('does not emit zero, below-minimum, empty, trailing-dot, or invalid values', () => {
        const onSlippageChange = vi.fn();
        renderPercent(0.1, onSlippageChange);
        const input = screen.getByPlaceholderText('0.1\u201310');

        fireEvent.input(input, { target: { value: '0' } });
        fireEvent.input(input, { target: { value: '0.01' } });
        fireEvent.input(input, { target: { value: '' } });
        fireEvent.input(input, { target: { value: '1.' } });
        fireEvent.input(input, { target: { value: 'abc' } });

        expect(onSlippageChange).not.toHaveBeenCalled();
    });

    it('allows typing multi-digit values without losing intermediate input (draft state)', () => {
        const onSlippageChange = vi.fn();
        renderPercent(0.1, onSlippageChange);
        const input = screen.getByPlaceholderText('0.1\u201310') as HTMLInputElement;

        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: '1' } });
        expect(onSlippageChange).toHaveBeenCalledWith({ mode: 'percent', percent: 1 });

        fireEvent.input(input, { target: { value: '10' } });
        expect(onSlippageChange).toHaveBeenCalledWith({ mode: 'percent', percent: 10 });
    });

    it('reverts to committed state on blur with invalid draft', () => {
        const onSlippageChange = vi.fn();
        renderPercent(2.5, onSlippageChange);
        const input = screen.getByPlaceholderText('0.1\u201310') as HTMLInputElement;

        fireEvent.focus(input);
        fireEvent.input(input, { target: { value: '1.' } });
        expect(onSlippageChange).not.toHaveBeenCalled();

        fireEvent.blur(input);
        expect(input.value).toBe('2.5');
    });

    it('clears preset indicator while draft is active', () => {
        const { container } = renderPercent(1);
        const input = screen.getByPlaceholderText('0.1\u201310') as HTMLInputElement;
        const root = container.querySelector('.segmented') as HTMLElement;

        expect(root.classList.contains('segmented--no-active')).toBe(false);
        fireEvent.focus(input);
        expect(root.classList.contains('segmented--no-active')).toBe(true);
    });
});

describe('StakingSlippageControl (price mode)', () => {
    const descriptor: LimitPriceDescriptor = {
        available: true,
        currentRate: 2.0,
        direction: 'ceiling',
        unitSymbol: 'τ',
        unitLabel: 'τ/α',
    };

    const rate1pct = deviationPercentToRate(1, 2.0, 'ceiling');
    const rao1pct = rateToLimitPriceRao(rate1pct);
    const priceSetting: SlippageSetting = { mode: 'price', limitPriceRao: rao1pct };

    function renderPriceMode(settingOverride?: SlippageSetting) {
        const onSlippageChange = vi.fn();
        const result = render(
            <StakingSlippageControl
                setting={settingOverride ?? priceSetting}
                onSlippageChange={onSlippageChange}
                descriptor={descriptor}
            />,
        );
        return { ...result, onSlippageChange };
    }

    it('shows composite unit label as suffix in price mode', () => {
        renderPriceMode();
        const suffixes = document.querySelectorAll('.slippage-suffix');
        const unitSuffix = Array.from(suffixes).find((el) => el.textContent === 'τ/α');
        expect(unitSuffix).toBeTruthy();
    });

    it('mode switcher is visible with two options', () => {
        renderPriceMode();
        const modeSwitcher = document.querySelector('.slippage-mode-switcher');
        expect(modeSwitcher).toBeTruthy();
    });

    it('mode switcher is hidden when descriptor has no currentRate', () => {
        const noRateDesc: LimitPriceDescriptor = { ...descriptor, currentRate: null };
        render(
            <StakingSlippageControl
                setting={{ mode: 'percent', percent: 1 }}
                onSlippageChange={vi.fn()}
                descriptor={noRateDesc}
            />,
        );
        const modeSwitcher = document.querySelector('.slippage-mode-switcher');
        expect(modeSwitcher).toBeNull();
    });

    it('preset click in price mode emits price setting with correct RAO', () => {
        const { onSlippageChange } = renderPriceMode();
        fireEvent.click(screen.getByText('3%'));
        expect(onSlippageChange).toHaveBeenCalled();
        const emitted = onSlippageChange.mock.calls[0][0] as SlippageSetting;
        expect(emitted.mode).toBe('price');
        if (emitted.mode === 'price') {
            const expected = rateToLimitPriceRao(deviationPercentToRate(3, 2.0, 'ceiling'));
            expect(emitted.limitPriceRao).toBe(expected);
        }
    });

    it('highlights the active preset via exact RAO match', () => {
        const { container } = renderPriceMode();
        const presetSegmented = container.querySelectorAll('.segmented')[1] as HTMLElement;
        expect(presetSegmented.classList.contains('segmented--no-active')).toBe(false);
    });

    it('disables controls when price mode but rate unavailable', () => {
        const noRateDesc: LimitPriceDescriptor = { ...descriptor, currentRate: null };
        const onSlippageChange = vi.fn();
        render(
            <StakingSlippageControl
                setting={{ mode: 'price', limitPriceRao: '510000000' }}
                onSlippageChange={onSlippageChange}
                descriptor={noRateDesc}
            />,
        );
        const buttons = document.querySelectorAll('.segmented__option');
        buttons.forEach((btn) => expect((btn as HTMLButtonElement).disabled).toBe(true));
        const input = document.querySelector('.slippage-custom__input') as HTMLInputElement;
        expect(input.disabled).toBe(true);
        fireEvent.click(buttons[0]!);
        expect(onSlippageChange).not.toHaveBeenCalled();
    });
});
