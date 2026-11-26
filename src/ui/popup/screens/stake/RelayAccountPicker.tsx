/**
 * BottomSheet for selecting a personal relay account.
 */
import { useMemo, useState, useEffect } from 'preact/hooks';
import { BottomSheet } from '../../../components/BottomSheet';
import { AccountListItem, Badge, Tooltip } from '../../../components/ui';
import { BalanceSpinner } from '../../../components/BalanceSpinner';
import { CheckIcon } from '../../../components/icons';
import { sendMessage } from '../../../lib/api';
import { raoToTaoString } from '../../../../shared/utils';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { RELAY_EXCLUDED_KINDS, MIN_RELAY_BALANCE_RAO, ROOT_SUBNET } from '../../../../shared/constants';
import { debug, errDetail } from '../../../../shared/logger';
import { i18n } from '../../../../i18n';

interface RelayAccountPickerProps {
    open: boolean;
    onClose: () => void;
    onSelect: (address: string) => void;
    accounts: VaultAccountPublicInfo[];
    signerAddress: string;
    selectedAddress?: string;
    balanceThresholdRao?: string;
    zIndex?: number | string;
}

export function RelayAccountPicker({
    open,
    onClose,
    onSelect,
    accounts,
    signerAddress,
    selectedAddress,
    balanceThresholdRao,
    zIndex,
}: RelayAccountPickerProps) {
    const [balances, setBalances] = useState<Record<string, string>>({});
    const [loadingBalances, setLoadingBalances] = useState(false);

    const eligible = useMemo(
        () =>
            accounts
                .filter((a) => !RELAY_EXCLUDED_KINDS.has(a.signer.kind) && a.address !== signerAddress)
                .sort((a, b) => a.label.localeCompare(b.label)),
        [accounts, signerAddress],
    );

    useEffect(() => {
        if (!open || eligible.length === 0) return;
        setLoadingBalances(true);
        const addresses = eligible.map((a) => a.address);
        void sendMessage('get_account_balances', { addresses })
            .then((result) => {
                const mapped: Record<string, string> = {};
                for (const addr of addresses) {
                    const raw = result[addr];
                    if (raw != null) mapped[addr] = String(raw);
                }
                setBalances(mapped);
            })
            .catch((err) => {
                debug('[RelayAccountPicker]', 'fetch relay balances failed', errDetail(err));
                setBalances({});
            })
            .finally(() => setLoadingBalances(false));
    }, [open, eligible.length]);

    const relayRowInsufficient = (address: string): boolean => {
        const bal = balances[address];
        if (bal == null) return false;
        try {
            const threshold = balanceThresholdRao ? BigInt(balanceThresholdRao) : BigInt(MIN_RELAY_BALANCE_RAO);
            return BigInt(bal) < threshold;
        } catch (err) {
            debug('[RelayAccountPicker]', 'balance comparison failed', { address, error: errDetail(err) });
            return false;
        }
    };

    return (
        <BottomSheet open={open} onClose={onClose} title={i18n.t('staking:picker.selectRelayTitle')} zIndex={zIndex}>
            <div class="relay-picker-list">
                {eligible.length === 0 && (
                    <div class="u-text-sm u-color-3 u-text-center u-p-4">
                        {i18n.t('staking:picker.noRelayAccounts')}
                    </div>
                )}
                {eligible.map((acct) => {
                    const isSelected = acct.address === selectedAddress;
                    const bal = balances[acct.address];
                    const insufficient = relayRowInsufficient(acct.address);

                    return (
                        <AccountListItem
                            key={acct.address}
                            account={acct}
                            selected={isSelected}
                            disabled={insufficient}
                            hideBadges
                            onClick={() => onSelect(acct.address)}
                            trailing={
                                <div class="u-flex u-items-center u-gap-2">
                                    {loadingBalances ? (
                                        <BalanceSpinner />
                                    ) : insufficient ? (
                                        <div class="relay-picker-tooltip-hitbox">
                                            <Tooltip text={i18n.t('staking:picker.lowBalanceTooltip')} position="top">
                                                <Badge variant="warning" class="u-flex-shrink-0">
                                                    {i18n.t('staking:picker.insufficientBalance')}
                                                </Badge>
                                            </Tooltip>
                                        </div>
                                    ) : null}
                                    {!loadingBalances && bal != null ? (
                                        <span class="u-role-address u-text-xs u-color-2 u-flex-shrink-0">
                                            {raoToTaoString(BigInt(bal))} {ROOT_SUBNET.tokenName}
                                        </span>
                                    ) : null}
                                    {isSelected && <CheckIcon size={14} color="var(--accent)" />}
                                </div>
                            }
                        />
                    );
                })}
            </div>
        </BottomSheet>
    );
}
