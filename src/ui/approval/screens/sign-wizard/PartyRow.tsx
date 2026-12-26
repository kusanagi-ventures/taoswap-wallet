import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { Badge, CopyButton } from '../../../components/ui';
import { useTranslation } from '../../../../i18n/useTranslation';
import { AccountInfoCard } from './AccountInfoCard';

interface PartyRowProps {
    label: string;
    address: string;
    accounts: VaultAccountPublicInfo[];
    /** The subnet a hotkey is named on. */
    netuid?: number;
}

/** An account that a call names: its role, then the account at the end of the row, as every other value. */
export function PartyRow({ label, address, accounts, netuid }: PartyRowProps) {
    const { t } = useTranslation('approval');
    return (
        <div class="sign-card-row">
            <span class="sign-row-label">{label}</span>
            {netuid !== undefined && (
                <Badge variant="accent">
                    {t('sign.subnetPrefix')}
                    {netuid}
                </Badge>
            )}
            <div class="sign-party-value">
                <CopyButton text={address} ariaLabel={t('common:copyAddress')} size="sm" />
                <AccountInfoCard address={address} accounts={accounts} />
            </div>
        </div>
    );
}
