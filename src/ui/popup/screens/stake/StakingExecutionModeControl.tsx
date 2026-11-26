/**
 * Thin SegmentedControl for staking execution mode: Direct / Execute as proxy / Act on behalf.
 * Replaces the former dual ToggleSwitch rows; sheets stay the same.
 */
import type { StakingExecutionPlan, StakingProxyRoute } from '../../../../domain/staking-proxy-routes';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { Tooltip } from '../../../components/ui';
import { BottomSheet } from '../../../components/BottomSheet';
import { ExecutionSheetIncapableHint } from '../../../components/ExecutionSheetIncapableHint';
import { COPY } from './stakeConstants';
import { StakingProxyRouteRow } from './StakingProxyRouteRow';

type StakingExecutionMode = 'direct' | 'proxy' | 'act_on_behalf';

interface StakingExecutionModeControlProps {
    proxyMode: StakingExecutionPlan['mode'];
    proxyRoutes: StakingProxyRoute[];
    actOnBehalfRoutes: StakingProxyRoute[];
    executionKind: StakingExecutionMode;
    selectedProxyRoute: StakingProxyRoute | undefined;
    selectedActOnBehalfRoute: StakingProxyRoute | undefined;
    unavailableReason: string | null;
    proxySheetOpen: boolean;
    actOnBehalfSheetOpen: boolean;
    onOpenProxySheet: () => void;
    onCloseProxySheet: () => void;
    onOpenActOnBehalfSheet: () => void;
    onCloseActOnBehalfSheet: () => void;
    onSelectProxyRoute: (routeId: string | undefined) => void;
    onSelectActOnBehalfRoute: (routeId: string | undefined) => void;
}

export function StakingExecutionModeControl({
    proxyMode,
    proxyRoutes,
    actOnBehalfRoutes,
    executionKind,
    selectedProxyRoute,
    selectedActOnBehalfRoute,
    unavailableReason,
    proxySheetOpen,
    actOnBehalfSheetOpen,
    onOpenProxySheet,
    onCloseProxySheet,
    onOpenActOnBehalfSheet,
    onCloseActOnBehalfSheet,
    onSelectProxyRoute,
    onSelectActOnBehalfRoute,
}: StakingExecutionModeControlProps) {
    const proxyAvailable = proxyRoutes.length > 0 && (proxyMode === 'optional_proxy' || proxyMode === 'forced_proxy');
    const actAvailable = actOnBehalfRoutes.length > 0;
    const forcedProxy = proxyMode === 'forced_proxy' && proxyAvailable;

    if (!proxyAvailable && !actAvailable) return null;

    const options: { value: StakingExecutionMode; label: string }[] = [];
    if (!forcedProxy) {
        options.push({ value: 'direct', label: COPY.executionDirect });
    }
    if (proxyAvailable) {
        options.push({ value: 'proxy', label: COPY.executionModeProxy });
    }
    if (actAvailable) {
        options.push({ value: 'act_on_behalf', label: COPY.executionModeOnBehalf });
    }

    const optionTip = (value: StakingExecutionMode): string | undefined => {
        if (value === 'proxy') return COPY.executeViaProxyDesc;
        if (value === 'act_on_behalf') return COPY.actOnBehalfOfDesc;
        return undefined;
    };

    const value: StakingExecutionMode = forcedProxy
        ? executionKind === 'act_on_behalf'
            ? 'act_on_behalf'
            : 'proxy'
        : executionKind;

    const handleChange = (next: StakingExecutionMode) => {
        if (next === 'direct') {
            if (executionKind === 'proxy') onSelectProxyRoute(undefined);
            else if (executionKind === 'act_on_behalf') onSelectActOnBehalfRoute(undefined);
            return;
        }
        if (next === 'proxy') {
            onOpenProxySheet();
            return;
        }
        onOpenActOnBehalfSheet();
    };

    return (
        <>
            {options.length >= 2 || (forcedProxy && !selectedProxyRoute) ? (
                <div class="staking-execution-mode">
                    <SegmentedControl
                        size="sm"
                        options={options}
                        value={value}
                        onChange={handleChange}
                        ariaLabel={COPY.executionModeLabel}
                        wrapOption={(opt, button) => {
                            const tip = optionTip(opt.value);
                            if (!tip) return button;
                            return (
                                <Tooltip text={tip} class="segmented__tip" position="top" actionable>
                                    {button}
                                </Tooltip>
                            );
                        }}
                    />
                </div>
            ) : null}

            {forcedProxy && !selectedProxyRoute && unavailableReason && (
                <div class="staking-proxy-summary-row">
                    <span>{unavailableReason}</span>
                </div>
            )}

            <BottomSheet open={proxySheetOpen} onClose={onCloseProxySheet} title={COPY.selectDelegateSheetTitle}>
                <div class="u-flex-col u-gap-2">
                    <div class="execution-sheet-hint">{COPY.executeViaProxyDesc}</div>
                    <ExecutionSheetIncapableHint items={proxyRoutes} />
                    {proxyRoutes.map((route) => {
                        const selected = selectedProxyRoute?.id === route.id;
                        return (
                            <StakingProxyRouteRow
                                key={route.id}
                                route={route}
                                selected={selected}
                                onSelect={() => {
                                    onSelectProxyRoute(route.id);
                                    onCloseProxySheet();
                                }}
                            />
                        );
                    })}
                </div>
            </BottomSheet>

            <BottomSheet
                open={actOnBehalfSheetOpen}
                onClose={onCloseActOnBehalfSheet}
                title={COPY.selectActOnBehalfAccount}
            >
                <div class="u-flex-col u-gap-2">
                    <div class="execution-sheet-hint">{COPY.actOnBehalfOfDesc}</div>
                    <ExecutionSheetIncapableHint items={actOnBehalfRoutes} />
                    {actOnBehalfRoutes.map((route) => {
                        const selected = selectedActOnBehalfRoute?.id === route.id;
                        return (
                            <StakingProxyRouteRow
                                key={route.id}
                                route={route}
                                selected={selected}
                                onSelect={() => {
                                    onSelectActOnBehalfRoute(route.id);
                                    onCloseActOnBehalfSheet();
                                }}
                            />
                        );
                    })}
                </div>
            </BottomSheet>
        </>
    );
}
