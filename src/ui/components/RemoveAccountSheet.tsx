import { AlertSheet } from './AlertSheet';
import { useTranslation } from '../../i18n/useTranslation';
import { walletState } from '../lib/store';

export interface RemoveAccountSheetProps {
    open: boolean;
    onClose: () => void;
    deleting: boolean;
    onConfirm: () => void;
}

export function RemoveAccountSheet({ open, onClose, deleting, onConfirm }: RemoveAccountSheetProps) {
    const { t } = useTranslation('accounts');
    const isLastAccount = walletState.value.accounts.length === 1;

    return (
        <AlertSheet
            open={open}
            onClose={onClose}
            tone="warning"
            title={t('menu.removeFromWallet')}
            description={isLastAccount ? t('removeLastAccountWarning') : t('removeConfirm')}
            actions={[
                {
                    label: deleting ? t('deleting') : t('deleteButton'),
                    variant: 'ghost-danger',
                    disabled: deleting,
                    onClick: onConfirm,
                },
                { label: t('cancel'), variant: 'secondary', onClick: onClose },
            ]}
        />
    );
}
