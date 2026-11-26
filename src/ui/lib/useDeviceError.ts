/**
 * Shared hook for Ledger/device error state management and classification.
 */
import { useState, useCallback } from 'preact/hooks';
import { classifyLedgerError, mapLedgerError, LEDGER_ERROR, type LedgerErrorCode } from '../../shared/ledger-errors';
import { CHAIN_ERROR_PREFIX } from '../../shared/constants';
import { i18n } from '../../i18n';

export function useDeviceError() {
    const [error, setError] = useState('');
    const [errorCode, setErrorCode] = useState<LedgerErrorCode | null>(null);

    const setDeviceError = useCallback((errorOrMsg: unknown, isLedgerSigner?: boolean): LedgerErrorCode | null => {
        const objectI18nKey =
            errorOrMsg && typeof errorOrMsg === 'object' ? (errorOrMsg as { i18nKey?: string }).i18nKey : undefined;
        const message = errorOrMsg instanceof Error ? errorOrMsg.message : errorOrMsg;
        const stringI18nKey = typeof message === 'string' && i18n.exists(message) ? message : undefined;
        const i18nKey = objectI18nKey ?? stringI18nKey;
        let msg = i18nKey
            ? i18n.t(i18nKey)
            : typeof errorOrMsg === 'string'
              ? errorOrMsg
              : errorOrMsg instanceof Error
                ? errorOrMsg.message
                : String(errorOrMsg);
        let code: LedgerErrorCode | null = null;
        if (isLedgerSigner) {
            const isNonDeviceError = Boolean(i18nKey) || msg.startsWith(CHAIN_ERROR_PREFIX);
            code = isNonDeviceError
                ? null
                : classifyLedgerError(typeof errorOrMsg === 'string' ? { message: msg } : errorOrMsg);
            if (code && code !== LEDGER_ERROR.UNKNOWN) {
                msg = mapLedgerError({ code });
            }
            setErrorCode(code);
        } else {
            setErrorCode(null);
        }
        setError(msg);
        return code;
    }, []);

    const clearDeviceError = useCallback(() => {
        setError('');
        setErrorCode(null);
    }, []);

    const clearDeviceCode = useCallback(() => {
        setErrorCode(null);
    }, []);

    return { error, errorCode, setDeviceError, clearDeviceError, clearDeviceCode } as const;
}
