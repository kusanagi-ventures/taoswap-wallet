// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/preact';
import { ValidatorPicker } from '../ValidatorPicker';
import { sendMessage } from '../../../../lib/api';
import type { StakePositionEntry } from '../../../../../shared/types';

vi.mock('../../../../lib/api', () => ({
    sendMessage: vi.fn().mockResolvedValue({ validators: [] }),
}));

const sendMessageMock = sendMessage as unknown as ReturnType<typeof vi.fn>;
const { walletStateMock } = vi.hoisted(() => ({
    walletStateMock: {
        value: {
            network: { genesisHash: '0xabc' as string },
            minStakeRao: '2000000',
        },
    },
}));
vi.mock('../../../../lib/store', () => ({
    walletState: walletStateMock,
}));
vi.mock('../../../../../shared/identity', () => ({
    isValidSS58Address: (addr: string) => /^5[1-9A-HJ-NP-Za-km-z]{47}$/.test(addr.trim()),
}));
vi.mock('../../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title?: string }) =>
        open ? (
            <div data-testid="bottom-sheet">
                {title && <span>{title}</span>}
                {children}
            </div>
        ) : null,
}));
vi.mock('../../../../components/ui', () => ({
    AddressValidationHint: () => <span data-testid="addr-hint" />,
    Badge: ({ children, variant }: { children: any; variant?: string }) => (
        <span data-testid="badge" data-variant={variant}>
            {children}
        </span>
    ),
    Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    CopyButton: () => <span data-testid="copy-btn" />,
    Identicon: ({ address, size }: { address: string; size: number }) => (
        <span data-testid="identicon" data-address={address} data-size={size} />
    ),
    Input: ({ placeholder, value, onInput, ...rest }: any) => (
        <input data-testid="search-input" placeholder={placeholder} value={value} onInput={onInput} {...rest} />
    ),
    OrbitSpinner: () => <span data-testid="spinner" />,
    Tooltip: ({ children }: any) => <span>{children}</span>,
}));
vi.mock('../../../../components/icons', () => ({
    ChevronDownIcon: () => <span data-testid="chevron" />,
    InfoCircleIcon: () => <span data-testid="info-icon" />,
}));
vi.mock('../../../../lib/format', () => ({
    truncateMiddle: (s: string, start: number, end: number) =>
        s.length > start + end ? `${s.slice(0, start)}...${s.slice(-end)}` : s,
    formatAmount: (n: number) => n.toFixed(9),
}));
vi.mock('../../../../../shared/constants', () => ({
    RECOMMENDED_VALIDATOR: '5FakeValidator',
    RECOMMENDED_VALIDATOR_LABEL: 'Kusanagi',
    FINNEY_GENESIS_HASH: '0xfinney',
    RAO_PER_TAO: 1_000_000_000,
    ROOT_SUBNET: { netuid: 0, name: 'Root subnet', tokenName: 'TAO', tokenSymbol: '\u03C4' },
    ALPHA_SYMBOL: '\u03B1',
}));

const POSITIONS: StakePositionEntry[] = [
    { netuid: 1, hotkey: '5aaaa', alphaAmount: 10, taoValue: 10, alphaAmountRao: '10000000000' },
    { netuid: 1, hotkey: '5bbbb', alphaAmount: 5, taoValue: 5, alphaAmountRao: '5000000000' },
];

const noop = () => {};

afterEach(cleanup);

