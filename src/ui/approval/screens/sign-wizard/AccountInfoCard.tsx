import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { raoToTaoString } from '../../../../shared/utils';
import { truncateMiddle } from '../../../lib/format';
import { findAccountByAddress } from '../../../../shared/identity';
import { formatProxyBadge } from '../../../../domain/proxy';
import { Badge, CopyButton, Identicon, Tooltip } from '../../../components/ui';
import { HelpCircleIcon } from '../../../components/icons';
import { BalanceSpinner } from '../../../components/BalanceSpinner';
import { TruncatedAddress } from '../../../components/TruncatedAddress';
import { i18n } from '../../../../i18n';

const IDENTICON_SIZE = 24;

export interface AccountInfoCardProps {
    address: string;
    accounts: VaultAccountPublicInfo[];
    roleLabel?: string;
    roleTooltip?: string;
    balanceRao?: string | null;
    proxyBadge?: { proxyType: string; delay: number; variant?: 'proxy' | 'warning'; tooltip?: string };
    showCopy?: boolean;
}

export function accountDisplayName(address: string, accounts: VaultAccountPublicInfo[]): string {
    const acct = findAccountByAddress(accounts, address);
    return acct?.label || truncateMiddle(address, 8, 6);
}

export function AccountInfoCard({
    address,
    accounts,
    roleLabel,
    roleTooltip,
    balanceRao,
    proxyBadge,
    showCopy,
}: AccountInfoCardProps) {
    const acctLabel = accountDisplayName(address, accounts);

    return (
        <>
            <Identicon address={address} size={IDENTICON_SIZE} />
            <div class="account-info-card__text u-flex-1 u-min-w-0">
                {roleLabel ? (
                    <>
                        <div class="card-role-label">
                            {roleLabel}
                            {roleTooltip && (
                                <Tooltip text={roleTooltip} position="bottom">
                                    <HelpCircleIcon size={14} color="var(--text-3)" />
                                </Tooltip>
                            )}
                        </div>
                        <div class="account-info-card__label u-text-sm u-role-medium">{acctLabel}</div>
                    </>
                ) : (
                    <>
                        <div class="account-info-card__label u-text-sm u-role-medium">{acctLabel}</div>
                        <TruncatedAddress
                            address={address}
                            class="account-info-card__address u-role-address u-text-xs u-color-3"
                        />
                    </>
                )}
            </div>
            {proxyBadge &&
                (() => {
                    const badge = (
                        <Badge variant={proxyBadge.variant ?? 'proxy'}>
                            {formatProxyBadge(proxyBadge.proxyType, proxyBadge.delay)}
                        </Badge>
                    );
                    return proxyBadge.tooltip ? (
                        <Tooltip text={proxyBadge.tooltip} position="bottom">
                            {badge}
                        </Tooltip>
                    ) : (
                        badge
                    );
                })()}
            {balanceRao != null && balanceRao !== undefined && (
                <span class="account-info-card__balance u-text-sm u-role-amount u-color-1 u-flex-shrink-0">
                    {raoToTaoString(BigInt(balanceRao))} TAO
                </span>
            )}
            {balanceRao === null && (
                <span class="account-info-card__balance u-text-sm u-role-amount u-color-1 u-flex-shrink-0">
                    <BalanceSpinner /> TAO
                </span>
            )}
            {showCopy && <CopyButton text={address} ariaLabel={i18n.t('common:copyAddress')} size="sm" />}
        </>
    );
}
