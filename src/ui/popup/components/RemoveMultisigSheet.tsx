/**
 * Asks before a multisig leaves the wallet, with all it holds and controls.
 */
import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from '../../../i18n/useTranslation';
import { getLinkedPureProxies, getLinkedRegularProxies, getProxyDelegatesForReal } from '../../../domain/proxy';
import { catchDebug } from '../../../shared/logger';
import type { AccountHoldings } from '../../../shared/types';
import { AlertSheet } from '../../components/AlertSheet';
import { sendMessage } from '../../lib/api';
import { buildMultisigDeleteDescription, mayHoldFunds } from '../../lib/multisig-delete';
import { walletState } from '../../lib/store';

const UNREAD: AccountHoldings = { available: null, reserved: null, staked: null, rewards: null, lending: null };

export function RemoveMultisigSheet({
    address,
    deleting,
    onRemove,
    onTransferFunds,
    onClose,
}: {
    /** The multisig to remove, null while none is. */
    address: string | null;
    deleting: boolean;
    onRemove: () => void;
    onTransferFunds: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('accounts');
    const [holdings, setHoldings] = useState<AccountHoldings | null>(null);

    useEffect(() => {
        setHoldings(null);
        if (!address) return;
        let cancelled = false;
        const show = (read: AccountHoldings) => {
            if (!cancelled) setHoldings(read);
        };
        sendMessage('get_portfolio', { address })
            .then(show)
            .catch(catchDebug('[RemoveMultisigSheet]', 'balance check failed', () => show(UNREAD)));
        return () => {
            cancelled = true;
        };
    }, [address]);

    const { accounts, proxyRelationships } = walletState.value;
    const linkedTo = <T,>(find: (address: string, all: typeof accounts, rels: typeof proxyRelationships) => T[]) =>
        address ? find(address, accounts, proxyRelationships).length : 0;
    const funded = holdings !== null && mayHoldFunds(holdings);

    return (
        <AlertSheet
            open={address !== null}
            onClose={onClose}
            tone="warning"
            title={t('removeMultisigTitle')}
            description={
                holdings
                    ? buildMultisigDeleteDescription({
                          ...holdings,
                          pureProxyCount: linkedTo(getLinkedPureProxies),
                          proxyCount: linkedTo(getLinkedRegularProxies) + linkedTo(getProxyDelegatesForReal),
                      })
                    : t('checkingBalance')
            }
            actions={[
                {
                    label: deleting ? t('deleting') : funded ? t('removeAnyway') : t('deleteButton'),
                    variant: 'ghost-danger',
                    disabled: deleting || !holdings,
                    onClick: onRemove,
                },
                ...(funded
                    ? [{ label: t('transferFunds'), variant: 'primary' as const, onClick: onTransferFunds }]
                    : []),
                { label: t('cancel'), variant: 'secondary', onClick: onClose },
            ]}
        />
    );
}