describe('ValidatorPicker variant="pill"', () => {
    it('renders pill trigger when variant="pill"', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
            />,
        );
        expect(container.querySelector('.validator-pill')).toBeTruthy();
    });

    it('states no stake, nor that there is no validator, until the positions are read', () => {
        const picker = (source: 'rpc' | 'positions', positions?: StakePositionEntry[]) => (
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={positions}
                tokenSymbol="ALPHA"
                source={source}
                rpcValidators={['5aaaa', '5cccc']}
                variant="pill"
                open
            />
        );
        const { rerender, container } = render(picker('rpc'));
        expect(screen.getByText('5cccc')).toBeTruthy();
        expect(container.textContent).not.toContain('ALPHA');
        rerender(picker('rpc', POSITIONS));
        expect([screen.getByText('10.000000000 ALPHA'), screen.getByText('0.000000000 ALPHA')]).toHaveLength(2);
        rerender(picker('positions'));
        expect(screen.getByTestId('spinner')).toBeTruthy();
        expect(screen.queryByText('No validators found.')).toBeNull();
        rerender(picker('positions', []));
        expect(screen.getByText('No validators found.')).toBeTruthy();
    });

    it('pill shows Identicon and validator name when value set', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                names={{ '5aaaa': 'TestValidator' }}
                variant="pill"
            />,
        );
        expect(screen.getByTestId('identicon')).toBeTruthy();
        expect(screen.getByText('TestValidator')).toBeTruthy();
    });

    it('pill shows "Select validator" placeholder when value empty', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
            />,
        );
        expect(screen.getByText('Select validator')).toBeTruthy();
    });

    it('pill applies shake and nudge classes when nudge=true', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
                nudge
            />,
        );
        const pill = container.querySelector('.validator-pill') as HTMLElement;
        expect(pill.classList.contains('shake')).toBe(true);
        expect(pill.classList.contains('validator-pill--nudge')).toBe(true);
    });

    it('pill omits nudge classes when nudge=false', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
                nudge={false}
            />,
        );
        const pill = container.querySelector('.validator-pill') as HTMLElement;
        expect(pill.classList.contains('shake')).toBe(false);
        expect(pill.classList.contains('validator-pill--nudge')).toBe(false);
    });

    it('pill has no chevron and --locked class when locked=true', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
                locked
                names={{ '5aaaa': 'LockedVal' }}
            />,
        );
        const pill = container.querySelector('.validator-pill')!;
        expect(pill.classList.contains('validator-pill--locked')).toBe(true);
        expect(pill.querySelector('[data-testid="chevron"]')).toBeNull();
    });

    it('pill opens BottomSheet on click', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
            />,
        );
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
        const pill = screen.getByText(/5aaaa/).closest('button')!;
        fireEvent.click(pill);
        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
    });

    it('supports parent-controlled opening for the manual-selection recovery path', () => {
        const onOpenChange = vi.fn();
        const { rerender } = render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="rpc"
                variant="pill"
                rpcValidators={[]}
                open={false}
                onOpenChange={onOpenChange}
            />,
        );
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();

        rerender(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="rpc"
                variant="pill"
                rpcValidators={[]}
                open
                onOpenChange={onOpenChange}
            />,
        );

        expect(screen.getByTestId('bottom-sheet')).toBeTruthy();
    });

    it('pill does not open BottomSheet when locked', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
                locked
                names={{ '5aaaa': 'LockedVal' }}
            />,
        );
        const pill = screen.getByText('LockedVal').closest('button')!;
        fireEvent.click(pill);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
    });

    it('pill does NOT render form-label wrapper', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
            />,
        );
        expect(container.querySelector('.form-label')).toBeNull();
    });

    it('shows TAO value below alpha stake in validator list', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                variant="pill"
            />,
        );
        const pill = screen.getByText(/5aaaa/).closest('button')!;
        fireEvent.click(pill);
        const sheet = screen.getByTestId('bottom-sheet');
        expect(sheet.textContent).toContain('10.000000000');
        expect(sheet.textContent).toContain('\u03C4');
    });

    it('excludeHotkey omits the hotkey from the picker list', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value="5bbbb"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                names={{ '5aaaa': 'ValidatorA', '5bbbb': 'ValidatorB' }}
                variant="pill"
                excludeHotkey="5aaaa"
            />,
        );
        const pill = screen.getByText('ValidatorB').closest('button')!;
        fireEvent.click(pill);
        const sheet = screen.getByTestId('bottom-sheet');
        expect(sheet.textContent).not.toContain('ValidatorA');
        expect(sheet.textContent).toContain('ValidatorB');
    });
});

const LONG_ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

