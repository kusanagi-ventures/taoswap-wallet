// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { createRef } from 'preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
    ListRow,
    ListRowAction,
    ListRowButton,
    PickerDisplay,
    PickerTrigger,
    RadioGroup,
    RadioRow,
    SurfaceButton,
} from '../SurfaceButton';

const { debugMock } = vi.hoisted(() => ({ debugMock: vi.fn() }));

vi.mock('../../../shared/logger', async (importOriginal) => {
    const logger = await importOriginal<typeof import('../../../shared/logger')>();
    return { ...logger, debug: (...args: unknown[]) => debugMock(...args) };
});

function RadioGroupHarness({
    onSelect = vi.fn(),
    onReselect,
}: {
    onSelect?: (value: string) => unknown;
    onReselect?: (value: string) => void;
}) {
    const [selected, setSelected] = useState('alpha');
    const select = (value: string) => {
        const result = onSelect(value);
        setSelected(value);
        return result;
    };

    return (
        <RadioGroup aria-label="Display mode">
            <RadioRow
                selected={selected === 'alpha'}
                onClick={() => select('alpha')}
                onReselect={onReselect ? () => onReselect('alpha') : undefined}
            >
                Alpha
            </RadioRow>
            <RadioRow selected={selected === 'disabled'} disabled onClick={() => select('disabled')}>
                Disabled
            </RadioRow>
            <RadioRow
                selected={selected === 'omega'}
                onClick={() => select('omega')}
                onReselect={onReselect ? () => onReselect('omega') : undefined}
            >
                Omega
            </RadioRow>
        </RadioGroup>
    );
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, reject, resolve };
}

function AsyncRadioGroupHarness({
    onSelect,
    onReselect,
    revision = 0,
}: {
    onSelect: (value: string) => Promise<void>;
    onReselect?: (value: string) => void;
    revision?: number;
}) {
    const [selected, setSelected] = useState('alpha');
    const select = async (value: string) => {
        await onSelect(value);
        setSelected(value);
    };

    return (
        <RadioGroup aria-label="Async mode" data-revision={revision}>
            <RadioRow
                selected={selected === 'alpha'}
                onClick={() => select('alpha')}
                onReselect={onReselect ? () => onReselect('alpha') : undefined}
            >
                Async alpha
            </RadioRow>
            <RadioRow
                selected={selected === 'omega'}
                onClick={() => select('omega')}
                onReselect={onReselect ? () => onReselect('omega') : undefined}
            >
                Async omega
            </RadioRow>
            <RadioRow selected={selected === 'zeta'} onClick={() => select('zeta')}>
                Async zeta
            </RadioRow>
        </RadioGroup>
    );
}

afterEach(() => {
    cleanup();
    debugMock.mockReset();
});

