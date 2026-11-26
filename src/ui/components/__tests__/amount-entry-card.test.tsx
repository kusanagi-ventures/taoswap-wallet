// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { AmountEntryCard } from '../AmountEntryCard';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

const noop = () => {};

describe('AmountEntryCard', () => {
    it('renders the value, unit symbol, and quick actions', () => {
        const { getByText, container } = render(
            <AmountEntryCard value="1.5" onInput={noop} symbol="τ" onFraction={noop} onMax={noop} />,
        );
        expect((container.querySelector('input') as HTMLInputElement).value).toBe('1.5');
        expect(container.querySelector('.send-amount-card__value > span')?.textContent).toBe('τ');
        expect(getByText('25%')).toBeTruthy();
        expect(getByText('50%')).toBeTruthy();
        expect(getByText('Max')).toBeTruthy();
    });

    it('emits filtered input and fires fraction/max callbacks', () => {
        const onInput = vi.fn();
        const onFraction = vi.fn();
        const onMax = vi.fn();
        const { getByText, container } = render(
            <AmountEntryCard value="" onInput={onInput} symbol="τ" onFraction={onFraction} onMax={onMax} />,
        );
        fireEvent.input(container.querySelector('input') as HTMLInputElement, { target: { value: '2.5' } });
        expect(onInput).toHaveBeenCalledWith('2.5');

        fireEvent.click(getByText('25%'));
        expect(onFraction).toHaveBeenCalledWith(25);
        fireEvent.click(getByText('Max'));
        expect(onMax).toHaveBeenCalledTimes(1);
    });

    it('applies the danger style when insufficient', () => {
        const { container } = render(
            <AmountEntryCard value="9" onInput={noop} symbol="τ" onFraction={noop} onMax={noop} insufficient />,
        );
        expect(container.querySelector('.send-amount-card--danger')).toBeTruthy();
    });

    it('invokes onEnter when Enter is pressed', () => {
        const onEnter = vi.fn();
        const { container } = render(
            <AmountEntryCard value="1" onInput={noop} symbol="τ" onFraction={noop} onMax={noop} onEnter={onEnter} />,
        );
        fireEvent.keyDown(container.querySelector('input') as HTMLInputElement, { key: 'Enter' });
        expect(onEnter).toHaveBeenCalledTimes(1);
    });
});
