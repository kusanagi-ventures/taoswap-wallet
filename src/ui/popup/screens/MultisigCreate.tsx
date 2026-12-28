/**
 * Popup screen: Multisig Create.
 */
import { useMemo, useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { Badge, Button, Checkbox, Identicon, Input, Tooltip } from '../../components/ui';
import { pop, push, switchTab } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { useIsMounted } from '../../lib/useIsMounted';
import { ErrorSheet } from '../../components/ErrorSheet';
import { activeAccount, pureProxySetupMultisigAddress, selectAccount, walletState } from '../../lib/store';
import { isValidSS58Address } from '../../../shared/identity';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { AddressField } from '../../components/AddressField';
import { CrossIcon, UserPlusIcon } from '../../components/icons';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function MultisigCreate() {
    const { t } = useTranslation('accounts');
    const isMounted = useIsMounted();
    const accounts = walletState.value.accounts;
    const [step, setStep] = useState<'setup' | 'preview'>('setup');
    const [signatories, setSignatories] = useState<string[]>(['', '']);
    const [threshold, setThreshold] = useState<number>(2);
    const [label, setLabel] = useState('');
    const [loading, setLoading] = useState(false);
    const [derivedAddress, setDerivedAddress] = useState<string | null>(null);
    const [withPureProxy, setWithPureProxy] = useState(false);
    const [error, setError] = useState('');

    const normalizedSignatories = useMemo(
        () => signatories.map((value) => value.trim()).filter(Boolean),
        [signatories],
    );
    const duplicateFound = new Set(normalizedSignatories).size !== normalizedSignatories.length;
    const invalidAddress = normalizedSignatories.some((address) => !isValidSS58Address(address));
    const validForPreview =
        normalizedSignatories.length >= 2 &&
        !duplicateFound &&
        !invalidAddress &&
        threshold >= 1 &&
        threshold <= normalizedSignatories.length;

    const updateSignatory = (index: number, value: string) => {
        setSignatories((prev) => prev.map((current, currentIndex) => (currentIndex === index ? value : current)));
    };

    const addSignatoryField = () => {
        if (signatories.length >= 100) return;
        setSignatories((prev) => [...prev, '']);
    };

    const removeSignatoryField = (index: number) => {
        if (signatories.length <= 2) return;
        setSignatories((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
    };

    const handlePreview = async () => {
        if (!validForPreview) return;
        setLoading(true);
        try {
            const result = await sendMessage('derive_multisig_preview', {
                signatories: normalizedSignatories,
                threshold,
            });
            setDerivedAddress(result.address);
            setStep('preview');
        } catch (err) {
            debug('[MultisigCreate]', 'derive multisig preview failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async () => {
        if (!derivedAddress) return;
        setLoading(true);
        try {
            const nextState = await sendMessage('add_multisig_account', {
                signatories: normalizedSignatories,
                threshold,
                label: label.trim() || undefined,
            });
            walletState.value = nextState;
            if (!isMounted()) return;
            if (withPureProxy) {
                pureProxySetupMultisigAddress.value = derivedAddress;
                push('multisig-proxy-setup');
            } else {
                selectAccount(derivedAddress);
                switchTab('home');
                push('multisig-details');
            }
        } catch (err) {
            debug('[MultisigCreate]', 'add multisig account failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const alreadyExists =
        step === 'preview' && derivedAddress != null && accounts.some((a) => a.address === derivedAddress);

    if (step === 'preview' && derivedAddress) {
        return (
            <div class="screen-body">
                <Header title={t('multisig.previewTitle')} onBack={() => setStep('setup')} />
                <div class="screen-content">
                    <div class="msig-preview-card">
                        <Identicon address={derivedAddress} size={36} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="option-desc">{t('multisig.derivedAddress')}</div>
                            <TruncatedAddress address={derivedAddress} class="account-address" />
                        </div>
                    </div>

                    {alreadyExists && <div class="msig-error">{t('multisig.alreadyExists')}</div>}

                    <Input
                        label={t('multisig.labelOptional')}
                        placeholder={t('multisig.labelPlaceholder', { threshold, total: normalizedSignatories.length })}
                        value={label}
                        onInput={(event) => setLabel((event.target as HTMLInputElement).value)}
                    />

                    <div class="u-flex u-items-center u-gap-2">
                        <Badge variant="multisig">
                            {threshold} of {normalizedSignatories.length}
                        </Badge>
                    </div>

                    <div class="u-text-sm u-color-3 u-role-primary">{t('multisig.signatories')}</div>
                    <div class="u-flex-col u-gap-2">
                        {normalizedSignatories.map((address) => {
                            const own = accounts.find((item) => item.address === address);
                            const isActive = address === activeAccount.value?.address;
                            return (
                                <div
                                    key={address}
                                    class={`msig-signatory-preview${isActive ? ' msig-signatory-preview--active' : ''}`}
                                >
                                    <Identicon address={address} size={28} />
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="account-label u-color-1">
                                            {own?.label ?? t('multisig.externalSignatory')}
                                        </div>
                                        <TruncatedAddress address={address} class="account-address" />
                                    </div>
                                    {isActive && <Badge variant="info">{t('multisig.activeSignatory')}</Badge>}
                                    {!isActive && own && <Badge variant="success">{t('multisig.ownSignatory')}</Badge>}
                                </div>
                            );
                        })}
                    </div>
                </div>
                <div class="screen-footer u-flex u-gap-2 ">
                    <Button variant="secondary" fullWidth onClick={() => setStep('setup')} disabled={loading}>
                        {t('common:back')}
                    </Button>
                    <Button variant="primary" fullWidth onClick={handleCreate} disabled={loading || alreadyExists}>
                        {loading ? t('multisig.saving') : t('multisig.createButton')}
                    </Button>
                </div>
                <ErrorSheet error={error} onClose={() => setError('')} />
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('multisig.createTitle')} onBack={() => pop()} />
            <div class="screen-content u-gap-4">
                <div class="u-flex-col u-gap-2">
                    <div class="u-text-sm u-color-3 u-role-primary">{t('multisig.signatories')}</div>

                    {signatories.map((value, index) => (
                        <div key={`signatory_${index}`} class="msig-signatory-row field-shell">
                            <div class="msig-signatory-num">{index + 1}</div>
                            <AddressField embedded value={value} onInput={(addr) => updateSignatory(index, addr)} />
                            {signatories.length > 2 && (
                                <button
                                    type="button"
                                    onClick={() => removeSignatoryField(index)}
                                    class="msig-signatory-remove"
                                    aria-label={t('multisig.removeSignatory')}
                                >
                                    <CrossIcon size={14} strokeWidth={2} color="currentColor" />
                                </button>
                            )}
                        </div>
                    ))}

                    <button
                        type="button"
                        onClick={addSignatoryField}
                        disabled={signatories.length >= 100}
                        class="msig-add-signatory"
                    >
                        <UserPlusIcon size={16} />
                        {t('multisig.addSignatory')}
                    </button>
                </div>

                <div class="msig-threshold-section">
                    <div class="u-flex-1 u-min-w-0">
                        <div class="font-medium u-text-sm u-mb-1 u-flex u-items-center u-gap-1">
                            {t('multisig.threshold')}
                            <Tooltip text={t('multisig.thresholdTooltip')}>
                                <span class="msig-threshold-help">?</span>
                            </Tooltip>
                        </div>
                        <div class="u-text-xs u-color-3 u-lh-normal">{t('multisig.thresholdDesc')}</div>
                    </div>
                    <div class="msig-threshold-control">
                        <button
                            type="button"
                            data-surface="control"
                            data-interactive="true"
                            class="msig-threshold-btn"
                            disabled={threshold <= 1}
                            onClick={() => setThreshold((v) => Math.max(1, v - 1))}
                        >
                            &minus;
                        </button>
                        <div class="msig-threshold-value">{threshold}</div>
                        <button
                            type="button"
                            data-surface="control"
                            data-interactive="true"
                            class="msig-threshold-btn"
                            disabled={threshold >= normalizedSignatories.length}
                            onClick={() => setThreshold((v) => Math.min(normalizedSignatories.length || 99, v + 1))}
                        >
                            +
                        </button>
                    </div>
                </div>

                {threshold === 1 && <div class="u-text-xs u-color-warning">{t('multisig.thresholdWarning')}</div>}

                <div class="u-flex-col u-gap-2">
                    <Checkbox checked={withPureProxy} onChange={setWithPureProxy} label={t('multisig.withPureProxy')} />
                    {withPureProxy && <div class="u-color-3 u-text-xs">{t('multisig.withPureProxyDesc')}</div>}
                </div>

                {duplicateFound && <div class="msig-error">{t('multisig.duplicateError')}</div>}
                {invalidAddress && normalizedSignatories.length > 0 && (
                    <div class="msig-error">{t('multisig.invalidAddressError')}</div>
                )}
            </div>
            <div class="screen-footer ">
                <Button variant="primary" fullWidth onClick={handlePreview} disabled={loading || !validForPreview}>
                    {loading ? t('multisig.preparing') : t('multisig.preview')}
                </Button>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