describe('SurfaceButton', () => {
    it('owns semantic surface and interaction state in the DOM', () => {
        const onClick = vi.fn();
        render(
            <SurfaceButton surface="row" selected selectedTone="warning" onClick={onClick}>
                Account
            </SurfaceButton>,
        );

        const button = screen.getByRole('button', { name: 'Account' });
        expect(button.getAttribute('data-surface')).toBe('row');
        expect(button.getAttribute('data-interactive')).toBe('true');
        expect(button.getAttribute('data-selected')).toBe('true');
        expect(button.getAttribute('data-selected-tone')).toBe('warning');

        fireEvent.click(button);
        expect(onClick).toHaveBeenCalledOnce();
    });

    it('owns selected and disabled semantics instead of accepting caller overrides', () => {
        const overrides = {
            'aria-disabled': 'false',
            'aria-pressed': 'false',
            'data-interactive': 'false',
            'data-selected': 'false',
            'data-selected-tone': 'accent',
            'data-surface': 'card',
        } as const;

        render(
            <SurfaceButton surface="row" selected selectedTone="warning" disabled {...overrides}>
                Selected account
            </SurfaceButton>,
        );

        const button = screen.getByRole('button', { name: 'Selected account' });
        expect(button.getAttribute('data-surface')).toBe('row');
        expect(button.getAttribute('data-interactive')).toBe('true');
        expect(button.getAttribute('data-selected')).toBe('true');
        expect(button.getAttribute('data-selected-tone')).toBe('warning');
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.getAttribute('aria-disabled')).toBe('true');
        expect((button as HTMLButtonElement).disabled).toBe(true);
    });

    it('keeps ListRow presentation-only while preserving presentation props', () => {
        const interactionProps = {
            role: 'button',
            tabIndex: 0,
            tabindex: 0,
            autoFocus: true,
            autofocus: true,
        } as unknown as Parameters<typeof ListRow>[0];

        render(
            <ListRow
                {...interactionProps}
                id="compound-row"
                class="custom-row"
                style={{ background: 'rgb(1, 2, 3)' }}
                data-testid="compound-row"
                aria-label="Compound account row"
            >
                <button type="button">Copy presentation child</button>
            </ListRow>,
        );

        const row = screen.getByTestId('compound-row');
        const copy = screen.getByRole('button', { name: 'Copy presentation child' });
        expect(row.getAttribute('data-interactive')).toBe('false');
        expect(row.getAttribute('role')).toBeNull();
        expect(row.getAttribute('tabindex')).toBeNull();
        expect(row.getAttribute('autofocus')).toBeNull();
        expect(row.id).toBe('compound-row');
        expect(row.classList.contains('custom-row')).toBe(true);
        expect(row.style.background).toBe('rgb(1, 2, 3)');
        expect(row.getAttribute('aria-label')).toBe('Compound account row');
        expect(row.contains(copy)).toBe(true);
    });

    it('strips all container events so secondary actions stay isolated', () => {
        const onCopy = vi.fn();
        const eventHandlers = {
            onClick: vi.fn(),
            onClickCapture: vi.fn(),
            onclick: vi.fn(),
            onKeyDown: vi.fn(),
            onKeyDownCapture: vi.fn(),
            onKeyPress: vi.fn(),
            onKeyPressCapture: vi.fn(),
            onKeyUp: vi.fn(),
            onKeyUpCapture: vi.fn(),
            onMouseDown: vi.fn(),
            onMouseDownCapture: vi.fn(),
            onPointerDown: vi.fn(),
            onPointerDownCapture: vi.fn(),
        };
        const interactionProps = eventHandlers as unknown as Parameters<typeof ListRow>[0];

        render(
            <ListRow {...interactionProps}>
                <button type="button" onClick={onCopy}>
                    Copy event target
                </button>
            </ListRow>,
        );

        const copy = screen.getByRole('button', { name: 'Copy event target' });

        fireEvent.pointerDown(copy);
        fireEvent.mouseDown(copy);
        fireEvent.keyDown(copy, { key: 'Enter' });
        fireEvent.keyPress(copy, { key: 'Enter', charCode: 13 });
        fireEvent.keyUp(copy, { key: 'Enter' });
        fireEvent.click(copy);

        expect(onCopy).toHaveBeenCalledOnce();
        for (const handler of Object.values(eventHandlers)) {
            expect(handler).not.toHaveBeenCalled();
        }
    });

    it('excludes interaction props from the ListRow public type', () => {
        type ListRowProps = Parameters<typeof ListRow>[0];
        type ForbiddenListRowProps = Extract<
            keyof ListRowProps,
            `on${string}` | 'role' | 'tabIndex' | 'tabindex' | 'autoFocus' | 'autofocus'
        >;

        expectTypeOf<ForbiddenListRowProps>().toEqualTypeOf<never>();
    });

    it('keeps visual state on ListRow while sibling actions own activation', () => {
        const onPrimary = vi.fn();
        const onSecondary = vi.fn();
        const { container } = render(
            <ListRow selected style={{ background: 'rgb(1, 2, 3)' }}>
                <ListRowAction selected onClick={onPrimary}>
                    Primary action
                </ListRowAction>
                <button type="button" onClick={onSecondary}>
                    Secondary action
                </button>
            </ListRow>,
        );

        const row = container.querySelector<HTMLElement>('[data-list-row="true"]')!;
        const primary = screen.getByRole('button', { name: 'Primary action' });
        const secondary = screen.getByRole('button', { name: 'Secondary action' });

        expect(row.getAttribute('data-interactive')).toBe('false');
        expect(row.getAttribute('data-surface')).toBe('row');
        expect(row.getAttribute('data-selected')).toBe('true');
        expect(row.style.background).toBe('rgb(1, 2, 3)');
        expect(primary.getAttribute('data-surface')).toBeNull();
        expect(primary.getAttribute('data-selected')).toBeNull();
        expect(primary.getAttribute('data-interactive')).toBe('true');
        expect(primary.getAttribute('aria-pressed')).toBe('true');
        expect(primary.contains(secondary)).toBe(false);

        fireEvent.click(secondary);
        expect(onPrimary).not.toHaveBeenCalled();
        expect(onSecondary).toHaveBeenCalledOnce();

        fireEvent.click(primary);
        expect(onPrimary).toHaveBeenCalledOnce();
        expect(onSecondary).toHaveBeenCalledOnce();
    });

    it('exposes the native button to DOM behavior owners', () => {
        const buttonRef = createRef<HTMLButtonElement>();
        render(
            <RadioRow selected buttonRef={buttonRef}>
                Selected currency
            </RadioRow>,
        );

        expect(buttonRef.current).toBe(screen.getByRole('radio', { name: 'Selected currency' }));
    });

    it('renders list rows through the shared row contract', () => {
        render(
            <>
                <ListRowButton selected>List account</ListRowButton>
                <ListRow>Unavailable account</ListRow>
            </>,
        );

        const button = screen.getByRole('button', { name: 'List account' });
        expect(button.classList.contains('list-row')).toBe(true);
        expect(button.getAttribute('data-list-row')).toBe('true');
        expect(button.getAttribute('data-selected')).toBe('true');
        expect(screen.getByText('Unavailable account').getAttribute('data-interactive')).toBe('false');
    });

    it('owns radio semantics and its selected indicator', () => {
        const { container } = render(
            <>
                <RadioRow selected>Dark</RadioRow>
                <RadioRow selected role="button">
                    Custom network
                </RadioRow>
            </>,
        );

        const option = screen.getByRole('radio', { name: 'Dark' });
        expect(option.getAttribute('aria-checked')).toBe('true');
        expect(screen.getByRole('button', { name: 'Custom network' }).getAttribute('aria-pressed')).toBe('true');
        expect(container.querySelector('.radio-dot-inner')).not.toBeNull();
    });

    it('owns a named radiogroup with one checked and one tabbable option', () => {
        render(<RadioGroupHarness />);

        const group = screen.getByRole('radiogroup', { name: 'Display mode' });
        const options = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));

        expect(options.filter((option) => option.getAttribute('aria-checked') === 'true')).toHaveLength(1);
        expect(options.filter((option) => option.tabIndex === 0)).toHaveLength(1);
        expect(screen.getByRole('radio', { name: 'Alpha' }).tabIndex).toBe(0);
    });

    it.each([
        ['ArrowRight', 'Omega'],
        ['ArrowDown', 'Omega'],
        ['ArrowLeft', 'Omega'],
        ['ArrowUp', 'Omega'],
    ])('moves %s with wrapping and disabled-option skipping, then selects once', (key, expectedName) => {
        const onSelect = vi.fn();
        render(<RadioGroupHarness onSelect={onSelect} />);
        const alpha = screen.getByRole('radio', { name: 'Alpha' });

        alpha.focus();
        fireEvent.keyDown(alpha, { key });

        const selected = screen.getByRole('radio', { name: expectedName });
        expect(document.activeElement).toBe(selected);
        expect(selected.getAttribute('aria-checked')).toBe('true');
        expect(selected.tabIndex).toBe(0);
        expect(screen.getByRole('radio', { name: 'Disabled' }).tabIndex).toBe(-1);
        expect(onSelect).toHaveBeenCalledExactlyOnceWith('omega');
    });

    it('moves to End and Home with selection following focus', () => {
        const onSelect = vi.fn();
        render(<RadioGroupHarness onSelect={onSelect} />);
        const alpha = screen.getByRole('radio', { name: 'Alpha' });

        fireEvent.keyDown(alpha, { key: 'End' });
        const omega = screen.getByRole('radio', { name: 'Omega' });
        expect(document.activeElement).toBe(omega);
        expect(onSelect).toHaveBeenLastCalledWith('omega');

        fireEvent.keyDown(omega, { key: 'Home' });
        expect(document.activeElement).toBe(alpha);
        expect(onSelect).toHaveBeenLastCalledWith('alpha');
        expect(onSelect).toHaveBeenCalledTimes(2);
    });

    it('selects the focused option with Space exactly once', () => {
        const onSelect = vi.fn();
        render(<RadioGroupHarness onSelect={onSelect} />);
        const omega = screen.getByRole('radio', { name: 'Omega' });

        omega.focus();
        fireEvent.keyDown(omega, { key: ' ' });

        expect(omega.getAttribute('aria-checked')).toBe('true');
        expect(omega.tabIndex).toBe(0);
        expect(onSelect).toHaveBeenCalledExactlyOnceWith('omega');
    });

    it('separates selected pointer and Space reselect effects from selection callbacks', () => {
        const onSelect = vi.fn();
        const onReselect = vi.fn();
        render(<RadioGroupHarness onSelect={onSelect} onReselect={onReselect} />);
        const alpha = screen.getByRole('radio', { name: 'Alpha' });

        fireEvent.click(alpha);
        fireEvent.keyDown(alpha, { key: ' ' });

        expect(onSelect).not.toHaveBeenCalled();
        expect(onReselect).toHaveBeenCalledTimes(2);
        expect(onReselect).toHaveBeenNthCalledWith(1, 'alpha');
        expect(onReselect).toHaveBeenNthCalledWith(2, 'alpha');

        fireEvent.keyDown(alpha, { key: 'ArrowRight' });

        expect(onSelect).toHaveBeenCalledExactlyOnceWith('omega');
        expect(onReselect).toHaveBeenCalledTimes(2);
    });

    it('keeps pending async selection optimistic across rerenders and deduplicates Space', async () => {
        const pending = createDeferred<void>();
        const onSelect = vi.fn(() => pending.promise);
        const onReselect = vi.fn();
        const { rerender } = render(<AsyncRadioGroupHarness onSelect={onSelect} onReselect={onReselect} />);
        const alpha = screen.getByRole('radio', { name: 'Async alpha' });

        fireEvent.keyDown(alpha, { key: 'ArrowRight' });

        const omega = screen.getByRole('radio', { name: 'Async omega' });
        expect(omega.getAttribute('aria-checked')).toBe('true');
        expect(alpha.getAttribute('aria-checked')).toBe('false');
        expect(omega.tabIndex).toBe(0);
        expect(document.activeElement).toBe(omega);

        fireEvent.keyDown(omega, { key: ' ' });
        rerender(<AsyncRadioGroupHarness onSelect={onSelect} onReselect={onReselect} revision={1} />);

        expect(onSelect).toHaveBeenCalledExactlyOnceWith('omega');
        expect(onReselect).not.toHaveBeenCalled();
        expect(omega.getAttribute('aria-checked')).toBe('true');
        expect(alpha.getAttribute('aria-checked')).toBe('false');
        expect(omega.tabIndex).toBe(0);

        pending.resolve();
        await waitFor(() => expect(omega.getAttribute('aria-checked')).toBe('true'));
        expect(document.activeElement).toBe(omega);
    });

    it.each(['ArrowLeft', 'ArrowRight', 'Home', 'End'])(
        'rejects %s navigation before focus moves while an async selection is pending',
        async (key) => {
            const pending = createDeferred<void>();
            const onSelect = vi.fn(() => pending.promise);
            render(<AsyncRadioGroupHarness onSelect={onSelect} />);
            const alpha = screen.getByRole('radio', { name: 'Async alpha' });
            const omega = screen.getByRole('radio', { name: 'Async omega' });

            fireEvent.keyDown(alpha, { key: 'ArrowRight' });
            fireEvent.keyDown(omega, { key });

            expect(document.activeElement).toBe(omega);
            expect(omega.getAttribute('aria-checked')).toBe('true');
            expect(alpha.getAttribute('aria-checked')).toBe('false');
            expect(omega.tabIndex).toBe(0);
            expect(alpha.tabIndex).toBe(-1);
            expect(onSelect).toHaveBeenCalledExactlyOnceWith('omega');

            pending.resolve();
            await waitFor(() => expect(omega.getAttribute('aria-checked')).toBe('true'));
        },
    );

    it('rolls rejected async selection and focus back to the controlled option', async () => {
        const pending = createDeferred<void>();
        const onSelect = vi.fn(() => pending.promise);
        render(<AsyncRadioGroupHarness onSelect={onSelect} />);
        const alpha = screen.getByRole('radio', { name: 'Async alpha' });
        const omega = screen.getByRole('radio', { name: 'Async omega' });

        fireEvent.keyDown(alpha, { key: 'ArrowRight' });
        expect(omega.getAttribute('aria-checked')).toBe('true');

        pending.reject(new Error('persist failed'));

        await waitFor(() => expect(alpha.getAttribute('aria-checked')).toBe('true'));
        expect(omega.getAttribute('aria-checked')).toBe('false');
        expect(alpha.tabIndex).toBe(0);
        expect(document.activeElement).toBe(alpha);
        expect(onSelect).toHaveBeenCalledExactlyOnceWith('omega');
        expect(debugMock).toHaveBeenCalledExactlyOnceWith('[RadioGroup]', 'radio activation failed', 'persist failed');
    });

    it('renders picker triggers with one shared dialog contract', () => {
        render(
            <>
                <PickerTrigger>Validator</PickerTrigger>
                <PickerDisplay surface="control">Selected validator</PickerDisplay>
            </>,
        );

        const trigger = screen.getByRole('button', { name: 'Validator' });
        expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
        expect(trigger.classList.contains('picker-surface')).toBe(true);
        expect(trigger.classList.contains('picker-trigger')).toBe(true);
        expect(trigger.getAttribute('data-surface')).toBe('card');

        const display = screen.getByText('Selected validator');
        expect(display.tagName).toBe('DIV');
        expect(display.classList.contains('picker-surface')).toBe(true);
        expect(display.getAttribute('data-surface')).toBe('control');
        expect(display.getAttribute('data-interactive')).toBe('false');
    });
});
