import { BalanceSpinner } from './BalanceSpinner';
import { AccountMetricLink, type AccountMetricTarget } from './AccountMetricLink';

export interface AccountMetricRowProps {
    label: string;
    value: string | null;
    target: AccountMetricTarget;
    /** Required when target is stakes — activates the account before navigation. */
    address?: string;
}

export function AccountMetricRow({ label, value, target, address }: AccountMetricRowProps) {
    return (
        <div class="u-flex u-items-center u-gap-2">
            <span class="detail-label">{label}</span>
            <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">
                {value !== null ? (
                    <AccountMetricLink target={target} address={address}>
                        {value}
                    </AccountMetricLink>
                ) : (
                    <>
                        <BalanceSpinner /> TAO
                    </>
                )}
            </span>
        </div>
    );
}
