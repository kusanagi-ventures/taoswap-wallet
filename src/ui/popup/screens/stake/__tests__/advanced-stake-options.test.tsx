/**
 * Unit tests for AdvancedStakeOptions.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { relayUnavailableTooltip } from '../../../../../domain/relay-policy';
import { AdvancedStakeOptions } from '../AdvancedStakeOptions';

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

beforeAll(async () => {
    await initLanguage();
});

vi.mock('../../../../components/ui', () => ({
    Tooltip: ({ children }: { children: any }) => <span>{children}</span>,
}));

vi.mock('../../../../components/ToggleSwitch', () => ({
    ToggleSwitch: () => <span data-testid="toggle" />,
}));

vi.mock('../../../../components/icons', () => ({
    HelpCircleIcon: () => <span data-testid="help-icon" />,
    InfoCircleIcon: () => <span data-testid="info-icon" />,
    ChevronDownIcon: () => null,
}));

vi.mock('../../../../approval/screens/sign-wizard/AccountInfoCard', () => ({
    AccountInfoCard: () => null,
}));

vi.mock('../../../../lib/input-filters', () => ({
    filterSlippageInput: vi.fn(),
}));

const baseProps = {
    slippage: { mode: 'percent' as const, percent: 1 },
    onSlippageChange: vi.fn(),
    slippageDescriptor: {
        available: false,
        currentRate: null,
        direction: 'ceiling' as const,
        unitSymbol: 'τ',
        unitLabel: 'τ',
    },
    mevShieldEnabled: true,
    onMevShieldChange: vi.fn(),
    relayEnabled: true,
    onRelayChange: vi.fn(),
    relayMode: 'personal' as const,
    onRelayModeChange: vi.fn(),
    accounts: [],
    onOpenRelayPicker: vi.fn(),
    compensateRelayFee: true,
    onCompensateRelayFeeChange: vi.fn(),
    allowPartial: false,
    onAllowPartialChange: vi.fn(),
};

function RelayModeHarness({ disableExternal = false }: { disableExternal?: boolean }) {
    const [mode, setMode] = useState<'external' | 'personal'>('personal');
    return (
        <AdvancedStakeOptions
            {...baseProps}
            relayMode={mode}
            onRelayModeChange={setMode}
            relayModeDisabled={disableExternal ? { external: { disabled: true, tooltip: 'Unavailable' } } : {}}
        />
    );
}

afterEach(cleanup);

describe('AdvancedStakeOptions relay toggle gating', () => {
    it('keeps a disabled relay toggle focusable and exposes its reason', () => {
        const reason = relayUnavailableTooltip('via_proxy');
        render(
            <AdvancedStakeOptions
                {...baseProps}
                relayEnabled={false}
                relayDisabled={true}
                relayDisabledTooltip={reason}
            />,
        );
        const relayToggle = screen.getByRole('switch', { name: 'Relay Service' });
        expect(relayToggle.getAttribute('aria-disabled')).toBe('true');
        expect((relayToggle as HTMLButtonElement).disabled).toBe(false);
        const descriptionId = relayToggle.getAttribute('aria-describedby');
        expect(descriptionId).toBeTruthy();
        expect(document.getElementById(descriptionId!)?.textContent).toBe(reason);
    });
});

describe('AdvancedStakeOptions relay mode gating', () => {
    it('exposes relay modes as a named radio group', () => {
        render(<AdvancedStakeOptions {...baseProps} />);

        const group = screen.getByRole('radiogroup', { name: 'Relay Service' });
        const external = screen.getByRole('radio', { name: 'External relay' });
        const personal = screen.getByRole('radio', { name: 'Personal' });
        expect(group.contains(external)).toBe(true);
        expect(group.contains(personal)).toBe(true);
        expect(external.getAttribute('aria-checked')).toBe('false');
        expect(personal.getAttribute('aria-checked')).toBe('true');
    });

    it('keeps a blocked relay mode focusable and exposes its reason', () => {
        const reason = 'External relay is only available on Finney mainnet.';
        render(
            <AdvancedStakeOptions
                {...baseProps}
                relayModeDisabled={{
                    external: { disabled: true, tooltip: reason },
                }}
            />,
        );
        const externalBtn = screen.getByRole('radio', { name: 'External relay' });
        expect(externalBtn.getAttribute('aria-disabled')).toBe('true');
        expect((externalBtn as HTMLButtonElement).disabled).toBe(false);
        const descriptionId = externalBtn.getAttribute('aria-describedby');
        expect(descriptionId).toBeTruthy();
        expect(document.getElementById(descriptionId!)?.textContent).toBe(reason);
    });

    it('enables external relay option when relay policy allows it', () => {
        render(<AdvancedStakeOptions {...baseProps} relayModeDisabled={{ external: { disabled: false } }} />);
        const externalBtn = screen.getByRole('radio', { name: 'External relay' });
        expect(externalBtn.getAttribute('aria-disabled')).toBeNull();
    });

    it('uses roving Arrow, Home, and End selection for the stable relay choices', () => {
        render(<RelayModeHarness />);
        const external = screen.getByRole('radio', { name: 'External relay' });
        const personal = screen.getByRole('radio', { name: 'Personal' });

        expect(personal.tabIndex).toBe(0);
        expect(external.tabIndex).toBe(-1);

        fireEvent.keyDown(personal, { key: 'ArrowLeft' });
        expect(document.activeElement).toBe(external);
        expect(external.getAttribute('aria-checked')).toBe('true');
        expect(external.tabIndex).toBe(0);

        fireEvent.keyDown(external, { key: 'End' });
        expect(document.activeElement).toBe(personal);
        expect(personal.getAttribute('aria-checked')).toBe('true');

        fireEvent.keyDown(personal, { key: 'Home' });
        expect(document.activeElement).toBe(external);
        expect(external.getAttribute('aria-checked')).toBe('true');
    });

    it('skips a disabled relay choice without creating another tab stop', () => {
        render(<RelayModeHarness disableExternal />);
        const external = screen.getByRole('radio', { name: 'External relay' });
        const personal = screen.getByRole('radio', { name: 'Personal' });

        personal.focus();
        fireEvent.keyDown(personal, { key: 'ArrowLeft' });
        fireEvent.keyDown(personal, { key: 'Home' });

        expect(document.activeElement).toBe(personal);
        expect(personal.getAttribute('aria-checked')).toBe('true');
        expect(personal.tabIndex).toBe(0);
        expect(external.tabIndex).toBe(-1);
    });
});

describe('AdvancedStakeOptions switch rows', () => {
    it('renders MEV Shield as a switch reflecting its checked state', () => {
        render(<AdvancedStakeOptions {...baseProps} mevShieldEnabled={true} />);
        const row = screen.getByText('MEV Shield').closest('button');
        expect(row?.getAttribute('role')).toBe('switch');
        expect(row?.getAttribute('aria-checked')).toBe('true');
    });

    it('shows the help tooltip on MEV Shield only when it is disabled', () => {
        const onMevShieldChange = vi.fn();
        const { rerender } = render(
            <AdvancedStakeOptions {...baseProps} mevShieldEnabled={false} mevDisabled={false} />,
        );
        expect(screen.getByText('MEV Shield').closest('button')?.querySelector('[data-testid="help-icon"]')).toBeNull();

        rerender(
            <AdvancedStakeOptions
                {...baseProps}
                mevShieldEnabled={false}
                onMevShieldChange={onMevShieldChange}
                mevDisabled={true}
                mevDisabledTooltip="Unavailable here"
            />,
        );
        const row = screen.getByText('MEV Shield').closest('button') as HTMLButtonElement;
        expect(row.disabled).toBe(false);
        expect(row.getAttribute('aria-disabled')).toBe('true');
        expect(row.querySelector('[data-testid="help-icon"]')).not.toBeNull();
        fireEvent.click(row);
        expect(onMevShieldChange).not.toHaveBeenCalled();
    });

    it('toggles the recommended validator switch and shows its help tooltip', () => {
        const onRecommendedValidatorChange = vi.fn();
        render(
            <AdvancedStakeOptions
                {...baseProps}
                showRecommendedValidator={true}
                useRecommendedValidator={false}
                onRecommendedValidatorChange={onRecommendedValidatorChange}
            />,
        );
        const row = screen.getByText('Recommended Validator').closest('button') as HTMLButtonElement;
        expect(row.getAttribute('role')).toBe('switch');
        expect(row.querySelector('[data-testid="help-icon"]')).not.toBeNull();
        fireEvent.click(row);
        expect(onRecommendedValidatorChange).toHaveBeenCalledWith(true);
    });

    it('toggles the use all positions switch when visible', () => {
        const onUseAllPositionsChange = vi.fn();
        render(
            <AdvancedStakeOptions
                {...baseProps}
                showUseAllPositions={true}
                useAllPositions={true}
                onUseAllPositionsChange={onUseAllPositionsChange}
            />,
        );
        const row = screen.getByText('Use all positions').closest('button') as HTMLButtonElement;
        expect(row.getAttribute('role')).toBe('switch');
        expect(row.querySelector('[data-testid="help-icon"]')).not.toBeNull();
        fireEvent.click(row);
        expect(onUseAllPositionsChange).toHaveBeenCalledWith(false);
    });

    it('renders Use all positions above Recommended Validator', () => {
        render(
            <AdvancedStakeOptions
                {...baseProps}
                showUseAllPositions={true}
                useAllPositions={false}
                onUseAllPositionsChange={vi.fn()}
                showRecommendedValidator={true}
                useRecommendedValidator={false}
                onRecommendedValidatorChange={vi.fn()}
            />,
        );
        const useAll = screen.getByText('Use all positions');
        const recommended = screen.getByText('Recommended Validator');
        expect(Boolean(useAll.compareDocumentPosition(recommended) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    });

    it('toggles the compensate relay fee switch on click', () => {
        const onCompensateRelayFeeChange = vi.fn();
        render(
            <AdvancedStakeOptions
                {...baseProps}
                compensateRelayFee={true}
                onCompensateRelayFeeChange={onCompensateRelayFeeChange}
                personalRelayAddress="5RelayAddr"
            />,
        );
        const row = screen.getByText('Compensate relay fee').closest('button') as HTMLButtonElement;
        expect(row.getAttribute('role')).toBe('switch');
        fireEvent.click(row);
        expect(onCompensateRelayFeeChange).toHaveBeenCalledWith(false);
    });
});

describe('AdvancedStakeOptions slippage UI', () => {
    it('provides independent accessible names for slippage controls', () => {
        render(<AdvancedStakeOptions {...baseProps} showSlippage={true} />);

        expect(screen.getByRole('group', { name: 'Slippage presets' })).toBeTruthy();
        expect(screen.getByRole('textbox', { name: 'Custom slippage tolerance' })).toBeTruthy();
    });

    it('renders percent suffix when slippage is visible', () => {
        render(<AdvancedStakeOptions {...baseProps} showSlippage={true} />);
        expect(screen.getByText('%')).toBeTruthy();
    });

    it('renders placeholder with range limits', () => {
        render(<AdvancedStakeOptions {...baseProps} showSlippage={true} />);
        const input = screen.getByPlaceholderText(/0\.1/);
        expect(input).toBeTruthy();
        expect((input as HTMLInputElement).placeholder).toContain('10');
    });

    it('renders 4 preset buttons and a custom input in the slippage area', () => {
        render(<AdvancedStakeOptions {...baseProps} showSlippage={true} />);
        const presets = screen.getAllByRole('button').filter((b) => /^[\d.]+%$/.test(b.textContent ?? ''));
        expect(presets).toHaveLength(4);
        expect(screen.getByPlaceholderText(/0\.1/)).toBeTruthy();
    });
});

describe('AdvancedStakeOptions proxy compensation visibility', () => {
    it('hides compensation without changing the saved choice and restores it on return', () => {
        const props = { ...baseProps, personalRelayAddress: '5Relay' };
        const { rerender } = render(<AdvancedStakeOptions {...props} />);
        expect(screen.getByRole('switch', { name: 'Compensate relay fee' }).getAttribute('aria-checked')).toBe('true');
        rerender(<AdvancedStakeOptions {...props} showCompensateRelayFee={false} />);
        expect(screen.queryByRole('switch', { name: 'Compensate relay fee' })).toBeNull();
        expect(props.onCompensateRelayFeeChange).not.toHaveBeenCalled();
        rerender(<AdvancedStakeOptions {...props} showCompensateRelayFee />);
        expect(screen.getByRole('switch', { name: 'Compensate relay fee' }).getAttribute('aria-checked')).toBe('true');
    });
});
