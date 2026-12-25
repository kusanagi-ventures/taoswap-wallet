// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { initLanguage } from '../../../../../i18n';
import { StakingSlippageControl } from '../StakingSlippageControl';
import { resolveSlippage, slippageRefusal, type SlippageSetting, type LimitPriceDescriptor } from '../slippage';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

/** The control as a form holds it: what it signs, or nothing once it refuses what is typed. */
function form(direction: 'ceiling' | 'floor', market: number, start: SlippageSetting) {
    const held = { setting: start, descriptor: {} as LimitPriceDescriptor };
    function Form({ currentRate }: { currentRate: number }) {
        const [setting, setSetting] = useState(start);
        held.setting = setting;
        held.descriptor = { available: true, currentRate, direction, unitSymbol: 'τ', unitLabel: 'τ/α' };
        return <StakingSlippageControl setting={setting} onSlippageChange={setSetting} descriptor={held.descriptor} />;
    }
    const view = render(<Form currentRate={market} />);
    const box = () => screen.getByRole<HTMLInputElement>('textbox');
    const key = (typed: string) => fireEvent.input(box(), { target: { value: box().value + typed } });
    return {
        box,
        key,
        type: (typed: string) => {
            fireEvent.focus(box());
            fireEvent.input(box(), { target: { value: '' } });
            for (const typedKey of typed) key(typedKey);
        },
        paste: (value: string) => fireEvent.input(box(), { target: { value } }),
        moveMarket: (currentRate: number) => view.rerender(<Form currentRate={currentRate} />),
        signed: () =>
            slippageRefusal(held.setting, held.descriptor)
                ? null
                : resolveSlippage(held.setting, held.descriptor).limitPriceRaoOverride,
        percent: () => (held.setting.mode === 'percent' ? held.setting.percent : null),
        said: () => screen.queryByRole('alert')?.textContent ?? null,
    };
}
const priced = (direction: 'ceiling' | 'floor', market: number) => {
    const control = form(direction, market, { mode: 'percent', percent: 0.1 });
    fireEvent.click(screen.getByText('τ/α'));
    return control;
};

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

    const refused = ['0', '0.05', '0.09', '', 'abc', '10.01', '25', '9'.repeat(30)];
    it.each(refused)('holds nothing for %j, and says the range, once left too', (typed) => {
        const control = form('ceiling', 0.025, { mode: 'percent', percent: 3 });
        control.type(typed);
        expect(control.box().value).toBe(typed.replace('abc', ''));
        expect(slippageRefusal({ mode: 'percent', percent: control.percent()! }, {} as LimitPriceDescriptor)).toBe(
            'range',
        );
        expect(control.said()).toBe('From 0.1 to 10%.');
        expect(control.box().getAttribute('aria-invalid')).toBe('true');
        fireEvent.blur(control.box());
        expect(control.said()).toBe('From 0.1 to 10%.');
        fireEvent.click(screen.getByText('1%'));
        expect([control.percent(), control.said()]).toEqual([1, null]);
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

    it('gives a tolerance that is a preset to its button once left', () => {
        const control = form('ceiling', 0.025, { mode: 'percent', percent: 2.5 });
        const pressed = () => screen.getAllByRole('button', { pressed: true }).map((option) => option.textContent);
        control.type('3');
        expect([control.box().value, control.percent(), pressed()]).toEqual(['3', 3, ['%']]);
        fireEvent.blur(control.box());
        expect([control.box().value, control.percent(), pressed()]).toEqual(['', 3, ['%', '3%']]);
    });

    it('holds what is typed at every key, and shows it once left', () => {
        const control = form('ceiling', 0.025, { mode: 'percent', percent: 3 });
        const seen: unknown[] = [];
        control.type('');
        for (const typed of '2.75') {
            control.key(typed);
            seen.push([control.box().value, control.percent(), control.said()]);
        }
        expect(seen).toEqual([
            ['2', 2, null],
            ['2.', 2, null],
            ['2.7', 2.7, null],
            ['2.75', 2.75, null],
        ]);
        fireEvent.blur(control.box());
        expect(control.box().value).toBe('2.75');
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

    const priceSetting: SlippageSetting = { mode: 'price', price: '2.02', accepted: true };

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
        expect(onSlippageChange).toHaveBeenCalledWith({ mode: 'price', price: '2.06', accepted: true });
    });

    it('highlights the active preset via exact RAO match', () => {
        const { container } = renderPriceMode();
        const presetSegmented = container.querySelectorAll('.segmented')[1] as HTMLElement;
        expect(presetSegmented.classList.contains('segmented--no-active')).toBe(false);
    });

    it('disables controls when price mode but rate unavailable, and still shows the price it holds', () => {
        const noRateDesc: LimitPriceDescriptor = { ...descriptor, currentRate: null };
        const onSlippageChange = vi.fn();
        render(
            <StakingSlippageControl
                setting={{ mode: 'price', price: '0.51', accepted: true }}
                onSlippageChange={onSlippageChange}
                descriptor={noRateDesc}
            />,
        );
        const buttons = document.querySelectorAll('.segmented__option');
        buttons.forEach((btn) => expect((btn as HTMLButtonElement).disabled).toBe(true));
        const input = document.querySelector('.slippage-custom__input') as HTMLInputElement;
        expect(input.disabled).toBe(true);
        expect(input.value).toBe('0.51');
        expect(screen.getByText('τ/α')).toBeTruthy();
        (buttons[0] as HTMLButtonElement).click();
        expect(onSlippageChange).not.toHaveBeenCalled();
    });
});

