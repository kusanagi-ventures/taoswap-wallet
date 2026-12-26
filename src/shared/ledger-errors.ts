/**
 * Ledger error codes, classification from APDU/text, and user-facing strings.
 */
import { i18n } from '../i18n';
import { WALLET_LOCKED_ERROR } from './tx-messages';

/** Single source of truth for wire-format Ledger error code strings. */
export const LEDGER_ERROR = {
    DEVICE_BUSY: 'LEDGER_DEVICE_BUSY',
    TRANSPORT_LOCKED: 'LEDGER_TRANSPORT_LOCKED',
    DEVICE_ALREADY_OPEN: 'LEDGER_DEVICE_ALREADY_OPEN',
    APP_NOT_OPEN: 'LEDGER_APP_NOT_OPEN',
    LOCKED: 'LEDGER_LOCKED',
    METADATA_MISMATCH: 'LEDGER_METADATA_MISMATCH',
    DISCONNECTED: 'LEDGER_DISCONNECTED',
    USER_REJECTED: 'LEDGER_USER_REJECTED',
    WRONG_DEVICE: 'LEDGER_WRONG_DEVICE',
    UNKNOWN: 'LEDGER_UNKNOWN',
} as const;

/** Union of all stable `LEDGER_ERROR.*` wire codes. */
export type LedgerErrorCode = (typeof LEDGER_ERROR)[keyof typeof LEDGER_ERROR];

const LEDGER_VALID_CODES: ReadonlySet<string> = new Set(Object.values(LEDGER_ERROR));

/** All known codes (for iteration / tests). Order follows `LEDGER_ERROR` definition. */
export const LEDGER_ERROR_CODES: readonly LedgerErrorCode[] = Object.values(LEDGER_ERROR);

/** English-only fallback messages for background context where i18n is unavailable. */
export const LEDGER_ERROR_ENGLISH: Record<LedgerErrorCode, string> = {
    LEDGER_DEVICE_BUSY: 'Ledger is busy with another request. Wait a second and try again.',
    LEDGER_TRANSPORT_LOCKED:
        'Ledger transport is locked by another session. Close other wallet tabs/apps and try again.',
    LEDGER_DEVICE_ALREADY_OPEN: 'Ledger transport is already open. Retry to recover the connection.',
    LEDGER_APP_NOT_OPEN: 'Polkadot App does not seem to be open. Please open Polkadot app and try again.',
    LEDGER_LOCKED: 'Ledger is locked. Enter your PIN to unlock the device.',
    LEDGER_METADATA_MISMATCH:
        'Ledger metadata digest mismatch. Reload extension to refresh runtime metadata, then retry.',
    LEDGER_DISCONNECTED: 'Ledger device disconnected. Reconnect the device and try again.',
    LEDGER_USER_REJECTED: 'Ledger request was rejected on the device.',
    LEDGER_WRONG_DEVICE: 'Wrong Ledger device connected.',
    LEDGER_UNKNOWN: 'Ledger operation failed.',
};

type ErrorLike = {
    message?: unknown;
    errorMessage?: unknown;
    code?: unknown;
    errorCode?: unknown;
    ledgerCode?: unknown;
    returnCode?: unknown;
    statusCode?: unknown;
    opId?: unknown;
    ledgerOpId?: unknown;
    operation?: unknown;
    retryable?: unknown;
};

/** Fields for constructing a typed `LedgerError`. */
export interface LedgerErrorInit {
    code: LedgerErrorCode;
    message: string;
    opId?: string;
    operation?: string;
    retryable?: boolean;
    causeMessage?: string;
}

/** Normalized Ledger failure with stable `code` for UI and retries. */
export class LedgerError extends Error {
    readonly code: LedgerErrorCode;
    readonly opId?: string;
    readonly operation?: string;
    readonly retryable: boolean;
    readonly causeMessage?: string;

    constructor(init: LedgerErrorInit) {
        super(init.message);
        this.name = 'LedgerError';
        this.code = init.code;
        this.opId = init.opId;
        this.operation = init.operation;
        this.retryable = Boolean(init.retryable);
        this.causeMessage = init.causeMessage;
    }
}

