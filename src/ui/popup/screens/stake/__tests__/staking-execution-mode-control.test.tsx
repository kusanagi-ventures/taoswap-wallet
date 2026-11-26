// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../../i18n';
import type { StakingProxyRoute } from '../../../../../domain/staking-proxy-routes';
import { StakingExecutionModeControl } from '../StakingExecutionModeControl';

const TOOLTIP_DELAY_MS = 400;

beforeAll(async () => {
    await initLanguage();
});

const ADDR_REAL = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

function route(overrides: Partial<StakingProxyRoute> = {}): StakingProxyRoute {
    return {
        id: 'route_registration',
        relationshipId: 'rel_registration',
        kind: 'real_delegate',
        stakingAccountAddress: ADDR_REAL,
        stakingAccountLabel: 'Roman',
        executionSignerAddress: ADDR_DELEGATE,
        executionSignerLabel: 'Delegate',
        onBehalfOfAddress: ADDR_REAL,
        onBehalfOfLabel: 'Roman',
        signingAsAddress: ADDR_DELEGATE,
        signingAsLabel: 'Delegate',
        primaryAddress: ADDR_DELEGATE,
        primaryLabel: 'Delegate',
        displayAddress: ADDR_DELEGATE,
        displayLabel: 'Delegate',
        summaryLabel: 'Delegate',
        proxyFor: { realAddress: ADDR_REAL, proxyType: 'Registration', delay: 0 },
        proxyType: 'Registration',
        delay: 0,
        realPaysFee: false,
        badgeText: 'Registration · 0 blk',
        badgeVariant: 'warning',
        tooltip: {
            key: 'common:execution.cannotExecute',
            params: { proxyType: 'Registration', callName: 'addStakeLimit' },
        },
        rank: 2,
        canExecute: false,
        disabledReason: {
            key: 'common:execution.cannotExecute',
            params: { proxyType: 'Registration', callName: 'addStakeLimit' },
        },
        ...overrides,
    };
}

const capableProxy = route({
    id: 'route_staking',
    canExecute: true,
    disabledReason: undefined,
    proxyType: 'Staking',
    badgeText: 'Staking · 0 blk',
    badgeVariant: 'proxy',
});

const capableAct = route({
    id: 'route_act',
    kind: 'delegate_for_real',
    canExecute: true,
    disabledReason: undefined,
    proxyType: 'Any',
    badgeText: 'Any · 0 blk',
    badgeVariant: 'proxy',
    primaryAddress: ADDR_REAL,
    primaryLabel: 'Roman',
    displayAddress: ADDR_REAL,
    displayLabel: 'Roman',
    summaryLabel: 'Roman',
});

function renderControl(overrides: Partial<Parameters<typeof StakingExecutionModeControl>[0]> = {}) {
    const props = {
        proxyMode: 'optional_proxy' as const,
        proxyRoutes: [capableProxy],
        actOnBehalfRoutes: [capableAct],
        executionKind: 'direct' as const,
        selectedProxyRoute: undefined,
        selectedActOnBehalfRoute: undefined,
        unavailableReason: null,
        proxySheetOpen: false,
        actOnBehalfSheetOpen: false,
        onOpenProxySheet: vi.fn(),
        onCloseProxySheet: vi.fn(),
        onOpenActOnBehalfSheet: vi.fn(),
        onCloseActOnBehalfSheet: vi.fn(),
        onSelectProxyRoute: vi.fn(),
        onSelectActOnBehalfRoute: vi.fn(),
        ...overrides,
    };
    return { ...render(<StakingExecutionModeControl {...props} />), props };
}

afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    cleanup();
});

