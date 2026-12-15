// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { ReviewPrompt, ReviewPromptHost } from '../ReviewPrompt';

const { REVIEW_URL } = vi.hoisted(() => ({ REVIEW_URL: 'https://store.example.invalid/reviews' }));
vi.mock('../../../shared/links', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../shared/links')>()),
    STORE_REVIEW_URL: REVIEW_URL,
}));
import { REVIEW_PROMPT_STORAGE_KEY } from '../../../shared/constants';
import { reviewPromptVisible } from '../../lib/review-prompt';

beforeEach(() => {
    localStorage.clear();
    reviewPromptVisible.value = false;
});
afterEach(cleanup);

describe('ReviewPrompt', () => {
    it('highlights the hovered star and preceding stars, then clears on leave', () => {
        const { container } = render(<ReviewPrompt reviewUrl={REVIEW_URL} onClose={vi.fn()} onNeverAgain={vi.fn()} />);
        const stars = screen.getAllByRole('link');
        const highlighted = () => Array.from(container.querySelectorAll('[data-highlighted="true"]'));
        expect(highlighted()).toHaveLength(0);
        for (let index = 0; index < stars.length; index++) {
            fireEvent.mouseEnter(stars[index]);
            expect(highlighted()).toEqual(stars.slice(0, index + 1));
        }
        fireEvent.mouseLeave(stars[0].parentElement!);
        expect(highlighted()).toHaveLength(0);
    });

    it('offers the same reviews link for all five stars and supports keyboard focus', () => {
        const onClose = vi.fn();
        const { container } = render(<ReviewPrompt reviewUrl={REVIEW_URL} onClose={onClose} onNeverAgain={vi.fn()} />);
        const stars = screen.getAllByRole('link');
        expect(stars).toHaveLength(5);
        for (const star of stars) {
            expect(star.getAttribute('href')).toBe(REVIEW_URL);
            expect(star.getAttribute('target')).toBe('_blank');
            expect(star.getAttribute('rel')).toBe('noopener noreferrer');
        }
        act(() => stars[2].focus());
        expect(container.querySelectorAll('[data-highlighted="true"]')).toHaveLength(3);
        act(() => stars[2].blur());
        expect(container.querySelectorAll('[data-highlighted="true"]')).toHaveLength(0);
        fireEvent.click(stars[2]);
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('lets the user close the invitation and change the permanent opt-out', () => {
        const onClose = vi.fn();
        const onNeverAgain = vi.fn();
        render(<ReviewPrompt reviewUrl={REVIEW_URL} onClose={onClose} onNeverAgain={onNeverAgain} />);
        const checkbox = screen.getByRole('checkbox', { name: 'Don’t show again' });
        fireEvent.click(checkbox);
        expect(onNeverAgain).toHaveBeenLastCalledWith(true);
        fireEvent.click(checkbox);
        expect(onNeverAgain).toHaveBeenLastCalledWith(false);
        fireEvent.click(screen.getByRole('button', { name: 'Close review invitation' }));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('persists opt-out and allows dismissal without changing screens', () => {
        reviewPromptVisible.value = true;
        render(<ReviewPromptHost enabled />);
        fireEvent.click(screen.getByRole('checkbox', { name: 'Don’t show again' }));
        expect(JSON.parse(localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY)!)).toMatchObject({ disabled: true });
        fireEvent.click(screen.getByRole('button', { name: 'Close review invitation' }));
        expect(screen.queryByRole('region')).toBeNull();
        expect(reviewPromptVisible.value).toBe(false);
    });

    it('clears a pending invitation when the wallet locks', () => {
        reviewPromptVisible.value = true;
        const view = render(<ReviewPromptHost enabled />);
        expect(screen.getByRole('region', { name: 'Rate Taoswap Wallet' })).toBeTruthy();
        view.rerender(<ReviewPromptHost enabled={false} />);
        expect(screen.queryByRole('region')).toBeNull();
        expect(reviewPromptVisible.value).toBe(false);
    });

    it('honors opt-out made in another extension window', () => {
        reviewPromptVisible.value = true;
        render(<ReviewPromptHost enabled />);
        localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify({ disabled: true }));
        act(() => {
            window.dispatchEvent(new StorageEvent('storage', { key: REVIEW_PROMPT_STORAGE_KEY }));
        });
        expect(screen.queryByRole('region')).toBeNull();
    });
});
