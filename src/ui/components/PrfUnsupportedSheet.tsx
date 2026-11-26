/**
 * Reusable popup/approval UI: PrfUnsupportedSheet.
 */
import { AlertSheet } from './AlertSheet';
import { useTranslation } from '../../i18n/useTranslation';

interface PrfUnsupportedSheetProps {
    open: boolean;
    onRetry: () => void;
    onDismiss: () => void;
    loading?: boolean;
    zIndex?: number;
}

export function PrfUnsupportedSheet({ open, onRetry, onDismiss, loading = false, zIndex }: PrfUnsupportedSheetProps) {
    const { t } = useTranslation('auth');
    return (
        <AlertSheet
            open={open}
            onClose={onDismiss}
            tone="warning"
            title={t('prf.title')}
            description={t('prf.description')}
            hint={t('prf.hint')}
            zIndex={zIndex}
            actions={[
                {
                    label: loading ? t('prf.settingUp') : t('prf.tryAgain'),
                    variant: 'primary',
                    onClick: onRetry,
                    disabled: loading,
                },
                {
                    label: t('prf.goBack'),
                    variant: 'ghost',
                    onClick: onDismiss,
                    disabled: loading,
                },
            ]}
        />
    );
}
