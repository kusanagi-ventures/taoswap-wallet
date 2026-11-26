/**
 * Orchestrates the QR signing flow: display payload → inline scan → submit.
 *
 * Steps:
 *   1. "display"      — show the UOS payload as a QR code for the user to scan with Vault.
 *   2. "scan-inline"  — open the camera inline to scan the signed QR response.
 *   3. "submitting"   — signature parsed, sending to background.
 *   4. "scan-error"   — signature parse/submit failed, offer retry.
 *   5. "scan-opened"  — camera failed, auth tab opened; user can retry or re-authorize.
 *
 * On camera error the component automatically opens the camera authorization tab
 * (same origin permission grant) and transitions to scan-opened.
 */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { QrPayloadDisplay, QR_SIZE } from './QrPayloadDisplay';
import { QrScanner } from './QrScanner';
import { processScannedSignature } from './qr-signature-parser';
import { Button, Spinner } from './ui';
import { VaultV7Toggle } from './VaultV7Toggle';
import { openCameraAuth } from '../lib/vault-scan';
import { useTranslation } from '../../i18n/useTranslation';
import { error as logError } from '../../shared/logger';

type FlowStep = 'display' | 'scan-inline' | 'submitting' | 'scan-error' | 'scan-opened';

interface QrSigningFlowProps {
    /** Hex-encoded UOS payload to show as QR code. */
    uosPayloadHex: string;
    /** Background signing session ID (used to submit the signature). */
    requestId: string;
    onCancel: () => void;
    onBack: () => void;
    onRegeneratePayload?: (isV7: boolean) => Promise<void>;
    /** Optional context message shown below the instruction (e.g. "Step 1/2: ..."). */
    statusMessage?: string;
}

export function QrSigningFlow({
    uosPayloadHex,
    requestId,
    onCancel,
    onBack,
    onRegeneratePayload,
    statusMessage,
}: QrSigningFlowProps) {
    const { t } = useTranslation('accounts');
    const [step, setStep] = useState<FlowStep>('display');
    const [errorMsg, setErrorMsg] = useState('');
    const processingRef = useRef(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        requestAnimationFrame(() => {
            containerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        });
    }, []);

    const handleScan = useCallback(
        async (data: string) => {
            if (processingRef.current) return;
            processingRef.current = true;

            try {
                setStep('submitting');
                await processScannedSignature(data, requestId);
            } catch (err) {
                logError('[qr-signing-flow]', err);
                setErrorMsg(err instanceof Error ? err.message : 'Failed to process signature.');
                setStep('scan-error');
                processingRef.current = false;
            }
        },
        [requestId],
    );

    const handleCameraError = useCallback(() => {
        void openCameraAuth();
        setStep('scan-opened');
    }, []);

    if (step === 'display') {
        return (
            <div ref={containerRef} class="u-flex-col u-items-center u-gap-4">
                <p class="u-text-sm u-color-2 u-text-center">{t('qr.scanInstruction')}</p>
                {statusMessage && <p class="u-type-caption u-color-3 u-text-center">{statusMessage}</p>}
                <QrPayloadDisplay uosPayloadHex={uosPayloadHex} />
                <VaultV7Toggle onChange={(v7) => onRegeneratePayload?.(v7)} />
                <div class="u-flex u-gap-2 u-w-full">
                    <Button class="u-flex-1" variant="secondary" onClick={onBack}>
                        {t('common:back')}
                    </Button>
                    <Button class="u-flex-1" variant="vault" onClick={() => setStep('scan-inline')}>
                        {t('qr.scanSigned')}
                    </Button>
                </div>
            </div>
        );
    }

    if (step === 'scan-inline') {
        return (
            <div class="u-flex-col u-items-center u-gap-3">
                <p class="u-text-sm u-color-2 u-text-center">{t('qr.scanSignedInstruction')}</p>
                <QrScanner
                    onScan={(data) => void handleScan(data)}
                    onError={handleCameraError}
                    width={QR_SIZE}
                    height={QR_SIZE}
                    active
                />
                <div class="u-flex-col u-gap-2 u-w-full">
                    <Button fullWidth variant="secondary" onClick={onCancel}>
                        {t('qr.cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    if (step === 'submitting') {
        return (
            <div class="u-flex-col u-items-center u-justify-center u-gap-3" style={{ minHeight: QR_SIZE }}>
                <Spinner size={28} />
                <p class="u-text-sm u-color-2">{t('qr.submitting')}</p>
            </div>
        );
    }

    if (step === 'scan-error') {
        return (
            <div class="u-flex-col u-items-center u-gap-3">
                <div class="inline-danger u-text-center">{errorMsg}</div>
                <div class="u-flex-col u-gap-2 u-w-full">
                    <Button
                        fullWidth
                        variant="vault"
                        onClick={() => {
                            setErrorMsg('');
                            processingRef.current = false;
                            setStep('scan-inline');
                        }}
                    >
                        {t('qr.tryAgain')}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={onCancel}>
                        {t('qr.cancel')}
                    </Button>
                </div>
            </div>
        );
    }

    // step === 'scan-opened' — camera auth tab opened
    return (
        <div class="u-flex-col u-items-center u-gap-3">
            <p class="u-text-sm u-color-2 u-text-center">{t('qr.cameraAuthRequired')}</p>
            <div class="u-flex-col u-gap-2 u-w-full">
                <Button fullWidth variant="vault" onClick={() => setStep('scan-inline')}>
                    {t('qr.tryAgain')}
                </Button>
                <Button fullWidth variant="secondary" onClick={() => void openCameraAuth()}>
                    {t('qr.authorizeCamera')}
                </Button>
                <Button fullWidth variant="secondary" onClick={onCancel}>
                    {t('qr.cancel')}
                </Button>
            </div>
        </div>
    );
}
