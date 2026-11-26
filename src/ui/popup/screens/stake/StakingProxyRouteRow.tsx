import type { StakingProxyRoute } from '../../../../domain/staking-proxy-routes';
import { resolveTranslation } from '../../../../i18n/resolve-translation';
import { Badge, Identicon, Tooltip } from '../../../components/ui';
import { TruncatedAddress } from '../../../components/TruncatedAddress';
import { useId } from 'preact/hooks';

interface StakingProxyRouteRowProps {
    route: StakingProxyRoute;
    selected: boolean;
    onSelect: () => void;
}

export function StakingProxyRouteRow({ route, selected, onSelect }: StakingProxyRouteRowProps) {
    const disabledDescriptionId = useId();
    const disabledReason = route.disabledReason ? resolveTranslation(route.disabledReason) : null;
    return (
        <>
            <button
                type="button"
                data-surface="row"
                data-interactive="true"
                data-selected={selected ? 'true' : undefined}
                class={`staking-proxy-route-row${selected ? ' is-selected' : ''}${!route.canExecute ? ' is-disabled' : ''}`}
                aria-disabled={!route.canExecute || undefined}
                aria-describedby={!route.canExecute && disabledReason ? disabledDescriptionId : undefined}
                onClick={() => {
                    if (!route.canExecute) return;
                    onSelect();
                }}
            >
                <div class="staking-proxy-route-row__identity">
                    <Identicon address={route.primaryAddress} size={32} />
                    <div class="u-flex-1 u-min-w-0">
                        <div class="account-label truncate">{route.primaryLabel}</div>
                        <TruncatedAddress address={route.primaryAddress} class="account-address" />
                    </div>
                </div>
                <Tooltip text={resolveTranslation(route.tooltip)} position="top">
                    <Badge variant={route.badgeVariant}>{route.badgeText}</Badge>
                </Tooltip>
            </button>
            {!route.canExecute && disabledReason ? (
                <span id={disabledDescriptionId} class="u-sr-only">
                    {disabledReason}
                </span>
            ) : null}
        </>
    );
}
