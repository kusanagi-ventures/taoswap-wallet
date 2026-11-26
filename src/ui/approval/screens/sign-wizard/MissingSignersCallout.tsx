import { WarningCallout } from '../../../components/WarningCallout';
import { Badge, CopyButton } from '../../../components/ui';
import { truncateMiddle } from '../../../lib/format';
import { useTranslation } from '../../../../i18n/useTranslation';

interface MissingSignersCalloutProps {
    /** Why the wallet cannot sign yet, already counted for the addresses below. */
    reason: string;
    /** Accounts the user has to import for this request to become signable. */
    addresses: readonly string[];
    /** What to do next, shown under the list. */
    instruction: string;
    /** Optional badge per address, e.g. the proxy type a delegate holds. */
    badgeFor?: (address: string) => string | undefined;
    copyAriaLabel: string;
}

/**
 * The blocked-plan surface: names the accounts that would unblock this request instead of
 * leaving the user to work them out. Shared by the pure proxy and the multisig cases, which
 * differ only in wording and in whether an address carries a proxy badge.
 */
export function MissingSignersCallout({
    reason,
    addresses,
    instruction,
    badgeFor,
    copyAriaLabel,
}: MissingSignersCalloutProps) {
    const { t } = useTranslation('approval');

    return (
        <WarningCallout>
            <p>{reason}</p>
            {addresses.map((address) => {
                const badge = badgeFor?.(address);
                return (
                    <div key={address} class="u-flex u-items-center u-gap-1 u-mt-1">
                        <span class="u-text-xs u-color-3">{truncateMiddle(address, 12, 8)}</span>
                        {badge && <Badge variant="proxy">{badge}</Badge>}
                        <div class="spacer" />
                        <CopyButton text={address} ariaLabel={t(copyAriaLabel)} size="sm" />
                    </div>
                );
            })}
            <p class="u-mt-2">{instruction}</p>
        </WarningCallout>
    );
}
