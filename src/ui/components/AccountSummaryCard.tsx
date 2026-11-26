/**
 * AccountSummaryCard — single source of truth for the selectable "account
 * trigger" card used at the top of Send / Stake / Lock forms.
 *
 * Renders an identicon, a width-truncated label, a width-aware SS58 address
 * (via TruncatedAddress), an optional balance + chevron, and an optional
 * subline. Interactive when `onClick` is provided (rendered as a real button
 * for keyboard accessibility), static otherwise.
 */
import type { ComponentChildren } from 'preact';
import { Identicon } from './ui';
import { ChevronDownIcon } from './icons';
import { BalanceSpinner } from './BalanceSpinner';
import { TruncatedAddress } from './TruncatedAddress';
import { truncateMiddle } from '../lib/format';
import { raoToTaoString } from '../../shared/utils';
import { ROOT_SUBNET } from '../../shared/constants';
import { SurfaceButton } from './SurfaceButton';

const IDENTICON_SIZE = 32;
const CHEVRON_SIZE = 16;
const NAME_FALLBACK_HEAD = 8;
const NAME_FALLBACK_TAIL = 6;

const TRAILING_CLASS = 'font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center u-gap-1';

export interface AccountSummaryCardProps {
    address: string;
    label: string;
    /** rao balance: a string renders the amount, null renders a spinner, undefined hides it. */
    balanceRao?: string | null;
    /** Trailing balance unit label. Defaults to the root subnet token name (TAO). */
    tokenLabel?: string;
    onClick?: () => void;
    showChevron?: boolean;
    subline?: ComponentChildren;
    class?: string;
}

export function AccountSummaryCard({
    address,
    label,
    balanceRao,
    tokenLabel = ROOT_SUBNET.tokenName,
    onClick,
    showChevron,
    subline,
    class: className,
}: AccountSummaryCardProps) {
    const nameText = label || truncateMiddle(address, NAME_FALLBACK_HEAD, NAME_FALLBACK_TAIL);

    const inner = (
        <>
            <Identicon address={address} size={IDENTICON_SIZE} />
            <div class="u-flex-1 u-min-w-0">
                <div class="account-label truncate">{nameText}</div>
                <TruncatedAddress address={address} class="account-address" />
                {subline}
            </div>
            {balanceRao !== undefined && (
                <div class={TRAILING_CLASS}>
                    {balanceRao !== null ? (
                        `${raoToTaoString(BigInt(balanceRao))} ${tokenLabel}`
                    ) : (
                        <>
                            <BalanceSpinner /> {tokenLabel}
                        </>
                    )}
                    {showChevron && <ChevronDownIcon size={CHEVRON_SIZE} color="var(--text-3)" />}
                </div>
            )}
            {balanceRao === undefined && showChevron && <ChevronDownIcon size={CHEVRON_SIZE} color="var(--text-3)" />}
        </>
    );

    if (onClick) {
        return (
            <SurfaceButton
                surface="card"
                class={`card stake-form-account-picker ${className ? ` ${className}` : ''}`}
                onClick={onClick}
            >
                {inner}
            </SurfaceButton>
        );
    }

    return <div class={`card u-flex u-items-center u-gap-3 ${className ? ` ${className}` : ''}`}>{inner}</div>;
}
