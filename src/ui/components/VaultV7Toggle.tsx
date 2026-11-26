import { useState, useEffect } from 'preact/hooks';
import { ToggleSwitch } from './ToggleSwitch';
import { Tooltip } from './ui';
import { HelpCircleIcon } from './icons';
import { isVaultV7Enabled, setVaultV7Enabled } from '../../shared/vault-settings';
import { useTranslation } from '../../i18n/useTranslation';
import { debug, errDetail } from '../../shared/logger';

interface VaultV7ToggleProps {
    onChange?: (enabled: boolean) => void;
}

export function VaultV7Toggle({ onChange }: VaultV7ToggleProps) {
    const { t } = useTranslation('accounts');
    const [enabled, setEnabled] = useState(true);

    useEffect(() => {
        void isVaultV7Enabled().then(setEnabled);
    }, []);

    const handleChange = async (next: boolean) => {
        const prev = enabled;
        setEnabled(next);
        try {
            await setVaultV7Enabled(next);
            onChange?.(next);
        } catch (err) {
            debug('[VaultV7Toggle]', 'Save failed, reverting', errDetail(err));
            setEnabled(prev);
        }
    };

    return (
        <button
            role="switch"
            aria-checked={enabled}
            onClick={() => void handleChange(!enabled)}
            class="u-flex u-items-center u-justify-between u-cursor-pointer u-w-full"
            style={{ background: 'none', border: 'none', padding: 'var(--sp-1) 0' }}
        >
            <span class="u-text-sm u-color-2 u-flex u-items-center u-gap-1">
                {t('vaultV7Label')}
                <Tooltip text={t('vaultV7Tooltip')} position="top" maxWidth="260px">
                    <HelpCircleIcon size={14} color="var(--text-3)" />
                </Tooltip>
            </span>
            <ToggleSwitch checked={enabled} />
        </button>
    );
}
