// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FavoriteStarButton } from '../FavoriteStarButton';

const TRANSLATIONS: Record<string, string> = {
    'watchlist.add': 'Add to Watchlist',
    'watchlist.remove': 'Remove from Watchlist',
};

vi.mock('../../../i18n/useTranslation', () => ({
    useTranslation: () => ({
        t: (key: string) => TRANSLATIONS[key] ?? key,
        language: 'en',
    }),
}));

afterEach(cleanup);

describe('FavoriteStarButton', () => {
    it('renders unfavorited state with correct aria attributes', () => {
        const onToggle = vi.fn();
        const { container } = render(<FavoriteStarButton netuid={5} isFavorite={false} onToggle={onToggle} />);
        const btn = container.querySelector('button')!;

        expect(btn.getAttribute('aria-label')).toBe('Add to Watchlist');
        expect(btn.getAttribute('aria-pressed')).toBe('false');
        expect(btn.classList.contains('favorite-star-btn')).toBe(true);
        expect(btn.classList.contains('favorite-star-btn--active')).toBe(false);
    });

    it('renders favorited state with correct aria attributes', () => {
        const onToggle = vi.fn();
        const { container } = render(<FavoriteStarButton netuid={5} isFavorite={true} onToggle={onToggle} />);
        const btn = container.querySelector('button')!;

        expect(btn.getAttribute('aria-label')).toBe('Remove from Watchlist');
        expect(btn.getAttribute('aria-pressed')).toBe('true');
        expect(btn.classList.contains('favorite-star-btn--active')).toBe(true);
    });

    it('calls onToggle with netuid on click', () => {
        const onToggle = vi.fn();
        const { container } = render(<FavoriteStarButton netuid={42} isFavorite={false} onToggle={onToggle} />);

        fireEvent.click(container.querySelector('button')!);

        expect(onToggle).toHaveBeenCalledOnce();
        expect(onToggle).toHaveBeenCalledWith(42);
    });

    it('stops event propagation on click', () => {
        const onToggle = vi.fn();
        const parentClick = vi.fn();
        const { container } = render(
            <div onClick={parentClick}>
                <FavoriteStarButton netuid={1} isFavorite={false} onToggle={onToggle} />
            </div>,
        );

        fireEvent.click(container.querySelector('button')!);

        expect(onToggle).toHaveBeenCalledOnce();
        expect(parentClick).not.toHaveBeenCalled();
    });

    it('applies custom class prop', () => {
        const { container } = render(
            <FavoriteStarButton netuid={1} isFavorite={false} onToggle={vi.fn()} class="my-custom" />,
        );
        const btn = container.querySelector('button')!;

        expect(btn.classList.contains('my-custom')).toBe(true);
        expect(btn.classList.contains('favorite-star-btn')).toBe(true);
    });
});
