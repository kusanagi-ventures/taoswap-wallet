/**
 * Reusable popup/approval UI: PrfUnsupportedSheet.
 */
import { AlertSheet } from './AlertSheet';
import { useTranslation } from '../../i18n/useTranslation';
import { isMac, passkeyPlaces } from '../lib/passkey-places';

interface PrfUnsupportedSheetProps {
    open: boolean;
    onRetry: () => void;
    onDismiss: () => void;
    loading?: boolean;
    /** Security keys are not taken where it is shown. */
    deviceOnly?: boolean;
    zIndex?: number;
}

export function PrfUnsupportedSheet({
    open,
    onRetry,
    onDismiss,
    loading = false,
    deviceOnly = false,
    zIndex,
}: PrfUnsupportedSheetProps) {
    const { t } = useTranslation('auth');
    const places = [...passkeyPlaces(), ...(deviceOnly ? [] : [t('method.securityKey')])].join(', ');
    return (
        <AlertSheet
            open={open}
            onClose={onDismiss}
            tone="warning"
            title={t('prf.title')}
            description={t('prf.description', { places })}
            hint={isMac() ? t('prf.hint') : undefined}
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
