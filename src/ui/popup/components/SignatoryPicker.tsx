/**
 * Reusable popup/approval UI: SignatoryPicker.
 */
import type { MultisigSigner, ProxyRelationship, VaultAccountPublicInfo } from '../../../shared/types';
import { isMultisig, isWatchOnly } from '../../../shared/types';
import { AccountListItem, Tooltip } from '../../components/ui';
import { CheckIcon } from '../../components/icons';
import { i18n } from '../../../i18n';
import { accountAddressesEqual } from '../../../shared/identity';

interface SignatoryPickerProps {
    multisigAccount: VaultAccountPublicInfo;
    allAccounts: VaultAccountPublicInfo[];
    selected: string | null;
    onSelect: (address: string) => void;
    disabledAddresses?: string[];
    proxyRelationships?: ProxyRelationship[];
}

export function SignatoryPicker({
    multisigAccount,
    allAccounts,
    selected,
    onSelect,
    disabledAddresses,
    proxyRelationships,
}: SignatoryPickerProps) {
    const signatoryAddresses = (multisigAccount.signer as MultisigSigner).signatories ?? [];
    const signatories = allAccounts
        .filter(
            (account) =>
                signatoryAddresses.some((address) => accountAddressesEqual(address, account.address)) &&
                !isMultisig(account) &&
                !isWatchOnly(account),
        )
        .sort((a, b) => a.label.localeCompare(b.label));

    if (signatories.length === 0) {
        return <div class="option-desc u-color-warning">No local signatory accounts available for this multisig.</div>;
    }

    return (
        <div class="u-flex-col u-gap-2">
            {signatories.map((account) => {
                const alreadySigned = disabledAddresses?.some((address) =>
                    accountAddressesEqual(address, account.address),
                );
                return (
                    <div key={account.address} class="u-relative">
                        <div style={alreadySigned ? { opacity: 0.5 } : undefined}>
                            <AccountListItem
                                account={account}
                                proxyRelationships={proxyRelationships}
                                selected={
                                    !alreadySigned &&
                                    selected !== null &&
                                    accountAddressesEqual(selected, account.address)
                                }
                                onClick={alreadySigned ? undefined : () => onSelect(account.address)}
                            />
                        </div>
                        {alreadySigned && (
                            <div class="signed-check-overlay">
                                <Tooltip text={i18n.t('common:multisig.alreadyApproved')}>
                                    <div class="signed-check-dot">
                                        <CheckIcon size={10} color="var(--control-on-knob)" strokeWidth={3} />
                                    </div>
                                </Tooltip>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
