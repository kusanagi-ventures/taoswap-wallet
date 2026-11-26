// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { SiteCard } from '../ui';

beforeAll(initLanguage);
afterEach(cleanup);

describe('SiteCard', () => {
    it('isolates native primary and revoke controls', () => {
        const onPrimary = vi.fn();
        const onRevoke = vi.fn();
        const { container } = render(
            <SiteCard displayName="example.com" accountCount={2} onClick={onPrimary} onRevoke={onRevoke} />,
        );

        const boundary = container.querySelector<HTMLElement>('.token-row')!;
        const primary = screen.getByRole('button', { name: /example\.com.*2 accounts/i });
        const revoke = screen.getByRole('button', { name: /revoke.*example\.com/i });
        const label = screen.getByText('example.com');

        expect(boundary.classList.contains('token-row')).toBe(true);
        expect(boundary.getAttribute('data-interactive')).toBe('false');
        expect(boundary.getAttribute('role')).toBeNull();
        expect(boundary.getAttribute('tabindex')).toBeNull();
        expect(primary.tagName).toBe('BUTTON');
        expect(revoke.tagName).toBe('BUTTON');
        expect(boundary.contains(primary)).toBe(true);
        expect(boundary.contains(revoke)).toBe(true);
        expect(primary.contains(revoke)).toBe(false);
        expect(label.classList.contains('truncate')).toBe(true);

        fireEvent.click(revoke, { detail: 1 });
        expect(onPrimary).not.toHaveBeenCalled();
        expect(onRevoke).toHaveBeenCalledOnce();

        fireEvent.click(primary, { detail: 1 });
        expect(onPrimary).toHaveBeenCalledOnce();
        expect(onRevoke).toHaveBeenCalledOnce();
    });
});
