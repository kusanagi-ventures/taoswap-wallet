/**
 * Inline transaction progress indicator with progress bar.
 * Blocks interaction via a transparent full-screen overlay while
 * displaying only the current status and a filling progress bar.
 */
import { useState, useEffect } from 'preact/hooks';
import type { TxOperationStatus } from '../../shared/types';
import { isTerminalTxOperationPhase } from '../../shared/types';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { Spinner } from './ui';
import { TxVerificationStatus } from './TxVerificationStatus';
import { walletState } from '../lib/store';

interface TxProgressInlineProps {
    txOperation: TxOperationStatus | null;
    onVerified?: (operation: TxOperationStatus) => void;
    isBlocking?: boolean;
}

export function TxProgressInline({ txOperation, onVerified, isBlocking = true }: TxProgressInlineProps) {
    const showCountdown = walletState.value.showTxCountdown;
    const deadlineAt = txOperation?.deadlineAt;

    const [now, setNow] = useState(Date.now);

    useEffect(() => {
        if (!showCountdown || !deadlineAt) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [showCountdown, deadlineAt]);

    if (!txOperation) return null;
    if (isTerminalTxOperationPhase(txOperation.phase))
        return <TxVerificationStatus operation={txOperation} onVerified={onVerified} />;

    const currentMessage = txOperation.message;
    if (currentMessage == null) return null;

    const totalSteps = txOperation.totalSteps ?? 0;
    const stepsDone = txOperation.stepsDone ?? 0;
    const progressPct = totalSteps > 0 ? Math.min(100, Math.round((stepsDone / totalSteps) * 100)) : 0;

    const countdownSec = showCountdown && deadlineAt ? Math.max(0, Math.ceil((deadlineAt - now) / 1000)) : null;

    return (
        <>
            {isBlocking && <div class="tx-progress-blocker" aria-hidden="true" />}
            <div
                class="tx-progress-content u-flex-col u-gap-1"
                role="group"
                aria-live="polite"
                aria-label="Transaction progress"
            >
                <div class="u-flex u-items-center u-gap-2 u-text-base">
                    <Spinner size={16} />
                    <span class="u-color-2">{resolveTranslation(currentMessage)}</span>
                    {countdownSec != null && (
                        <span class="u-color-3 u-role-address u-text-sm u-ml-auto">{countdownSec}s</span>
                    )}
                </div>
                {totalSteps > 0 && (
                    <div class="tx-progress-track u-mt-2">
                        <div class="tx-progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                )}
            </div>
        </>
    );
}