describe('StakingExecutionModeControl', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    it('renders thin segmented Direct / proxy / act-on-behalf options', () => {
        renderControl();
        expect(screen.getByText('Direct')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Proxy' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'On behalf' })).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
    });

    it('shows former (?) tip text on hover for proxy and act-on-behalf segments', async () => {
        renderControl();
        const proxyBtn = screen.getByRole('button', { name: 'Proxy' });
        const proxyTip = proxyBtn.parentElement!;
        fireEvent.mouseEnter(proxyTip);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS);
        });
        expect(
            screen.getByRole('tooltip', {
                name: 'Use a proxy delegate to sign this staking transaction for the selected account.',
            }),
        ).toBeTruthy();

        fireEvent.mouseLeave(proxyTip);
        const actBtn = screen.getByRole('button', { name: 'On behalf' });
        fireEvent.mouseEnter(actBtn.parentElement!);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS);
        });
        expect(
            screen.getByRole('tooltip', {
                name: 'Use the selected account as a proxy delegate and apply staking changes to selected real account.',
            }),
        ).toBeTruthy();
    });

    it('exposes the proxy tip to keyboard focus through aria-describedby', async () => {
        renderControl();
        const proxyButton = screen.getByRole('button', { name: 'Proxy' });
        const realMatches = proxyButton.matches.bind(proxyButton);
        proxyButton.matches = (selector: string) => (selector === ':focus-visible' ? true : realMatches(selector));

        proxyButton.focus();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS);
        });

        const tooltip = screen.getByRole('tooltip', {
            name: 'Use a proxy delegate to sign this staking transaction for the selected account.',
        });
        expect(proxyButton.getAttribute('aria-describedby')).toBe(tooltip.id);

        act(() => proxyButton.blur());
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('dismisses tip on pointer down before opening the proxy sheet', async () => {
        const { props } = renderControl();
        const proxyBtn = screen.getByRole('button', { name: 'Proxy' });
        const proxyTip = proxyBtn.parentElement!;
        fireEvent.mouseEnter(proxyTip);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS);
        });
        expect(screen.queryByRole('tooltip')).not.toBeNull();

        fireEvent.pointerDown(proxyTip);
        expect(screen.queryByRole('tooltip')).toBeNull();
        fireEvent.click(proxyBtn);
        expect(props.onOpenProxySheet).toHaveBeenCalled();
    });

    it('opens proxy sheet when selecting Proxy', () => {
        const { props } = renderControl();
        fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));
        expect(props.onOpenProxySheet).toHaveBeenCalled();
        expect(props.onSelectProxyRoute).not.toHaveBeenCalled();
    });

    it('clears proxy route when selecting Direct', () => {
        const { props } = renderControl({
            executionKind: 'proxy',
            selectedProxyRoute: capableProxy,
        });
        fireEvent.click(screen.getByText('Direct'));
        expect(props.onSelectProxyRoute).toHaveBeenCalledWith(undefined);
    });

    it('shows incapable sheet hint when every proxy route is disabled', () => {
        renderControl({
            proxyRoutes: [route()],
            actOnBehalfRoutes: [],
            proxySheetOpen: true,
        });
        expect(
            screen.getByText('No delegate can execute this operation. Unavailable options are listed below.'),
        ).toBeTruthy();
    });

    it('does not render direct execution as a sheet row', () => {
        renderControl({ actOnBehalfRoutes: [], proxySheetOpen: true });
        expect(screen.queryByText('Do not use proxy')).toBeNull();
        expect(screen.queryByText('Sign directly with the staking account')).toBeNull();
    });

    it('renders the proxy account sheet title and explanation', () => {
        renderControl({ actOnBehalfRoutes: [], proxySheetOpen: true });
        expect(screen.getByText('Select delegate')).toBeTruthy();
        expect(
            screen.getByText('Use a proxy delegate to sign this staking transaction for the selected account.'),
        ).toBeTruthy();
    });

    it('does not render control when no proxy or act-on-behalf routes', () => {
        const { container } = renderControl({ proxyRoutes: [], actOnBehalfRoutes: [] });
        expect(container.textContent).toBe('');
    });

    it('renders act-on-behalf choices in sheet', () => {
        renderControl({
            proxyRoutes: [],
            actOnBehalfRoutes: [capableAct],
            actOnBehalfSheetOpen: true,
            executionKind: 'direct',
        });
        expect(
            screen.getByText(
                'Use the selected account as a proxy delegate and apply staking changes to selected real account.',
            ),
        ).toBeTruthy();
        expect(screen.getByText('Roman')).toBeTruthy();
    });

    it('does not select disabled act-on-behalf rows', () => {
        const onSelectActOnBehalfRoute = vi.fn();
        const onCloseActOnBehalfSheet = vi.fn();
        renderControl({
            proxyRoutes: [],
            actOnBehalfRoutes: [
                route({
                    kind: 'delegate_for_real',
                    primaryAddress: ADDR_REAL,
                    primaryLabel: 'Roman',
                    displayAddress: ADDR_REAL,
                    displayLabel: 'Roman',
                }),
            ],
            actOnBehalfSheetOpen: true,
            onSelectActOnBehalfRoute,
            onCloseActOnBehalfSheet,
        });
        fireEvent.click(screen.getByText('Roman').closest('button')!);
        expect(onSelectActOnBehalfRoute).not.toHaveBeenCalled();
        expect(onCloseActOnBehalfSheet).not.toHaveBeenCalled();
    });

    it('keeps an incapable route focusable and exposes its disabled reason', () => {
        renderControl({
            proxyRoutes: [route()],
            actOnBehalfRoutes: [],
            proxySheetOpen: true,
        });

        const row = screen.getByRole('button', { name: /Delegate/ });
        expect(row.getAttribute('aria-disabled')).toBe('true');
        expect((row as HTMLButtonElement).disabled).toBe(false);
        const descriptionId = row.getAttribute('aria-describedby');
        expect(descriptionId).toBeTruthy();
        expect(document.getElementById(descriptionId!)?.textContent).toContain(
            'Proxy type "Registration" cannot execute addStakeLimit.',
        );
    });

    it('hides Direct segment when proxy execution is forced', () => {
        renderControl({
            proxyMode: 'forced_proxy',
            actOnBehalfRoutes: [capableAct],
            executionKind: 'proxy',
            selectedProxyRoute: capableProxy,
        });
        expect(screen.queryByText('Direct')).toBeNull();
        expect(screen.getByRole('button', { name: 'Proxy' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'On behalf' })).toBeTruthy();
    });

    it('keeps proxy route selection actionable when forced proxy is the only mode', () => {
        const { props } = renderControl({
            proxyMode: 'forced_proxy',
            actOnBehalfRoutes: [],
            executionKind: 'proxy',
            selectedProxyRoute: undefined,
            unavailableReason: 'Select a delegate',
        });

        fireEvent.click(screen.getByRole('button', { name: 'Proxy' }));

        expect(props.onOpenProxySheet).toHaveBeenCalledTimes(1);
    });
});
