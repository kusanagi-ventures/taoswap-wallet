import { SubnetIcon } from './SubnetIcon';
import { formatAmount } from '../lib/format';

import { ListRowButton } from './SurfaceButton';
interface SubnetListItemProps {
    netuid: number;
    name: string;
    logoUrl: string;
    tokenSymbol: string;
    stakeAlpha?: number | null;
    onClick?: () => void;
    large?: boolean;
}

export function SubnetListItem({
    netuid,
    name,
    logoUrl,
    tokenSymbol,
    stakeAlpha,
    onClick,
    large = false,
}: SubnetListItemProps) {
    return (
        <ListRowButton type="button" class=" u-w-full u-text-left" onClick={onClick}>
            <SubnetIcon logoUrl={logoUrl} tokenSymbol={tokenSymbol} large={large} />
            <div class="u-flex-1 u-min-w-0">
                <div class="u-text-sm u-role-primary">{name}</div>
                <div class="u-text-xs u-color-3">SN {netuid}</div>
            </div>
            {stakeAlpha != null && (
                <span class="value-amount u-ml-auto">
                    {formatAmount(stakeAlpha)} {tokenSymbol}
                </span>
            )}
        </ListRowButton>
    );
}