describe('ValidatorPicker variant="default" locked', () => {
    it('renders the address only once (no duplicate subtitle) when name is unknown', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value={LONG_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="positions"
                locked
            />,
        );
        expect(container.querySelector('.u-role-address.u-text-xs.u-color-3')).toBeNull();
        expect(screen.getByText(`${LONG_ADDR.slice(0, 8)}...${LONG_ADDR.slice(-6)}`)).toBeTruthy();
    });

    it('renders name as title and address as subtitle when name is known', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value={LONG_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="positions"
                locked
                names={{ [LONG_ADDR]: 'NamedVal' }}
            />,
        );
        expect(screen.getByText('NamedVal')).toBeTruthy();
        // Address subtitle is now rendered through the unified width-aware
        // TruncatedAddress (8/6 fallback when width cannot be measured).
        const subtitle = container.querySelector('.truncated-address.u-role-address.u-text-xs.u-color-3');
        expect(subtitle?.textContent).toBe(`${LONG_ADDR.slice(0, 8)}...${LONG_ADDR.slice(-6)}`);
    });

    it('renders the address as a width-aware primary line (no overlap) when name is unknown in the clickable trigger', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value={LONG_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
            />,
        );
        // No name → the address itself is the primary identity line, rendered via
        // TruncatedAddress so it truncates within its column instead of overlapping.
        const primary = container.querySelector('.truncated-address.u-text-sm.u-role-primary');
        expect(primary?.textContent).toBe(`${LONG_ADDR.slice(0, 8)}...${LONG_ADDR.slice(-6)}`);
        expect(container.querySelector('.u-role-address.u-text-xs.u-color-3')).toBeNull();
    });

    it('clickable card stretches full width and uses a 32px identicon', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value="5aaaa"
                onChange={noop}
                positions={POSITIONS}
                tokenSymbol="ALPHA"
                source="positions"
                names={{ '5aaaa': 'Val' }}
            />,
        );
        const btn = container.querySelector('button.picker-trigger')!;
        expect(btn).toBeTruthy();
        expect(btn.classList.contains('picker-surface')).toBe(true);
        expect(btn.getAttribute('data-surface')).toBe('card');
        expect(container.querySelector('[data-testid="identicon"]')?.getAttribute('data-size')).toBe('32');
    });

    it('does not override the provided value when source="positions" and locked', async () => {
        const onChange = vi.fn();
        render(
            <ValidatorPicker
                netuid={1}
                value={LONG_ADDR}
                onChange={onChange}
                positions={[]}
                tokenSymbol="ALPHA"
                source="positions"
                locked
                names={{ [LONG_ADDR]: 'NamedVal' }}
            />,
        );
        await Promise.resolve();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('uses the shared picker display contract when locked', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value={LONG_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="positions"
                locked
            />,
        );
        const display = container.querySelector('[data-surface="card"]');
        expect(display?.classList.contains('picker-surface')).toBe(true);
        expect(display?.classList.contains('picker-trigger')).toBe(false);
        expect(display?.getAttribute('data-interactive')).toBe('false');
    });

    it('uses shared picker geometry without trigger semantics for the composite manual-address control', () => {
        const { container } = render(
            <ValidatorPicker
                netuid={1}
                value={LONG_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                allowManualInput
                rpcValidators={[]}
            />,
        );
        const composite = container.querySelector('[data-surface="card"]');
        expect(composite?.classList.contains('picker-surface')).toBe(true);
        expect(composite?.classList.contains('picker-trigger')).toBe(false);
        expect(composite?.querySelectorAll('button')).toHaveLength(2);
    });
});

const SELECTED_ADDR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

describe('ValidatorPicker lockedHotkey', () => {
    afterEach(() => sendMessageMock.mockReset());

    const mockRpc = (validators: string[], names: Record<string, string> = {}) => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_validators_for_subnet') return Promise.resolve({ validators });
            if (action === 'get_validator_names') return Promise.resolve(names);
            return Promise.resolve({});
        });
    };

    const truncated = (addr: string) => `${addr.slice(0, 8)}...${addr.slice(-6)}`;

    it('injects the locked hotkey first and flags it with a Locked badge', async () => {
        mockRpc([SELECTED_ADDR], { [SELECTED_ADDR]: 'Beta' });
        render(
            <ValidatorPicker
                netuid={1}
                value={SELECTED_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                allowManualInput
                lockedHotkey={LONG_ADDR}
            />,
        );

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 1 }));
        fireEvent.click(screen.getByLabelText('Select validator'));

        const rows = await waitFor(() => {
            const found = screen.getByTestId('bottom-sheet').querySelectorAll('button.list-row');
            // lockedHotkey + RPC SELECTED_ADDR
            expect(found.length).toBe(2);
            return found;
        });

        // The locked (injected) hotkey is pinned first and carries the badge.
        expect(rows[0].textContent).toContain(truncated(LONG_ADDR));
        const badge = rows[0].querySelector('[data-testid="badge"]')!;
        expect(badge.textContent).toBe('Locked');
        expect(badge.getAttribute('data-variant')).toBe('warning');
        expect(rows[1].textContent).toContain('Beta');
        expect(rows[1].querySelector('[data-testid="badge"]')).toBeNull();
    });

    it('does not duplicate the locked hotkey when it is already in the RPC list', async () => {
        mockRpc([SELECTED_ADDR, LONG_ADDR], { [SELECTED_ADDR]: 'Beta', [LONG_ADDR]: 'Alpha' });
        render(
            <ValidatorPicker
                netuid={1}
                value={SELECTED_ADDR}
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                allowManualInput
                lockedHotkey={LONG_ADDR}
            />,
        );

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 1 }));
        fireEvent.click(screen.getByLabelText('Select validator'));

        const rows = await waitFor(() => {
            const found = screen.getByTestId('bottom-sheet').querySelectorAll('button.list-row');
            // locked already in RPC — no duplicate
            expect(found.length).toBe(2);
            return found;
        });

        expect(rows[0].textContent).toContain('Alpha');
        expect(rows[0].querySelector('[data-testid="badge"]')?.textContent).toBe('Locked');
        expect(rows[1].textContent).toContain('Beta');
    });
});