function normalizeLedgerErrorText(error: unknown): string {
    if (!error) return '';
    if (typeof error === 'string') return error.toLowerCase();
    if (error instanceof Error) return error.message.toLowerCase();
    const candidate = error as ErrorLike;
    if (typeof candidate.message === 'string') return candidate.message.toLowerCase();
    if (typeof candidate.errorMessage === 'string') return candidate.errorMessage.toLowerCase();
    return String(error).toLowerCase();
}

function toStatusCode(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized.startsWith('0x')) {
            const parsedHex = Number.parseInt(normalized.slice(2), 16);
            return Number.isFinite(parsedHex) ? parsedHex : null;
        }
        const parsedDec = Number.parseInt(normalized, 10);
        return Number.isFinite(parsedDec) ? parsedDec : null;
    }
    return null;
}

function getStatusCode(error: unknown): number | null {
    const like = readErrorLike(error);
    if (!like) return null;
    return toStatusCode(like.returnCode) ?? toStatusCode(like.statusCode);
}

function extractErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message || 'Ledger operation failed.';
    }
    const like = readErrorLike(error);
    if (typeof like?.message === 'string' && like.message.trim()) {
        return like.message;
    }
    if (typeof like?.errorMessage === 'string' && like.errorMessage.trim()) {
        return like.errorMessage;
    }
    return 'Ledger operation failed.';
}

function normalizeCode(value: unknown): LedgerErrorCode | null {
    if (typeof value !== 'string') return null;
    return LEDGER_VALID_CODES.has(value) ? (value as LedgerErrorCode) : null;
}

function readErrorLike(error: unknown): ErrorLike | null {
    return error && typeof error === 'object' ? (error as ErrorLike) : null;
}

/** Type guard: value is a known `LEDGER_ERROR` wire code. */
export function isLedgerErrorCode(value: unknown): value is LedgerErrorCode {
    return normalizeCode(value) !== null;
}

/** Reads a stable code from an error object if present. */
export function getLedgerErrorCode(error: unknown): LedgerErrorCode | null {
    const like = readErrorLike(error);
    if (like) {
        const direct = normalizeCode(like.code);
        if (direct) return direct;
        const explicit = normalizeCode(like.errorCode);
        if (explicit) return explicit;
        const legacy = normalizeCode(like.ledgerCode);
        if (legacy) return legacy;
    }
    return null;
}

/** Correlation id for concurrent Ledger ops, if any. */
export function getLedgerErrorOpId(error: unknown): string | null {
    const like = readErrorLike(error);
    if (!like) return null;
    const direct = typeof like.opId === 'string' ? like.opId.trim() : '';
    if (direct) return direct;
    const explicit = typeof like.ledgerOpId === 'string' ? like.ledgerOpId.trim() : '';
    return explicit || null;
}

/** Maps transport/APDU/text errors to a stable `LEDGER_ERROR` code. */
export function classifyLedgerError(error: unknown): LedgerErrorCode {
    const existing = getLedgerErrorCode(error);
    if (existing) return existing;

    const statusCode = getStatusCode(error);
    if (statusCode === 0x6e00 || statusCode === 0x6d00) {
        return LEDGER_ERROR.APP_NOT_OPEN;
    }
    if (statusCode === 0x6984) {
        return LEDGER_ERROR.METADATA_MISMATCH;
    }
    if (statusCode === 0x6985) {
        return LEDGER_ERROR.USER_REJECTED;
    }
    if (statusCode === 0x6982) {
        return LEDGER_ERROR.LOCKED;
    }

    const msg = normalizeLedgerErrorText(error);
    if (!msg || msg === WALLET_LOCKED_ERROR.toLowerCase()) return LEDGER_ERROR.UNKNOWN;

    if (msg.includes('device is already open')) {
        return LEDGER_ERROR.DEVICE_ALREADY_OPEN;
    }

    if (
        msg.includes('already claimed') ||
        msg.includes('unable to claim interface') ||
        msg.includes('transport is locked') ||
        msg.includes('transport locked')
    ) {
        return LEDGER_ERROR.TRANSPORT_LOCKED;
    }

    if (msg.includes('is locked') || msg.includes('device locked') || msg === 'locked') {
        return LEDGER_ERROR.LOCKED;
    }

    if (
        msg.includes('app does not seem to be open') ||
        msg.includes('cla not supported') ||
        msg.includes('0x6e00') ||
        msg.includes('unknown status code: 28160') ||
        msg.includes('unknown status code: 27904')
    ) {
        return LEDGER_ERROR.APP_NOT_OPEN;
    }

    if (msg.includes('wrong metadata digest') || msg.includes('metadata digest')) {
        return LEDGER_ERROR.METADATA_MISMATCH;
    }

    if (
        msg.includes('disconnected') ||
        msg.includes('networkerror') ||
        msg.includes('not found') ||
        msg.includes('no authorized ledger device')
    ) {
        return LEDGER_ERROR.DISCONNECTED;
    }

    if (msg.includes('wrong ledger') || msg.includes('wrong device') || msg.includes('device mismatch')) {
        return LEDGER_ERROR.WRONG_DEVICE;
    }

    if (msg.includes('denied') || msg.includes('cancel') || msg.includes('rejected')) {
        return LEDGER_ERROR.USER_REJECTED;
    }

    if (msg.includes('busy') || msg.includes('transport status error') || msg.includes('failed to open')) {
        return LEDGER_ERROR.DEVICE_BUSY;
    }

    return LEDGER_ERROR.UNKNOWN;
}

