/**
 * Unit tests for proxy-addx (src/ui/popup/screens/__tests__/proxy-add.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { ProxyAdd } from '../ProxyAdd';
import { initLanguage } from '../../../../i18n';

const { pushMock, popMock } = vi.hoisted(() => ({
    pushMock: vi.fn(),
    popMock: vi.fn(),
}));

vi.mock('../../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    pop: (...args: unknown[]) => popMock(...args),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack }: { title: string; onBack?: () => void }) => (
        <div data-testid="header">
            {onBack && (
                <button data-testid="back" onClick={onBack}>
                    Back
                </button>
            )}
            <span>{title}</span>
        </div>
    ),
}));

beforeEach(() => {
    pushMock.mockReset();
    popMock.mockReset();
});

afterEach(cleanup);

describe('ProxyAdd', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    it('renders the header with title "Add Proxy"', () => {
        render(<ProxyAdd />);
        expect(screen.getByTestId('header')).toBeDefined();
        expect(screen.getByText('Add Proxy')).toBeDefined();
    });

    it('renders exactly 4 option buttons in the correct order', () => {
        render(<ProxyAdd />);
        const optionButtons = screen.getAllByRole('button').filter((b) => b.classList.contains('list-row'));
        expect(optionButtons).toHaveLength(4);
        expect(optionButtons[0].textContent).toContain('Create Proxy');
        expect(optionButtons[1].textContent).toContain('Create Pure Proxy');
        expect(optionButtons[2].textContent).toContain('Import Proxy');
        expect(optionButtons[3].textContent).toContain('Discover Proxy Delegates');
    });

    it('clicking "Create Proxy" pushes to proxy-create', () => {
        render(<ProxyAdd />);
        fireEvent.click(screen.getByText('Create Proxy'));
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });

    it('clicking "Create Pure Proxy" pushes to pure-proxy-create', () => {
        render(<ProxyAdd />);
        fireEvent.click(screen.getByText('Create Pure Proxy'));
        expect(pushMock).toHaveBeenCalledWith('pure-proxy-create');
    });

    it('clicking "Import Proxy" pushes to proxy-import', () => {
        render(<ProxyAdd />);
        fireEvent.click(screen.getByText('Import Proxy'));
        expect(pushMock).toHaveBeenCalledWith('proxy-import');
    });

    it('clicking "Discover Proxy Delegates" pushes to proxy-discover', () => {
        render(<ProxyAdd />);
        fireEvent.click(screen.getByText('Discover Proxy Delegates'));
        expect(pushMock).toHaveBeenCalledWith('proxy-discover');
    });

    it('clicking back calls pop()', () => {
        render(<ProxyAdd />);
        fireEvent.click(screen.getByTestId('back'));
        expect(popMock).toHaveBeenCalled();
    });
});
