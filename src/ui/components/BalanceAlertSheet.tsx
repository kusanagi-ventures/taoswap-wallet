/**
 * Reusable popup/approval UI: BalanceAlertSheet.
 */
import { AlertSheet } from './AlertSheet';
import { raoToTaoString } from '../../shared/utils';
import { sendTaoPrefilledRecipient } from '../lib/store';
import { push } from '../lib/navigate';
import { useTranslation } from '../../i18n/useTranslation';

interface BalanceAlertSheetProps {
    open: boolean;
    balanceRao: string | null;
    requiredRao?: bigint;
    accountLabel: string;
    recipientAddress: string;
    onBack: () => void;
    insufficientMessage?: string;
}

export function BalanceAlertSheet({
    open,
    balanceRao,
    requiredRao,
    accountLabel,
    recipientAddress,
    onBack,
    insufficientMessage,
}: BalanceAlertSheetProps) {
    const { t } = useTranslation('common');
    if (!open) return null;

    if (balanceRao === null) {
        return (
            <AlertSheet
                open={open}
                onClose={onBack}
                tone="error"
                title={t('balance.unavailableTitle')}
                description={t('balance.unavailableDesc', { account: accountLabel })}
                actions={[{ label: t('back'), variant: 'secondary', onClick: onBack }]}
            />
        );
    }

    const balance = BigInt(balanceRao);
    const message =
        insufficientMessage ??
        t('balance.insufficientDesc', {
            account: accountLabel,
            balance: raoToTaoString(balance),
            required: raoToTaoString(requiredRao!),
        });

    return (
        <AlertSheet
            open={open}
            onClose={onBack}
            tone="error"
            title={t('balance.insufficientTitle')}
            description={message}
            actions={[
                {
                    label: t('balance.sendTo', { account: accountLabel }),
                    variant: 'primary',
                    onClick: () => {
                        sendTaoPrefilledRecipient.value = recipientAddress;
                        push('send');
                    },
                },
                { label: t('back'), variant: 'secondary', onClick: onBack },
            ]}
        />
    );
}
