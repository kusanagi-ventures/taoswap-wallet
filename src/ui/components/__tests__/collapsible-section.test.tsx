// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { CollapsibleSection } from '../CollapsibleSection';

describe('CollapsibleSection', () => {
    it('keeps the trailing action keyboard-accessible and separate from the toggle', () => {
        const onTrailingClick = vi.fn();
        render(
            <CollapsibleSection
                title="Proxy relationships"
                count={2}
                trailing={<span>Real account</span>}
                onTrailingClick={onTrailingClick}
            >
                <div>Relationship content</div>
            </CollapsibleSection>,
        );

        const toggle = screen.getByRole('button', { name: 'Proxy relationships, 2 items' });
        const trailing = screen.getByRole('button', { name: 'Open Proxy relationships' });

        fireEvent.click(trailing);
        expect(onTrailingClick).toHaveBeenCalledOnce();
        expect(toggle.getAttribute('aria-expanded')).toBe('true');

        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });
});