/** Whether the user can likely fix the issue by retrying. */
export function isLedgerRetryableCode(code: LedgerErrorCode): boolean {
    return (
        code === LEDGER_ERROR.DEVICE_BUSY ||
        code === LEDGER_ERROR.TRANSPORT_LOCKED ||
        code === LEDGER_ERROR.DEVICE_ALREADY_OPEN ||
        code === LEDGER_ERROR.DISCONNECTED ||
        code === LEDGER_ERROR.LOCKED
    );
}

/** True for busy/locked transport errors. */
export function isLedgerBusyError(error: unknown): boolean {
    const code = classifyLedgerError(error);
    return (
        code === LEDGER_ERROR.DEVICE_BUSY ||
        code === LEDGER_ERROR.TRANSPORT_LOCKED ||
        code === LEDGER_ERROR.DEVICE_ALREADY_OPEN
    );
}

/** True when Polkadot app is not open on device. */
export function isLedgerAppNotOpenError(error: unknown): boolean {
    return classifyLedgerError(error) === LEDGER_ERROR.APP_NOT_OPEN;
}

/** User-facing sentence for any Ledger failure. */
export function mapLedgerError(error: unknown): string {
    const code = classifyLedgerError(error);
    const t = i18n.t.bind(i18n);

    switch (code) {
        case LEDGER_ERROR.DEVICE_BUSY:
            return t('ledger.error.busy', { ns: 'common' });
        case LEDGER_ERROR.TRANSPORT_LOCKED:
            return t('ledger.error.transportLocked', { ns: 'common' });
        case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
            return t('ledger.error.alreadyOpen', { ns: 'common' });
        case LEDGER_ERROR.APP_NOT_OPEN:
            return t('ledger.error.appNotOpen', { ns: 'common' });
        case LEDGER_ERROR.LOCKED:
            return t('ledger.error.locked', { ns: 'common' });
        case LEDGER_ERROR.METADATA_MISMATCH:
            return t('ledger.error.metadataMismatch', { ns: 'common' });
        case LEDGER_ERROR.DISCONNECTED:
            return t('ledger.error.disconnected', { ns: 'common' });
        case LEDGER_ERROR.USER_REJECTED:
            return t('ledger.error.userRejected', { ns: 'common' });
        case LEDGER_ERROR.WRONG_DEVICE:
            return extractErrorMessage(error);
        case LEDGER_ERROR.UNKNOWN:
        default:
            break;
    }

    return extractErrorMessage(error);
}

/** Short secondary hint for toasts (may be null). */
export function ledgerErrorHint(code: LedgerErrorCode | null): string | null {
    const t = i18n.t.bind(i18n);
    switch (code) {
        case LEDGER_ERROR.DEVICE_BUSY:
            return t('ledger.hint.busy', { ns: 'common' });
        case LEDGER_ERROR.TRANSPORT_LOCKED:
            return t('ledger.hint.transportLocked', { ns: 'common' });
        case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
            return t('ledger.hint.alreadyOpen', { ns: 'common' });
        case LEDGER_ERROR.APP_NOT_OPEN:
            return t('ledger.hint.appNotOpen', { ns: 'common' });
        case LEDGER_ERROR.LOCKED:
            return t('ledger.hint.locked', { ns: 'common' });
        case LEDGER_ERROR.METADATA_MISMATCH:
            return t('ledger.hint.metadataMismatch', { ns: 'common' });
        case LEDGER_ERROR.DISCONNECTED:
            return t('ledger.hint.disconnected', { ns: 'common' });
        case LEDGER_ERROR.USER_REJECTED:
            return t('ledger.hint.userRejected', { ns: 'common' });
        case LEDGER_ERROR.WRONG_DEVICE:
            return t('ledger.hint.wrongDevice', { ns: 'common' });
        case LEDGER_ERROR.UNKNOWN:
            return t('ledger.hint.unknown', { ns: 'common' });
        default:
            return null;
    }
}

