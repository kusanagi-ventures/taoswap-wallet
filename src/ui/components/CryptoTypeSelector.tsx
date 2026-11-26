import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { BottomSheet } from './BottomSheet';
import { Button } from './ui';
import { CheckIcon, ChevronDownIcon } from './icons';
import {
    CRYPTO_PROFILES,
    isCryptoProfile,
    isPostQuantumProfile,
    type CryptoProfile,
} from '../../domain/subtensor-crypto/types';
import { CRYPTO_TYPE_OPTIONS, DEFAULT_CRYPTO_TYPE } from '../../shared/constants';
import type { AccountType } from '../../shared/types';
import { useTranslation } from '../../i18n/useTranslation';
import { useAvailableCryptoProfiles } from '../lib/useAvailableCryptoProfiles';

const CLASSIC_TYPES: readonly AccountType[] = CRYPTO_TYPE_OPTIONS.map((option) => option.value);
const PROFILES = Object.keys(CRYPTO_PROFILES) as CryptoProfile[];

const PROFILE_NAMES: Record<CryptoProfile, string> = {
    'sr25519-hashed': 'sr25519',
    'ed25519-hashed': 'ed25519',
    'mldsa65-rotating': 'ML-DSA-65',
    'mldsa65-fixed': 'ML-DSA-65',
    'falcon512-fixed': 'Falcon-512',
    'falcon512-rotating': 'Falcon-512',
    'falcon1024-fixed': 'Falcon-1024',
    'falcon1024-rotating': 'Falcon-1024',
};

interface CryptoTypeSelectorProps {
    value: AccountType;
    onChange: (v: AccountType) => void;
    disabled?: boolean;
}

export function CryptoTypeSelector({ value, onChange, disabled }: CryptoTypeSelectorProps) {
    const { t } = useTranslation('accounts');
    const [open, setOpen] = useState(false);
    const id = useId();
    const selectedRef = useRef<HTMLDivElement>(null);
    const available = useAvailableCryptoProfiles();
    const keyTypes = useMemo(
        () =>
            available
                ? [...CLASSIC_TYPES, ...PROFILES.filter((profile) => available.includes(profile))]
                : CLASSIC_TYPES,
        [available],
    );

    useEffect(() => {
        if (available && isCryptoProfile(value) && !available.includes(value)) onChange(DEFAULT_CRYPTO_TYPE);
    }, [available, value, onChange]);

    useEffect(() => {
        if (!open) return;
        const frame = requestAnimationFrame(() => {
            selectedRef.current?.querySelector('button')?.focus({ preventScroll: true });
            selectedRef.current?.scrollIntoView({ block: 'nearest' });
        });
        return () => cancelAnimationFrame(frame);
    }, [open]);

    const labelFor = (type: AccountType): string => {
        if (!isCryptoProfile(type)) return type;
        const variant = isPostQuantumProfile(type) ? CRYPTO_PROFILES[type].mode : 'hashed';
        return `${PROFILE_NAMES[type]} · ${t(`keyTypes.${variant}`)}`;
    };

    return (
        <div class="u-flex-col u-gap-1">
            <div class="form-label" id={`${id}-label`}>
                {t('ledger.details.keyType')}
            </div>
            <Button
                variant="primary"
                fullWidth
                disabled={disabled}
                aria-labelledby={`${id}-label ${id}-value`}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-controls={`${id}-sheet`}
                onClick={() => setOpen(true)}
            >
                <span class="u-flex-1 u-min-w-0 u-break-word u-text-left" id={`${id}-value`}>
                    {labelFor(value)}
                </span>
                <ChevronDownIcon size={16} class="u-flex-shrink-0" />
            </Button>
            <BottomSheet
                id={`${id}-sheet`}
                open={open}
                onClose={() => setOpen(false)}
                title={t('ledger.details.keyType')}
                closeLabel={t('common:close')}
            >
                <div class="u-flex-col u-gap-2" role="group" aria-label={t('ledger.details.keyType')}>
                    {keyTypes.map((type) => (
                        <div key={type} ref={type === value ? selectedRef : undefined}>
                            <Button
                                variant={type === value ? 'primary' : 'secondary'}
                                fullWidth
                                aria-pressed={type === value}
                                onClick={() => {
                                    if (type !== value) onChange(type);
                                    setOpen(false);
                                }}
                                disabled={disabled}
                            >
                                <span class="u-flex-1 u-min-w-0 u-break-word u-text-left">{labelFor(type)}</span>
                                {type === value && <CheckIcon size={18} color="currentColor" class="u-flex-shrink-0" />}
                            </Button>
                        </div>
                    ))}
                </div>
            </BottomSheet>
        </div>
    );
}
