// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/preact';
import { taoStringToRao } from '../../../../../shared/utils';
import { initLanguage } from '../../../../../i18n';
import { AmountInput, type AmountInputProps } from '../AmountInput';

vi.mock('../../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="balance-spinner" />,
}));
vi.mock('../../../../components/icons', () => ({
    ChevronDownIcon: () => <span data-testid="chevron-icon" />,
    HelpCircleIcon: (props: any) => <span data-testid="help-circle-icon" style={{ color: props.color }} />,
}));
vi.mock('../../../../components/ui', () => ({
    Tooltip: ({ text, children }: { text: string; children: any }) => (
        <span data-testid="tooltip" data-tooltip-text={text}>
            {children}
        </span>
    ),
}));

const BASE: AmountInputProps = {
    value: '',
    onInput: vi.fn(),
    tokenSymbol: 'TAO',
    balanceDisplay: '5.000',
    inputLabel: 'Source amount',
};

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('AmountInput', () => {
    it('exposes the amount input through its caller-provided accessible name', () => {
        render(<AmountInput {...BASE} />);
        expect(screen.getByRole('textbox', { name: 'Source amount' })).toBeTruthy();
    });

    it('renders token chip with tokenSymbol', () => {
        render(<AmountInput {...BASE} />);
        expect(screen.getByText('TAO')).toBeTruthy();
    });

    it('renders tokenIcon inside chip when provided', () => {
        render(<AmountInput {...BASE} tokenIcon={<span data-testid="token-icon" />} />);
        expect(screen.getByTestId('token-icon')).toBeTruthy();
    });

    it('calls onTokenClick when chip clicked', () => {
        const onTokenClick = vi.fn();
        render(<AmountInput {...BASE} onTokenClick={onTokenClick} />);
        const chip = screen.getByText('TAO').closest('button')!;
        fireEvent.click(chip);
        expect(onTokenClick).toHaveBeenCalled();
    });

    it('does not render chevron when showChevron is false', () => {
        render(<AmountInput {...BASE} />);
        expect(screen.queryByTestId('chevron-icon')).toBeNull();
    });

    it('renders chevron when showChevron is true', () => {
        render(<AmountInput {...BASE} showChevron onTokenClick={() => {}} />);
        expect(screen.getByTestId('chevron-icon')).toBeTruthy();
    });

    it('renders Max link next to balance when onMax provided and balance ready', () => {
        const onMax = vi.fn();
        render(<AmountInput {...BASE} onMax={onMax} />);
        const maxBtn = screen.getByText('Max') as HTMLButtonElement;
        expect(maxBtn.disabled).toBe(false);
        expect(maxBtn.classList.contains('stake-max-link--pending')).toBe(false);
        fireEvent.click(maxBtn);
        expect(onMax).toHaveBeenCalled();
    });

    it('reserves Max slot while balance is loading (no layout jump / no click)', () => {
        const onMax = vi.fn();
        render(<AmountInput {...BASE} balanceDisplay={null} onMax={onMax} />);
        const maxBtn = screen.getByText('Max') as HTMLButtonElement;
        expect(maxBtn).toBeTruthy();
        expect(maxBtn.disabled).toBe(true);
        expect(maxBtn.classList.contains('stake-max-link--pending')).toBe(true);
        expect(maxBtn.getAttribute('aria-hidden')).toBe('true');
        fireEvent.click(maxBtn);
        expect(onMax).not.toHaveBeenCalled();
    });

    it('does not render Max when onMax not provided', () => {
        render(<AmountInput {...BASE} />);
        expect(screen.queryByText('Max')).toBeNull();
    });

    it('does not reserve Max while loading when onMax omitted', () => {
        render(<AmountInput {...BASE} balanceDisplay={null} />);
        expect(screen.queryByText('Max')).toBeNull();
    });

    it('applies danger border class when insufficient=true', () => {
        const { container } = render(<AmountInput {...BASE} insufficient />);
        const card = container.querySelector('.card')!;
        expect(card.classList.contains('card--danger')).toBe(true);
    });

    it('applies center token class only when centerTokenPicker=true', () => {
        const { container, rerender } = render(<AmountInput {...BASE} centerTokenPicker />);
        expect(container.querySelector('.card')!.classList.contains('stake-card--center-token')).toBe(true);

        rerender(<AmountInput {...BASE} centerTokenPicker={false} />);
        expect(container.querySelector('.card')!.classList.contains('stake-card--center-token')).toBe(false);
    });

    it('does not apply danger border class when insufficient=false', () => {
        const { container } = render(<AmountInput {...BASE} insufficient={false} />);
        const card = container.querySelector('.card')!;
        expect(card.classList.contains('card--danger')).toBe(false);
    });

    it('shows BalanceSpinner when balanceDisplay is null', () => {
        render(<AmountInput {...BASE} balanceDisplay={null} />);
        expect(screen.getByTestId('balance-spinner')).toBeTruthy();
    });

    it("renders default balance label 'Balance'", () => {
        render(<AmountInput {...BASE} balanceDisplay="5.000" />);
        expect(screen.getByText(/Balance:/)).toBeTruthy();
    });

    it('renders custom balanceLabel when provided', () => {
        render(<AmountInput {...BASE} balanceDisplay="5.000" balanceLabel="Staked" />);
        expect(screen.getByText(/Staked:/)).toBeTruthy();
    });

    it('shows formatted balance with token symbol', () => {
        render(<AmountInput {...BASE} balanceDisplay="5.000" />);
        expect(screen.getByText(/Balance:/)).toBeTruthy();
        expect(screen.getByText(/5\.000/)).toBeTruthy();
    });

    it('disables token chip when onTokenClick not provided', () => {
        render(<AmountInput {...BASE} />);
        const chip = screen.getByText('TAO').closest('button')!;
        expect(chip.disabled).toBe(true);
    });

    it('enables token chip when onTokenClick provided', () => {
        render(<AmountInput {...BASE} onTokenClick={() => {}} />);
        const chip = screen.getByText('TAO').closest('button')!;
        expect(chip.disabled).toBe(false);
    });

    it('renders footer content inside card when footer prop provided', () => {
        const { container } = render(
            <AmountInput {...BASE} footer={<span data-testid="footer-child">Validator pill</span>} />,
        );
        expect(screen.getByTestId('footer-child')).toBeTruthy();
        const card = container.querySelector('.card')!;
        expect(card.contains(screen.getByTestId('footer-child'))).toBe(true);
    });

    it('renders footer in second row of card', () => {
        const { container } = render(<AmountInput {...BASE} footer={<span>pill</span>} />);
        const row2 = container.querySelector('.stake-card-row2');
        expect(row2).toBeTruthy();
        expect(row2!.textContent).toContain('pill');
    });

    it('renders amount input before token chip (left-to-right order)', () => {
        const { container } = render(<AmountInput {...BASE} showChevron onTokenClick={() => {}} />);
        const row1 = container.querySelector('.stake-card-row1')!;
        const chip = row1.querySelector('.stake-token-chip')!;
        const inputCol = row1.querySelector('.stake-input-col')!;
        const children = Array.from(row1.children);
        expect(children.indexOf(inputCol)).toBeLessThan(children.indexOf(chip));
    });

    it('renders token symbol before amount input when a token is selected', () => {
        const { container } = render(<AmountInput {...BASE} tokenName="Root subnet" value="12" />);
        const valueRow = container.querySelector('.stake-value-row')!;
        const suffix = valueRow.querySelector('.stake-value-suffix')!;
        const input = valueRow.querySelector('input.stake-amount-input')!;
        expect(suffix).toBeTruthy();
        expect(suffix.textContent).toBe('TAO');
        expect(suffix.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('renders balance before footer in second row (left-to-right order)', () => {
        const { container } = render(
            <AmountInput {...BASE} footer={<span data-testid="footer-child">Validator pill</span>} />,
        );
        const row2 = container.querySelector('.stake-card-row2')!;
        const footer = screen.getByTestId('footer-child');
        const balance = row2.querySelector('.u-text-sm')!;
        expect(balance.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('does not apply danger class by default', () => {
        const { container } = render(<AmountInput {...BASE} />);
        const card = container.querySelector('.card')!;
        expect(card.classList.contains('card--danger')).toBe(false);
    });

    describe('loading prop', () => {
        it('keeps input editable with pulse styling when loading=true and value is empty', () => {
            const { container } = render(<AmountInput {...BASE} loading value="" />);
            const input = container.querySelector('input.stake-amount-input') as HTMLInputElement;
            expect(input).toBeTruthy();
            expect(input.className).toContain('text-pulse');
            expect(input.value).toBe('');
        });

        it('keeps input editable with stale value when loading=true', () => {
            const { container } = render(<AmountInput {...BASE} loading value="1.5" />);
            const input = container.querySelector('input.stake-amount-input') as HTMLInputElement;
            expect(input).toBeTruthy();
            expect(input.className).toContain('text-pulse');
            expect(input.value).toBe('1.5');
        });

        it('calls onInput while loading so cross-field edit works after Max', () => {
            const onInput = vi.fn();
            const { container } = render(<AmountInput {...BASE} onInput={onInput} loading value="1.5" />);
            const input = container.querySelector('input.stake-amount-input') as HTMLInputElement;
            fireEvent.input(input, { target: { value: '1.56' } });
            expect(onInput).toHaveBeenCalled();
        });

        it('renders normal input when loading=false', () => {
            const { container } = render(<AmountInput {...BASE} loading={false} value="2.0" />);
            const input = container.querySelector('input.stake-amount-input') as HTMLInputElement;
            expect(input.className).not.toContain('text-pulse');
            expect(input.value).toBe('2.0');
        });
    });

    describe('disabled click overlay', () => {
        it('renders overlay when disabled with onDisabledClick', () => {
            const { container } = render(<AmountInput {...BASE} disabled value="100" onDisabledClick={vi.fn()} />);
            expect(container.querySelector('.stake-input-overlay')).toBeTruthy();
        });

        it('does not render overlay when enabled', () => {
            const { container } = render(
                <AmountInput {...BASE} disabled={false} value="100" onDisabledClick={vi.fn()} />,
            );
            expect(container.querySelector('.stake-input-overlay')).toBeNull();
        });

        it('does not render overlay when onDisabledClick is omitted', () => {
            const { container } = render(<AmountInput {...BASE} disabled value="100" />);
            expect(container.querySelector('.stake-input-overlay')).toBeNull();
        });

        it('calls onDisabledClick when overlay is clicked', () => {
            const onDisabledClick = vi.fn();
            const { container } = render(
                <AmountInput {...BASE} disabled value="100" onDisabledClick={onDisabledClick} />,
            );
            fireEvent.click(container.querySelector('.stake-input-overlay')!);
            expect(onDisabledClick).toHaveBeenCalledTimes(1);
        });
    });
});

describe('AmountInput precision', () => {
    it.each(['Source amount', 'Destination amount'])(
        'keeps %s and its state callback within rao precision',
        (inputLabel) => {
            const onInput = vi.fn();
            render(<AmountInput {...BASE} inputLabel={inputLabel} onInput={onInput} />);
            const input = screen.getByRole('textbox', { name: inputLabel }) as HTMLInputElement;
            fireEvent.input(input, { target: { value: '1.1234567891' } });
            expect(input.value).toBe('1.123456789');
            expect(onInput).toHaveBeenCalledExactlyOnceWith(input.value);
            expect(taoStringToRao(input.value)).toBe(1123456789n);
        },
    );

    it('keeps the field editable after rejecting a tenth digit', () => {
        const onInput = vi.fn();
        render(<AmountInput {...BASE} onInput={onInput} value="1.123456789" />);
        const input = screen.getByRole('textbox') as HTMLInputElement;
        for (const [raw, expected] of [
            ['1.1234567899', '1.123456789'],
            ['1.12345678', '1.12345678'],
            ['1.123456780', '1.123456780'],
            ['', ''],
            ['0.', '0.'],
            ['0.000000001', '0.000000001'],
        ]) {
            fireEvent.input(input, { target: { value: raw } });
            expect(input.value).toBe(expected);
            expect(onInput).toHaveBeenLastCalledWith(expected);
        }
    });
});