/** Concise AlertSheet title per Ledger error code. */
export function ledgerErrorTitle(code: LedgerErrorCode | null): string {
    const t = i18n.t.bind(i18n);
    switch (code) {
        case LEDGER_ERROR.DEVICE_BUSY:
            return t('ledger.title.busy', { ns: 'common' });
        case LEDGER_ERROR.TRANSPORT_LOCKED:
        case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
            return t('ledger.title.transportLocked', { ns: 'common' });
        case LEDGER_ERROR.APP_NOT_OPEN:
            return t('ledger.title.appNotOpen', { ns: 'common' });
        case LEDGER_ERROR.LOCKED:
            return t('ledger.title.locked', { ns: 'common' });
        case LEDGER_ERROR.METADATA_MISMATCH:
            return t('ledger.title.metadataMismatch', { ns: 'common' });
        case LEDGER_ERROR.DISCONNECTED:
            return t('ledger.title.disconnected', { ns: 'common' });
        case LEDGER_ERROR.USER_REJECTED:
            return t('ledger.title.userRejected', { ns: 'common' });
        case LEDGER_ERROR.WRONG_DEVICE:
            return t('ledger.title.wrongDevice', { ns: 'common' });
        case LEDGER_ERROR.UNKNOWN:
        default:
            return t('ledger.title.unknown', { ns: 'common' });
    }
}

/** Primary instruction on Ledger Connect setup while waiting (!appOpen). Shared by Connect + Onboard. */
export function ledgerConnectSetupWaitMessage(errorCode: LedgerErrorCode | null): string {
    if (errorCode === LEDGER_ERROR.LOCKED) {
        return mapLedgerError({ code: LEDGER_ERROR.LOCKED });
    }
    return mapLedgerError({ code: LEDGER_ERROR.APP_NOT_OPEN });
}

/** Wraps unknown errors as `LedgerError` with mapped message when possible. */
export function toLedgerUserError(error: unknown): Error {
    const code = classifyLedgerError(error);
    if (code === LEDGER_ERROR.UNKNOWN) {
        return error instanceof Error ? error : new Error(extractErrorMessage(error));
    }

    const opId = getLedgerErrorOpId(error) ?? undefined;
    const like = readErrorLike(error);
    const operation = typeof like?.operation === 'string' ? like.operation : undefined;
    const retryable = typeof like?.retryable === 'boolean' ? like.retryable : isLedgerRetryableCode(code);
    return new LedgerError({
        code,
        opId,
        operation,
        retryable,
        causeMessage: error instanceof Error ? error.message : String(error),
        message: code === LEDGER_ERROR.WRONG_DEVICE ? extractErrorMessage(error) : LEDGER_ERROR_ENGLISH[code],
    });
}

/** Whether a failed Ledger op should leave the approval request open for retry. */
export function shouldKeepApprovalPendingOnLedgerError(error: unknown): boolean {
    const code = getLedgerErrorCode(error);
    if (!code) return false;
    if (isLedgerRetryableCode(code)) return true;
    return (
        code === LEDGER_ERROR.APP_NOT_OPEN ||
        code === LEDGER_ERROR.USER_REJECTED ||
        code === LEDGER_ERROR.METADATA_MISMATCH
    );
}

/** Whether any device-signer error should leave the approval request open for retry. */
export function shouldKeepApprovalPendingOnDeviceError(error: unknown): boolean {
    if (shouldKeepApprovalPendingOnLedgerError(error)) return true;
    if (error && typeof error === 'object' && (error as { name?: string }).name === 'QrSigningCancelledError')
        return true;
    return false;
}
