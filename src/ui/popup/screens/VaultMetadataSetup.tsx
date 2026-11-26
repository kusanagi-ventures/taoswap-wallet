/**
 * Popup screen: generate chain specs and metadata QR codes for Polkadot Vault.
 * Allows the user to add/update the current Bittensor network in their Vault device.
 */
import { useState, useEffect } from 'preact/hooks';
import { pop } from '../../lib/navigate';
import { sendMessage } from '../../lib/api';
import { Header } from '../../components/Header';
import { Button } from '../../components/ui';
import { QrPayloadDisplay } from '../../components/QrPayloadDisplay';
import { VaultIcon } from '../../components/icons';
import { ErrorSheet } from '../../components/ErrorSheet';
import type { GenerateVaultMetadataResult } from '../../../shared/messages';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { walletState } from '../../lib/store';
import { isVaultV7Enabled } from '../../../shared/vault-settings';
import { VaultV7Toggle } from '../../components/VaultV7Toggle';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

const METADATA_PORTAL_URL = 'https://metadata.opentensor.ai/';

type Step = 'loading' | 'specs' | 'metadata' | 'done';

export function VaultMetadataSetup() {
    const { t } = useTranslation('accounts');
    const [step, setStep] = useState<Step>('loading');
    const [data, setData] = useState<GenerateVaultMetadataResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [v7Enabled, setV7Enabled] = useState(true);

    useEffect(() => {
        void isVaultV7Enabled().then(setV7Enabled);
    }, []);

    const genesisHash = walletState.value.network?.genesisHash;
    const isMainnet = genesisHash === FINNEY_GENESIS_HASH;

    const fetchMetadata = async () => {
        setStep('loading');
        setError(null);
        setLoading(true);
        try {
            const result = await sendMessage('generate_vault_metadata');
            setData(result);
            setStep('specs');
        } catch (err) {
            debug('[VaultMetadata]', 'generate vault metadata failed', errDetail(err));
            setError((err as Error).message);
            setStep('loading');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void fetchMetadata();
    }, []);

    return (
        <div class="screen-body">
            <Header title={t('vaultSetup.title')} />

            {error && <ErrorSheet error={error} onClose={() => setError(null)} />}

            <div class="screen-content u-flex-col u-items-center u-gap-4 u-text-center">
                {step === 'loading' && (
                    <div class="u-flex-col u-items-center u-justify-center u-flex-1 u-gap-3">
                        <div
                            class="u-flex u-items-center u-justify-center u-r-md"
                            style={{
                                width: '56px',
                                height: '56px',
                                background: 'var(--vault-soft)',
                                color: 'var(--vault-text)',
                            }}
                        >
                            <VaultIcon size={28} />
                        </div>
                        {loading ? (
                            <p class="u-text-sm u-color-3">{t('vaultSetup.fetchingMetadata')}</p>
                        ) : (
                            <Button fullWidth variant="vault" onClick={() => void fetchMetadata()}>
                                {t('vaultSetup.retry')}
                            </Button>
                        )}
                    </div>
                )}

                {step === 'specs' && data && (
                    <>
                        <StepHeader
                            t={t}
                            stepNum={v7Enabled ? undefined : 1}
                            title={t('vaultSetup.addChainSpecs')}
                            subtitle={t('vaultSetup.scanChainSpecs', { chainName: data.chainName })}
                        />
                        <QrPayloadDisplay uosPayloadHex={data.specsPayloadHex} />
                        {!v7Enabled && (
                            <p class="u-text-xs u-color-3" style={{ fontStyle: 'italic' }}>
                                {t('vaultSetup.skipMetadata')}
                            </p>
                        )}
                        <VaultV7Toggle onChange={setV7Enabled} />
                    </>
                )}

                {step === 'metadata' && data && (
                    <>
                        <StepHeader
                            t={t}
                            stepNum={2}
                            title={t('vaultSetup.loadMetadata')}
                            subtitle={t('vaultSetup.scanMetadata', { version: data.metadataVersion })}
                        />
                        <QrPayloadDisplay uosPayloadHex={data.metadataPayloadHex} frameIntervalMs={67} />
                    </>
                )}

                {step === 'done' && (
                    <div class="u-flex-col u-items-center u-justify-center u-flex-1 u-gap-3">
                        <div
                            class="u-flex u-items-center u-justify-center u-r-md"
                            style={{
                                width: '56px',
                                height: '56px',
                                background: 'var(--vault-soft)',
                                color: 'var(--vault-text)',
                            }}
                        >
                            <VaultIcon size={28} />
                        </div>
                        <p class="u-text-base u-role-display u-color-1">{t('vaultSetup.complete')}</p>
                        <p class="u-text-sm u-color-2">
                            {t('vaultSetup.completeDesc', { chainName: data?.chainName ?? 'network' })}
                        </p>
                    </div>
                )}

                {isMainnet && step !== 'done' && (
                    <a
                        href={METADATA_PORTAL_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="u-text-xs u-color-3 u-link"
                    >
                        {t('vaultSetup.portalLink')}
                    </a>
                )}
            </div>

            <div class="screen-footer u-flex-col u-gap-3">
                {step === 'specs' &&
                    (v7Enabled ? (
                        <Button fullWidth variant="vault" onClick={() => setStep('done')}>
                            {t('vaultSetup.done')}
                        </Button>
                    ) : (
                        <Button fullWidth variant="vault" onClick={() => setStep('metadata')}>
                            {t('vaultSetup.loadNetworkMetadata')}
                        </Button>
                    ))}
                {step === 'metadata' && (
                    <Button fullWidth variant="vault" onClick={() => setStep('done')}>
                        {t('vaultSetup.done')}
                    </Button>
                )}
                {step === 'done' && (
                    <Button fullWidth variant="vault" onClick={() => pop()}>
                        {t('common:close')}
                    </Button>
                )}
                {(step === 'specs' || step === 'metadata') && (
                    <Button fullWidth variant="secondary" onClick={() => pop()}>
                        {t('vaultSetup.cancel')}
                    </Button>
                )}
            </div>
        </div>
    );
}

function StepHeader({
    t,
    stepNum,
    title,
    subtitle,
}: {
    t: (key: string, options?: Record<string, unknown>) => string;
    stepNum?: number;
    title: string;
    subtitle: string;
}) {
    return (
        <div class="u-flex-col u-items-center u-gap-1">
            {stepNum != null && <span class="u-text-xs u-color-3">{t('vaultSetup.stepOf', { step: stepNum })}</span>}
            <h3 class="u-text-base u-role-display u-color-1">{title}</h3>
            <p class="u-text-sm u-color-2">{subtitle}</p>
        </div>
    );
}
