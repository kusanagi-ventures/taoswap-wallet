import type { TxOperationStatus } from '../../shared/types';
import { TxVerificationStatus } from './TxVerificationStatus';
/**
 * Standardized AlertSheet for Ledger/device errors.
 * Wraps AlertSheet with consistent tone, title, hint, and button logic.
 */
import { AlertSheet, type ButtonVariant } from './AlertSheet';
import { ledgerErrorTitle, ledgerErrorHint, type LedgerErrorCode } from '../../shared/ledger-errors';
import { useTranslation } from '../../i18n/useTranslation';
import { resolveTranslation } from '../../i18n/resolve-translation';

interface DeviceErrorSheetProps {
    txOperation?: TxOperationStatus | null;
    error: string;
    errorCode: LedgerErrorCode | null;
    onRetry: () => void;
    onDismiss: () => void;
    fallbackTitle?: string;
    retryLabel?: string;
    dismissLabel?: string;
    dismissVariant?: ButtonVariant;
    /** True when the signer is any device-based signer (Ledger, Vault). Determines retry button variant. */
    isDevice?: boolean;
    /** @deprecated Use isDevice. Kept as alias for backward compat. */
    isLedger?: boolean;
    dismissOnly?: boolean;
    onClose?: () => void;
}

export function DeviceErrorSheet({
    txOperation,
    error,
    errorCode,
    onRetry,
    onDismiss,
    fallbackTitle,
    retryLabel,
    dismissLabel,
    dismissVariant = 'secondary',
    isDevice,
    isLedger,
    dismissOnly = false,
    onClose,
}: DeviceErrorSheetProps) {
    const { t } = useTranslation('common');
    const verificationOnly =
        txOperation?.dispatchOutcome === 'unknown' && !!txOperation.txHash && !!txOperation.verificationContext;
    const effectiveIsDevice = isDevice ?? isLedger ?? !!errorCode;
    const effectiveIsLedger = isLedger ?? !!errorCode;
    const btnVariant = effectiveIsDevice ? (effectiveIsLedger ? 'ledger' : 'vault') : 'primary';
    const failureTitle = verificationOnly
        ? t('staking:transferUnverifiedTitle')
        : (fallbackTitle ?? t('operationFailed'));
    const dismissAction = {
        label: dismissLabel ?? t('dismiss'),
        variant: dismissVariant,
        onClick: onDismiss,
    };
    return (
        <AlertSheet
            open={Boolean(error)}
            onClose={verificationOnly ? onDismiss : (onClose ?? (dismissOnly ? onDismiss : onRetry))}
            tone={errorCode ? 'warning' : 'error'}
            title={errorCode ? ledgerErrorTitle(errorCode) : failureTitle}
            description={resolveTranslation(error)}
            hint={errorCode ? (ledgerErrorHint(errorCode) ?? undefined) : undefined}
            actions={
                dismissOnly || verificationOnly
                    ? [dismissAction]
                    : [{ label: retryLabel ?? t('tryAgain'), variant: btnVariant, onClick: onRetry }, dismissAction]
            }
        >
            <TxVerificationStatus operation={txOperation} />
        </AlertSheet>
    );
}
