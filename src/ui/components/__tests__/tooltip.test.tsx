/**
 * Unit tests for Tooltip — hover/focus visibility policy.
 * Default tips: hover + focus show; mouse-leave dismisses unless keyboard :focus-visible.
 * Actionable tips (segmented options): pointer down always dismisses; focus shows only for keyboard.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { Tooltip } from '../ui';

const DELAY_MS = 500;

async function flushShowTimer(): Promise<void> {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
}

function stubFocusVisible(el: HTMLElement, value: boolean): void {
    const realMatches = el.matches.bind(el);
    el.matches = (selector: string) => (selector === ':focus-visible' ? value : realMatches(selector));
}

function renderTooltip(actionable = false) {
    const utils = render(
        <Tooltip text="Helpful hint" actionable={actionable}>
            <button type="button">trigger</button>
        </Tooltip>,
    );
    const trigger = screen.getByText('trigger') as HTMLButtonElement;
    const wrapper = trigger.parentElement as HTMLElement;
    return { ...utils, trigger, wrapper };
}

describe('Tooltip visibility policy', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        cleanup();
    });

    it('shows on hover and hides on mouse-leave when nothing is focused', async () => {
        const { wrapper } = renderTooltip();

        fireEvent.mouseEnter(wrapper);
        await flushShowTimer();
        expect(screen.queryByRole('tooltip')).not.toBeNull();

        fireEvent.mouseLeave(wrapper);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('keeps the tooltip on mouse-leave while the trigger holds keyboard focus', async () => {
        const { wrapper, trigger } = renderTooltip();

        stubFocusVisible(trigger, true);
        trigger.focus();
        await flushShowTimer();
        expect(screen.queryByRole('tooltip')).not.toBeNull();

        fireEvent.mouseLeave(wrapper);
        expect(screen.queryByRole('tooltip')).not.toBeNull();
    });

    it('hides on mouse-leave after a mouse click focuses the trigger (not :focus-visible)', async () => {
        const { wrapper, trigger } = renderTooltip();

        stubFocusVisible(trigger, false);
        trigger.focus();

        fireEvent.mouseEnter(wrapper);
        await flushShowTimer();
        expect(screen.queryByRole('tooltip')).not.toBeNull();

        fireEvent.mouseLeave(wrapper);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('default tip still opens on non-keyboard focus (help-icon legacy)', async () => {
        const { trigger } = renderTooltip(false);

        stubFocusVisible(trigger, false);
        trigger.focus();
        await flushShowTimer();
        expect(screen.queryByRole('tooltip')).not.toBeNull();
    });

    describe('actionable tip', () => {
        it('hides immediately on pointer down so actionable triggers never stick', async () => {
            const { wrapper } = renderTooltip(true);

            fireEvent.mouseEnter(wrapper);
            await flushShowTimer();
            expect(screen.queryByRole('tooltip')).not.toBeNull();

            fireEvent.pointerDown(wrapper);
            expect(screen.queryByRole('tooltip')).toBeNull();
        });

        it('does not re-open on pointer focus (no :focus-visible) after dismiss', async () => {
            const { wrapper, trigger } = renderTooltip(true);

            fireEvent.mouseEnter(wrapper);
            await flushShowTimer();
            fireEvent.pointerDown(wrapper);
            expect(screen.queryByRole('tooltip')).toBeNull();

            stubFocusVisible(trigger, false);
            trigger.focus();
            await flushShowTimer();
            expect(screen.queryByRole('tooltip')).toBeNull();
        });

        it('opens on keyboard focus (:focus-visible)', async () => {
            const { trigger } = renderTooltip(true);

            stubFocusVisible(trigger, true);
            trigger.focus();
            await flushShowTimer();
            expect(screen.queryByRole('tooltip')).not.toBeNull();
        });
    });
});
