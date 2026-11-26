/**
 * Reusable popup/approval UI: PasskeySetupPrompt.
 */
import { AlertSheet } from './AlertSheet';
import { useTranslation } from '../../i18n/useTranslation';

interface PasskeySetupPromptProps {
    open: boolean;
    loading: boolean;
    onEnable: () => void;
    onDismiss: () => void;
}

export function PasskeySetupPrompt({ open, loading, onEnable, onDismiss }: PasskeySetupPromptProps) {
    const { t } = useTranslation('auth');
    return (
        <AlertSheet
            open={open}
            onClose={onDismiss}
            tone="info"
            title={t('passkeySetup.title')}
            description={t('passkeySetup.description')}
            actions={[
                {
                    label: loading ? t('prf.settingUp') : t('passkeySetup.enable'),
                    variant: 'primary',
                    onClick: onEnable,
                    disabled: loading,
                },
                {
                    label: t('passkeySetup.skip'),
                    variant: 'ghost',
                    onClick: onDismiss,
                    disabled: loading,
                },
            ]}
        />
    );
}
