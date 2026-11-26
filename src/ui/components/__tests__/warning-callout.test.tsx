/**
 * Unit tests for WarningCallout.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { WarningCallout } from '../WarningCallout';

vi.mock('../AlertSheet', () => ({
    AlertSheet: ({
        open,
        title,
        children,
        actions,
    }: {
        open: boolean;
        title: string;
        children: any;
        actions: { label: string; onClick: () => void }[];
    }) =>
        open ? (
            <div data-testid="alert-sheet">
                <span>{title}</span>
                {children}
                {actions.map((a) => (
                    <button key={a.label} onClick={a.onClick}>
                        {a.label}
                    </button>
                ))}
            </div>
        ) : null,
}));

vi.mock('../icons', () => ({
    WarningTriangleIcon: () => <span data-testid="warning-icon" />,
    ChevronRightIcon: () => <span data-testid="chevron-icon" />,
}));

afterEach(cleanup);

describe('WarningCallout', () => {
    it('returns null when messages and children are empty', () => {
        const { container } = render(<WarningCallout messages={[]} />);
        expect(container.innerHTML).toBe('');
    });

    it('renders one inline warning per message', () => {
        render(<WarningCallout messages={['First warning', 'Second warning']} />);
        expect(screen.getByText('First warning')).toBeDefined();
        expect(screen.getByText('Second warning')).toBeDefined();
        expect(document.querySelectorAll('.inline-warning')).toHaveLength(2);
    });

    it('renders children in inline wrapper', () => {
        render(
            <WarningCallout>
                <span>Custom content</span>
            </WarningCallout>,
        );
        expect(screen.getByText('Custom content')).toBeDefined();
        expect(document.querySelector('.inline-warning')).toBeDefined();
    });

    it('renders compact badge with warning count', () => {
        render(<WarningCallout mode="compact" messages={['A', 'B']} />);
        expect(screen.getByText('2 warnings')).toBeDefined();
    });

    it('opens AlertSheet with messages on compact badge click', () => {
        render(<WarningCallout mode="compact" alertTitle="Test Warnings" messages={['Detail one']} />);
        fireEvent.click(screen.getByText('1 warning'));
        expect(screen.getByTestId('alert-sheet')).toBeDefined();
        expect(screen.getByText('Test Warnings')).toBeDefined();
        expect(screen.getByText('Detail one')).toBeDefined();
    });
});
