// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { PendingCard } from '../PendingCard';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

const BASE_PROPS = {
    type: 'announcement' as const,
    callLabel: 'Transfer Tao',
    summaryAddresses: [
        { label: 'Caller', address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty', displayName: 'Testnet' },
        { label: 'Pure proxy', address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', displayName: 'Roman' },
    ],
    addresses: [
        { label: 'Caller', address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty', displayName: 'Testnet' },
        { label: 'Pure proxy', address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', displayName: 'Roman' },
    ],
    callHash: '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
};

describe('PendingCard', () => {
    it('renders type badge and call label', () => {
        const { container } = render(<PendingCard {...BASE_PROPS} />);
        expect(screen.getByText('ANNOUNCEMENT')).toBeDefined();
        const callLabel = screen.getByText('Transfer Tao');
        expect(callLabel.classList.contains('pending-card__call-label')).toBe(true);
        expect(callLabel.classList.contains('badge')).toBe(false);
        expect(container.querySelectorAll('.pending-card__header .badge')).toHaveLength(1);
    });

    it('renders summary addresses with role labels in compact view', () => {
        render(<PendingCard {...BASE_PROPS} />);
        expect(screen.getByText('Caller:')).toBeDefined();
        expect(screen.getByText('Testnet')).toBeDefined();
        expect(screen.getByText('Pure proxy:')).toBeDefined();
        expect(screen.getByText('Roman')).toBeDefined();
    });

    it('renders call-data warning and status when call data is explicitly unavailable', () => {
        render(<PendingCard {...BASE_PROPS} callDataHex={null} status={{ label: 'Ready', variant: 'success' }} />);
        const warning = screen.getByText('Call data unavailable');
        expect(warning.classList.contains('badge--warning')).toBe(true);
        expect(screen.getByText('Ready')).toBeDefined();
    });

    it('starts collapsed — details are hidden', () => {
        render(<PendingCard {...BASE_PROPS} />);
        expect(screen.queryByText('Call Hash')).toBeNull();
    });

    it('expands on More click, showing details', () => {
        render(<PendingCard {...BASE_PROPS} />);
        const toggle = screen.getByRole('button', { name: /More/ });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('Call Hash')).toBeDefined();
    });

    it('collapses on Less click', () => {
        render(<PendingCard {...BASE_PROPS} />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('Call Hash')).toBeDefined();
        fireEvent.click(screen.getByText(/Less/));
        expect(screen.queryByText('Call Hash')).toBeNull();
    });

    it('renders children (action buttons) in footer', () => {
        render(
            <PendingCard {...BASE_PROPS}>
                <button>Execute</button>
            </PendingCard>,
        );
        expect(screen.getByText('Execute')).toBeDefined();
    });

    it('shows proxyBadge in details', () => {
        render(<PendingCard {...BASE_PROPS} proxyBadge="Any" />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('Proxy Type')).toBeDefined();
        expect(screen.getByText('Any')).toBeDefined();
    });

    it('shows summaryRows in details', () => {
        render(<PendingCard {...BASE_PROPS} summaryRows={[{ label: 'Amount', value: '1.5 TAO' }]} />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('Amount')).toBeDefined();
        expect(screen.getByText('1.5 TAO')).toBeDefined();
    });

    it('shows depositTao in details', () => {
        render(<PendingCard {...BASE_PROPS} depositTao="0.1 TAO" />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('Deposit')).toBeDefined();
        expect(screen.getByText('0.1 TAO')).toBeDefined();
    });

    it('calls onInspectCallData when callDataHex is present', () => {
        const onInspect = vi.fn();
        render(<PendingCard {...BASE_PROPS} callDataHex="0x040300abcdef" onInspectCallData={onInspect} />);
        fireEvent.click(screen.getByText(/More/));
        fireEvent.click(screen.getByLabelText('Inspect call data'));
        expect(onInspect).toHaveBeenCalledOnce();
    });

    it('shows an announce operation’s announced call data, copyable, only when it is kept', () => {
        const { rerender } = render(<PendingCard {...BASE_PROPS} announcedCallDataHex="0x0a0b0c0d0e0f1011" />);
        fireEvent.click(screen.getByRole('button', { name: /More/ }));
        expect(screen.getByText('Announced Call Data')).toBeDefined();
        expect(screen.getByRole('button', { name: /copy announced call data/i })).toBeDefined();
        rerender(<PendingCard {...BASE_PROPS} announcedCallDataHex={null} />);
        expect(screen.queryByText('Announced Call Data')).toBeNull();
    });

    it('shows Add Call Data when callDataHex is null', () => {
        const onAdd = vi.fn();
        render(<PendingCard {...BASE_PROPS} callDataHex={null} onAddCallData={onAdd} />);
        fireEvent.click(screen.getByText(/More/));
        const addLink = screen.getByText('Add Call Data');
        expect(addLink).toBeDefined();
        fireEvent.click(addLink);
        expect(onAdd).toHaveBeenCalledOnce();
    });

    it('shows countdown for announcements', () => {
        render(<PendingCard {...BASE_PROPS} progress={{ countdown: '~50 blocks (~10 min 0 sec)' }} />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('~50 blocks (~10 min 0 sec)')).toBeDefined();
    });

    it('shows signers for operations', () => {
        render(
            <PendingCard
                {...BASE_PROPS}
                type="operation"
                progress={{
                    filled: 1,
                    total: 2,
                    signers: [
                        {
                            label: '',
                            address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                            displayName: 'Alice',
                        },
                    ],
                }}
            />,
        );
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('Signed by (1/2)')).toBeDefined();
        expect(screen.getByText('Alice')).toBeDefined();
    });

    it('renders OPERATION type badge for operations', () => {
        render(<PendingCard {...BASE_PROPS} type="operation" />);
        expect(screen.getByText('OPERATION')).toBeDefined();
    });

    it('shows Signed X/Y status for operations', () => {
        render(<PendingCard {...BASE_PROPS} type="operation" status={{ label: 'Signed 1/2', variant: 'default' }} />);
        expect(screen.getByText('Signed 1/2')).toBeDefined();
    });

    it('renders single address in summary for operations without proxy', () => {
        render(
            <PendingCard
                {...BASE_PROPS}
                type="operation"
                summaryAddresses={[
                    {
                        label: 'Initiated by',
                        address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                        displayName: 'Roman',
                    },
                ]}
            />,
        );
        expect(screen.getByText('Initiated by:')).toBeDefined();
        expect(screen.getByText('Roman')).toBeDefined();
    });

    it('shows MEV Shield badge when mevShield is true', () => {
        render(<PendingCard {...BASE_PROPS} mevShield={true} />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.getByText('MEV Shield')).toBeDefined();
        expect(screen.getByText('Enabled')).toBeDefined();
    });

    it('does not show MEV Shield badge when mevShield is not set', () => {
        render(<PendingCard {...BASE_PROPS} />);
        fireEvent.click(screen.getByText(/More/));
        expect(screen.queryByText('Enabled')).toBeNull();
    });

    it('hides summary addresses when card is expanded, shows them only in details section', () => {
        const { container } = render(<PendingCard {...BASE_PROPS} />);

        const summary = container.querySelector('.pending-card__summary');
        expect(summary).not.toBeNull();

        fireEvent.click(screen.getByText(/More/));

        expect(container.querySelector('.pending-card__summary')).toBeNull();

        const details = container.querySelector('.pending-card__details');
        expect(details).not.toBeNull();
        const callerInDetails = details!.textContent;
        expect(callerInDetails).toContain('Testnet');
        expect(callerInDetails).toContain('Roman');
    });
});
