/**
 * Reusable popup/approval UI: PasskeySetupPrompt.
 */
import { AlertSheet } from './AlertSheet';
import { useTranslation } from '../../i18n/useTranslation';
import { passkeyMethodName } from '../../shared/constants';

interface PasskeySetupPromptProps {
    open: boolean;
    loading: boolean;
    error?: string;
    onEnable: () => void;
    onDismiss: () => void;
}

export function PasskeySetupPrompt({ open, loading, error, onEnable, onDismiss }: PasskeySetupPromptProps) {
    const { t } = useTranslation('auth');
    const method = passkeyMethodName();
    return (
        <AlertSheet
            open={open}
            onClose={onDismiss}
            tone="info"
            title={t('passkeySetup.title', { method })}
            description={t('passkeySetup.description', { method })}
            hint={t('passkeySetup.hint')}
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
        >
            {error && <div class="u-text-xs u-color-danger u-text-center">{error}</div>}
        </AlertSheet>
    );
}
