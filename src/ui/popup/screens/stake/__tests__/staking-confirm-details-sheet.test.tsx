// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';

vi.mock('../../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, footer }: { open: boolean; children: unknown; footer: unknown }) =>
        open ? (
            <div data-testid="bottom-sheet">
                {children}
                {footer}
            </div>
        ) : null,
}));

import { StakingConfirmDetailsSheet } from '../StakingConfirmDetailsSheet';

afterEach(cleanup);

describe('StakingConfirmDetailsSheet', () => {
    it('renders all groups inside one shared data summary', () => {
        const { container } = render(
            <StakingConfirmDetailsSheet
                open
                onClose={vi.fn()}
                title="Operation details"
                operationLabel="Move stake"
                groups={[
                    { title: 'route', items: [{ label: 'Amount', value: '1 TAO', badge: 'amount' }] },
                    {
                        title: 'account',
                        items: [{ label: 'Hotkey', value: '5abc', copyValue: '5abcdef', mono: true }],
                    },
                ]}
            />,
        );

        expect(container.querySelectorAll('.data-summary')).toHaveLength(1);
        expect(container.querySelectorAll('.data-summary__row')).toHaveLength(2);
        expect(container.querySelector('.data-summary__value--address')).not.toBeNull();
        expect(screen.getByText('1 TAO')).toBeDefined();
        expect(container.querySelector('[aria-label="Copy Hotkey"]')).not.toBeNull();
    });
});