describe('ValidatorPicker featured hotkey', () => {
    afterEach(() => sendMessageMock.mockReset());

    const OTHER_A = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const OTHER_B = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
    const FEATURED = '5FakeValidator';

    const mockRpc = (validators: string[], names: Record<string, string> = {}) => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_validators_for_subnet') return Promise.resolve({ validators });
            if (action === 'get_validator_names') return Promise.resolve(names);
            return Promise.resolve({});
        });
    };

    it('does not change the selected validator when an RPC list loads', async () => {
        const onChange = vi.fn();
        mockRpc([OTHER_A, OTHER_B], { [OTHER_A]: 'Alpha', [OTHER_B]: 'Beta' });
        render(
            <ValidatorPicker netuid={1} value="" onChange={onChange} positions={[]} tokenSymbol="ALPHA" source="rpc" />,
        );

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 1 }));
        expect(onChange).not.toHaveBeenCalled();
    });

    it('injects and pins a featured hotkey without selecting it', async () => {
        const onChange = vi.fn();
        mockRpc([OTHER_A, OTHER_B], { [OTHER_A]: 'Alpha', [OTHER_B]: 'Beta' });
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={onChange}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                featuredHotkey={FEATURED}
            />,
        );

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 1 }));
        fireEvent.click(screen.getByLabelText('Select validator'));
        const rows = screen.getByTestId('bottom-sheet').querySelectorAll('button.list-row');
        expect(rows).toHaveLength(3);
        expect(rows[0].textContent).toContain('Kusanagi');
        expect(onChange).not.toHaveBeenCalled();
    });

    it('does not duplicate a featured hotkey already returned by RPC', async () => {
        mockRpc([OTHER_A, FEATURED, OTHER_B], {
            [OTHER_A]: 'Alpha',
            [FEATURED]: 'Ignored remote label',
            [OTHER_B]: 'Beta',
        });
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                featuredHotkey={FEATURED}
            />,
        );

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_validators_for_subnet', { netuid: 1 }));
        fireEvent.click(screen.getByLabelText('Select validator'));
        const rows = screen.getByTestId('bottom-sheet').querySelectorAll('button.list-row');
        expect(rows).toHaveLength(3);
        expect(Array.from(rows).filter((row) => row.textContent?.includes('Kusanagi'))).toHaveLength(1);
        expect(rows[0].textContent).toContain('Kusanagi');
    });
});

describe('ValidatorPicker parent-owned RPC states', () => {
    it('shows the shared loading state', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                variant="pill"
                rpcValidators={[]}
                rpcLoading
                open
            />,
        );

        expect(screen.getByTestId('spinner')).toBeTruthy();
        expect(screen.queryByText('No validators found.')).toBeNull();
    });

    it('shows an error with Retry wired to the shared resource', () => {
        const onRetry = vi.fn();
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                variant="pill"
                rpcValidators={[]}
                rpcError
                onRetry={onRetry}
                open
            />,
        );

        expect(screen.getByText('Failed to load validators.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('keeps valid manual address selection available when the list request failed', () => {
        const onChange = vi.fn();
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={onChange}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                variant="pill"
                allowManualInput
                rpcValidators={[]}
                rpcError
                onRetry={noop}
                open
            />,
        );

        fireEvent.input(screen.getByTestId('search-input'), { target: { value: LONG_ADDR } });
        fireEvent.click(screen.getByText(new RegExp(LONG_ADDR.slice(0, 8))));
        expect(onChange).toHaveBeenCalledWith(LONG_ADDR, '');
    });

    it('shows the confirmed empty state after loading completes', () => {
        render(
            <ValidatorPicker
                netuid={1}
                value=""
                onChange={noop}
                positions={[]}
                tokenSymbol="ALPHA"
                source="rpc"
                variant="pill"
                rpcValidators={[]}
                open
            />,
        );

        expect(screen.getByText('No validators found.')).toBeTruthy();
    });
});