describe('StakingSlippageControl (a price as it is typed)', () => {
    const NOT_ABOVE = (market: string) =>
        `The market is at ${market}, and the network refuses a limit that is not above it. This order does not wait for the price to fall.`;
    const NOT_BELOW = (market: string) =>
        `The market is at ${market}, and the network refuses a limit that is not below it. This order does not wait for the price to rise.`;

    it.each([
        ['ceiling', 0.025, '0.0251', '25100000'],
        ['ceiling', 0.1098, '0.1109', '110900000'],
        ['ceiling', 0.09, '0.0950', '95000000'],
        ['floor', 0.025, '0.0249', '24900000'],
        ['floor', 0.11002, '0.1099', '109900000'],
        ['floor', 0.0207, '0.0206', '20600000'],
        ['floor', 1.005, '1.0009', '1000900000'],
    ] as const)(
        'for a %s with the market at %s, %s is what is shown and what is signed',
        (direction, market, typed, rao) => {
            const control = priced(direction, market);
            const seen: string[] = [];
            control.type('');
            for (const key of typed) {
                control.key(key);
                seen.push(control.box().value);
            }
            expect(seen).toEqual([...typed].map((_, i) => typed.slice(0, i + 1)));
            expect(control.signed()).toBe(rao);
            expect(control.said()).toBeNull();
            expect(control.box().getAttribute('aria-invalid')).toBeNull();
            fireEvent.blur(control.box());
            expect(control.box().value).toBe(typed);
        },
    );

    it.each([
        ['ceiling', '0.02', NOT_ABOVE('0.025')],
        ['ceiling', '0.024', NOT_ABOVE('0.025')],
        ['ceiling', '0.025', NOT_ABOVE('0.025')],
        ['ceiling', '0.02501', 'From 0.025025 to 0.0275: 0.1 to 10% above the market price.'],
        ['ceiling', '0.25', 'From 0.025025 to 0.0275: 0.1 to 10% above the market price.'],
        ['floor', '0.03', NOT_BELOW('0.025')],
        ['floor', '0.025', NOT_BELOW('0.025')],
        ['floor', '0.02499', 'From 0.0225 to 0.024975: 0.1 to 10% below the market price.'],
        ['floor', '0.0025', 'From 0.0225 to 0.024975: 0.1 to 10% below the market price.'],
        ['floor', '0', 'From 0.0225 to 0.024975: 0.1 to 10% below the market price.'],
        ['ceiling', '', 'From 0.025025 to 0.0275: 0.1 to 10% above the market price.'],
    ] as const)(
        'for a %s, %j is kept in the box, signs nothing and says why, once left too',
        (direction, typed, why) => {
            const control = priced(direction, 0.025);
            const former = control.signed();
            expect(former).not.toBeNull();
            control.type(typed);
            for (const leave of [false, true]) {
                if (leave) fireEvent.blur(control.box());
                expect([control.box().value, control.signed(), control.said()]).toEqual([typed, null, why]);
            }
            const note = screen.getByRole('alert');
            expect(control.box().getAttribute('aria-describedby')).toBe(note.id);
            fireEvent.click(screen.getByText('1%'));
            expect(control.said()).toBeNull();
            expect(control.signed()).toBe(direction === 'ceiling' ? '25250000' : '24750000');
        },
    );

    it('stops at the ninth decimal, the last that a limit can hold', () => {
        const control = priced('ceiling', 0.025);
        control.type('0.0251234567');
        expect(control.box().value).toBe('0.025123456');
        expect(control.signed()).toBe('25123456');
        control.paste('0,02512345678');
        expect(control.box().value).toBe('0.025123456');
        expect(control.signed()).toBe('25123456');
        control.paste('2.51e-2');
        expect([control.box().value, control.signed()]).toEqual(['0.0251', '25100000']);
    });

    it('is left as typed while the market moves, and judged by the market that is there', () => {
        const control = priced('ceiling', 0.025);
        control.type('0.02');
        control.moveMarket(0.0249);
        expect(control.box().value).toBe('0.02');
        control.key('5');
        control.moveMarket(0.0251);
        control.key('2');
        expect([control.box().value, control.signed()]).toEqual(['0.0252', '25200000']);

        control.moveMarket(0.02519);
        expect([control.box().value, control.signed(), control.said()]).toEqual(['0.0252', '25200000', null]);
        control.moveMarket(0.0253);
        expect([control.box().value, control.signed()]).toEqual(['0.0252', null]);
        expect(control.said()).toBe(NOT_ABOVE('0.0253'));
        control.moveMarket(0.02);
        expect([control.box().value, control.signed(), control.said()]).toEqual(['0.0252', '25200000', null]);
    });

    it('names a range that it takes to its last figure', () => {
        const control = priced('floor', 0.110020431);
        control.type('1');
        expect(control.said()).toBe(NOT_BELOW('0.110020431'));
        control.type('0.01');
        const [, least, most] = /^From (\S+) to (\S+):/.exec(control.said()!)!;
        for (const end of [least, most]) {
            control.type(end);
            expect([control.box().value, control.said()]).toEqual([end, null]);
        }
    });

    it('goes back to the default tolerance, not to the widest, when the price was refused', () => {
        const control = priced('ceiling', 0.025);
        control.type('0.02');
        fireEvent.click(screen.getByText('%', { selector: '.slippage-mode-switcher *' }));
        expect([control.percent(), control.said()]).toEqual([0.1, null]);
    });
});
