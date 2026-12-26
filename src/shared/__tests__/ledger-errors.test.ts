/**
 * Unit tests for ledger-errors (src/shared/__tests__/ledger-errors.test.ts).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import {
    classifyLedgerError,
    isLedgerRetryableCode,
    isLedgerBusyError,
    isLedgerAppNotOpenError,
    mapLedgerError,
    toLedgerUserError,
    getLedgerErrorCode,
    getLedgerErrorOpId,
    isLedgerErrorCode,
    LedgerError,
    LEDGER_ERROR,
    LEDGER_ERROR_CODES,
    LEDGER_ERROR_ENGLISH,
    ledgerErrorTitle,
    type LedgerErrorCode,
} from '../ledger-errors';
import { WALLET_LOCKED_ERROR } from '../tx-messages';

/** Regression: canonical wire strings must not change silently. */
const LEGACY_LEDGER_ERROR_CODES_SORTED: LedgerErrorCode[] = [
    'LEDGER_APP_NOT_OPEN',
    'LEDGER_DEVICE_ALREADY_OPEN',
    'LEDGER_DEVICE_BUSY',
    'LEDGER_DISCONNECTED',
    'LEDGER_LOCKED',
    'LEDGER_METADATA_MISMATCH',
    'LEDGER_TRANSPORT_LOCKED',
    'LEDGER_UNKNOWN',
    'LEDGER_USER_REJECTED',
    'LEDGER_WRONG_DEVICE',
];

describe('LEDGER_ERROR (SSOT)', () => {
    it('values match the legacy code set exactly', () => {
        const fromObject = [...Object.values(LEDGER_ERROR)].sort();
        expect(fromObject).toEqual([...LEGACY_LEDGER_ERROR_CODES_SORTED]);
    });

    it('LEDGER_ERROR_CODES iterates the same set', () => {
        const fromArray = [...LEDGER_ERROR_CODES].sort();
        expect(fromArray).toEqual([...LEGACY_LEDGER_ERROR_CODES_SORTED]);
    });
});

describe('LEDGER_ERROR_ENGLISH', () => {
    it('has a non-empty entry for every LEDGER_ERROR code', () => {
        for (const code of LEDGER_ERROR_CODES) {
            expect(LEDGER_ERROR_ENGLISH[code]).toBeDefined();
            expect(LEDGER_ERROR_ENGLISH[code].length).toBeGreaterThan(0);
        }
    });
});

describe('classifyLedgerError', () => {
    describe('from explicit error code property', () => {
        it.each<[string, LedgerErrorCode]>([
            [LEDGER_ERROR.DEVICE_BUSY, LEDGER_ERROR.DEVICE_BUSY],
            [LEDGER_ERROR.TRANSPORT_LOCKED, LEDGER_ERROR.TRANSPORT_LOCKED],
            [LEDGER_ERROR.DEVICE_ALREADY_OPEN, LEDGER_ERROR.DEVICE_ALREADY_OPEN],
            [LEDGER_ERROR.APP_NOT_OPEN, LEDGER_ERROR.APP_NOT_OPEN],
            [LEDGER_ERROR.METADATA_MISMATCH, LEDGER_ERROR.METADATA_MISMATCH],
            [LEDGER_ERROR.DISCONNECTED, LEDGER_ERROR.DISCONNECTED],
            [LEDGER_ERROR.USER_REJECTED, LEDGER_ERROR.USER_REJECTED],
            [LEDGER_ERROR.WRONG_DEVICE, LEDGER_ERROR.WRONG_DEVICE],
            [LEDGER_ERROR.UNKNOWN, LEDGER_ERROR.UNKNOWN],
        ])('{ code: "%s" } → %s', (code, expected) => {
            expect(classifyLedgerError({ code })).toBe(expected);
        });

        it('reads errorCode when code is absent', () => {
            expect(classifyLedgerError({ errorCode: LEDGER_ERROR.DISCONNECTED })).toBe(LEDGER_ERROR.DISCONNECTED);
        });

        it('reads ledgerCode as legacy fallback', () => {
            expect(classifyLedgerError({ ledgerCode: LEDGER_ERROR.USER_REJECTED })).toBe(LEDGER_ERROR.USER_REJECTED);
        });

        it('prefers code over errorCode', () => {
            expect(
                classifyLedgerError({
                    code: LEDGER_ERROR.DEVICE_BUSY,
                    errorCode: LEDGER_ERROR.USER_REJECTED,
                }),
            ).toBe(LEDGER_ERROR.DEVICE_BUSY);
        });
    });

    describe('from numeric statusCode', () => {
        it.each([
            [0x6e00, LEDGER_ERROR.APP_NOT_OPEN],
            [28160, LEDGER_ERROR.APP_NOT_OPEN],
            [0x6d00, LEDGER_ERROR.APP_NOT_OPEN],
            [27904, LEDGER_ERROR.APP_NOT_OPEN],
            [0x6984, LEDGER_ERROR.METADATA_MISMATCH],
            [27012, LEDGER_ERROR.METADATA_MISMATCH],
            [0x6985, LEDGER_ERROR.USER_REJECTED],
            [27013, LEDGER_ERROR.USER_REJECTED],
            [0x6982, LEDGER_ERROR.LOCKED],
            [27010, LEDGER_ERROR.LOCKED],
        ] as [number, LedgerErrorCode][])('statusCode %s → %s', (statusCode, expected) => {
            expect(classifyLedgerError({ statusCode })).toBe(expected);
        });

        it('reads returnCode before statusCode', () => {
            expect(classifyLedgerError({ returnCode: 0x6e00, statusCode: 0x6985 })).toBe(LEDGER_ERROR.APP_NOT_OPEN);
        });

        it('parses hex string statusCode "0x6e00"', () => {
            expect(classifyLedgerError({ statusCode: '0x6e00' })).toBe(LEDGER_ERROR.APP_NOT_OPEN);
        });

        it('parses decimal string statusCode "28160"', () => {
            expect(classifyLedgerError({ statusCode: '28160' })).toBe(LEDGER_ERROR.APP_NOT_OPEN);
        });
    });

    describe('from message text', () => {
        it.each([
            ['device is already open', LEDGER_ERROR.DEVICE_ALREADY_OPEN],
            ['already claimed', LEDGER_ERROR.TRANSPORT_LOCKED],
            ['unable to claim interface', LEDGER_ERROR.TRANSPORT_LOCKED],
            ['transport locked', LEDGER_ERROR.TRANSPORT_LOCKED],
            [
                'Ledger transport is locked by another session. Close other wallet tabs/apps and try again.',
                LEDGER_ERROR.TRANSPORT_LOCKED,
            ],
            ['device is locked', LEDGER_ERROR.LOCKED],
            ['app does not seem to be open', LEDGER_ERROR.APP_NOT_OPEN],
            ['cla not supported', LEDGER_ERROR.APP_NOT_OPEN],
            ['0x6e00', LEDGER_ERROR.APP_NOT_OPEN],
            ['unknown status code: 28160', LEDGER_ERROR.APP_NOT_OPEN],
            ['unknown status code: 27904', LEDGER_ERROR.APP_NOT_OPEN],
            ['wrong metadata digest', LEDGER_ERROR.METADATA_MISMATCH],
            ['metadata digest mismatch', LEDGER_ERROR.METADATA_MISMATCH],
            ['disconnected from device', LEDGER_ERROR.DISCONNECTED],
            ['NetworkError when accessing', LEDGER_ERROR.DISCONNECTED],
            ['device not found', LEDGER_ERROR.DISCONNECTED],
            ['No authorized ledger device', LEDGER_ERROR.DISCONNECTED],
            ['Wrong Ledger device connected', LEDGER_ERROR.WRONG_DEVICE],
            ['wrong device for this account', LEDGER_ERROR.WRONG_DEVICE],
            ['device mismatch detected', LEDGER_ERROR.WRONG_DEVICE],
            ['user denied the request', LEDGER_ERROR.USER_REJECTED],
            ['transaction cancelled', LEDGER_ERROR.USER_REJECTED],
            ['request rejected by device', LEDGER_ERROR.USER_REJECTED],
            ['device is busy', LEDGER_ERROR.DEVICE_BUSY],
            ['transport status error', LEDGER_ERROR.DEVICE_BUSY],
            ['failed to open device', LEDGER_ERROR.DEVICE_BUSY],
        ] as [string, LedgerErrorCode][])('"%s" → %s', (message, expected) => {
            expect(classifyLedgerError(new Error(message))).toBe(expected);
        });

        it('takes the lock of the wallet for no lock of the device', () => {
            const locked = new Error(WALLET_LOCKED_ERROR);
            expect(classifyLedgerError(locked)).toBe(LEDGER_ERROR.UNKNOWN);
            expect(toLedgerUserError(locked)).toBe(locked);
        });

        it('matches case-insensitively', () => {
            expect(classifyLedgerError(new Error('DEVICE IS ALREADY OPEN'))).toBe(LEDGER_ERROR.DEVICE_ALREADY_OPEN);
        });

        it('reads message from plain object', () => {
            expect(classifyLedgerError({ message: 'device is busy' })).toBe(LEDGER_ERROR.DEVICE_BUSY);
        });

        it('reads errorMessage when message is absent', () => {
            expect(classifyLedgerError({ errorMessage: 'disconnected' })).toBe(LEDGER_ERROR.DISCONNECTED);
        });

        it('converts non-object to string', () => {
            expect(classifyLedgerError('transport locked')).toBe(LEDGER_ERROR.TRANSPORT_LOCKED);
        });
    });

    describe('edge cases', () => {
        it('returns LEDGER_UNKNOWN for null', () => {
            expect(classifyLedgerError(null)).toBe(LEDGER_ERROR.UNKNOWN);
        });

        it('returns LEDGER_UNKNOWN for undefined', () => {
            expect(classifyLedgerError(undefined)).toBe(LEDGER_ERROR.UNKNOWN);
        });

        it('returns LEDGER_UNKNOWN for empty string', () => {
            expect(classifyLedgerError('')).toBe(LEDGER_ERROR.UNKNOWN);
        });

        it('returns LEDGER_UNKNOWN for empty object', () => {
            expect(classifyLedgerError({})).toBe(LEDGER_ERROR.UNKNOWN);
        });

        it('returns LEDGER_UNKNOWN for unknown message', () => {
            expect(classifyLedgerError(new Error('something completely unrelated'))).toBe(LEDGER_ERROR.UNKNOWN);
        });

        it('returns LEDGER_UNKNOWN for invalid code string', () => {
            expect(classifyLedgerError({ code: 'NOT_A_REAL_CODE' })).toBe(LEDGER_ERROR.UNKNOWN);
        });

        it('explicit code takes priority over statusCode', () => {
            expect(
                classifyLedgerError({
                    code: LEDGER_ERROR.DEVICE_BUSY,
                    statusCode: 0x6985,
                }),
            ).toBe(LEDGER_ERROR.DEVICE_BUSY);
        });

        it('statusCode takes priority over message', () => {
            expect(
                classifyLedgerError({
                    statusCode: 0x6985,
                    message: 'device is busy',
                }),
            ).toBe(LEDGER_ERROR.USER_REJECTED);
        });
    });
});

describe('isLedgerRetryableCode', () => {
    it.each<[LedgerErrorCode, boolean]>([
        [LEDGER_ERROR.DEVICE_BUSY, true],
        [LEDGER_ERROR.TRANSPORT_LOCKED, true],
        [LEDGER_ERROR.DEVICE_ALREADY_OPEN, true],
        [LEDGER_ERROR.DISCONNECTED, true],
        [LEDGER_ERROR.LOCKED, true],
        [LEDGER_ERROR.APP_NOT_OPEN, false],
        [LEDGER_ERROR.METADATA_MISMATCH, false],
        [LEDGER_ERROR.USER_REJECTED, false],
        [LEDGER_ERROR.WRONG_DEVICE, false],
        [LEDGER_ERROR.UNKNOWN, false],
    ])('%s → %s', (code, expected) => {
        expect(isLedgerRetryableCode(code)).toBe(expected);
    });
});

describe('isLedgerBusyError', () => {
    it('returns true for busy-class errors', () => {
        expect(isLedgerBusyError({ code: LEDGER_ERROR.DEVICE_BUSY })).toBe(true);
        expect(isLedgerBusyError({ code: LEDGER_ERROR.TRANSPORT_LOCKED })).toBe(true);
        expect(isLedgerBusyError({ code: LEDGER_ERROR.DEVICE_ALREADY_OPEN })).toBe(true);
    });

    it('returns false for non-busy errors', () => {
        expect(isLedgerBusyError({ code: LEDGER_ERROR.DISCONNECTED })).toBe(false);
        expect(isLedgerBusyError({ code: LEDGER_ERROR.USER_REJECTED })).toBe(false);
        expect(isLedgerBusyError({ code: LEDGER_ERROR.UNKNOWN })).toBe(false);
    });
});

describe('isLedgerAppNotOpenError', () => {
    it('returns true for APP_NOT_OPEN', () => {
        expect(isLedgerAppNotOpenError({ code: LEDGER_ERROR.APP_NOT_OPEN })).toBe(true);
        expect(isLedgerAppNotOpenError({ statusCode: 0x6e00 })).toBe(true);
    });

    it('returns false for others', () => {
        expect(isLedgerAppNotOpenError({ code: LEDGER_ERROR.DEVICE_BUSY })).toBe(false);
    });
});

describe('mapLedgerError', () => {
    it.each<[LedgerErrorCode, string]>([
        [LEDGER_ERROR.DEVICE_BUSY, 'busy with another request'],
        [LEDGER_ERROR.TRANSPORT_LOCKED, 'transport is locked'],
        [LEDGER_ERROR.DEVICE_ALREADY_OPEN, 'already open'],
        [LEDGER_ERROR.APP_NOT_OPEN, 'does not seem to be open'],
        [LEDGER_ERROR.METADATA_MISMATCH, 'metadata digest mismatch'],
        [LEDGER_ERROR.DISCONNECTED, 'disconnected'],
        [LEDGER_ERROR.USER_REJECTED, 'rejected on the device'],
    ])('%s → contains "%s"', (code, fragment) => {
        const msg = mapLedgerError({ code });
        expect(msg.toLowerCase()).toContain(fragment.toLowerCase());
    });

    it('returns original error message for LEDGER_WRONG_DEVICE', () => {
        const msg = mapLedgerError({
            code: LEDGER_ERROR.WRONG_DEVICE,
            message: 'Wrong Ledger device. Please connect your Nano S Plus and retry.',
        });
        expect(msg).toBe('Wrong Ledger device. Please connect your Nano S Plus and retry.');
    });

    it('returns original error message for LEDGER_UNKNOWN', () => {
        const msg = mapLedgerError(new Error('Custom error text'));
        expect(msg).toBe('Custom error text');
    });

    it('returns fallback for UNKNOWN when error has no message', () => {
        expect(mapLedgerError({})).toBe('Ledger operation failed.');
    });

    it('reads errorMessage field', () => {
        expect(mapLedgerError({ errorMessage: 'Some error text' })).toBe('Some error text');
    });
});

describe('toLedgerUserError', () => {
    it('returns LedgerError for known codes', () => {
        const err = toLedgerUserError({ code: LEDGER_ERROR.DEVICE_BUSY, opId: 'op_123' });
        expect(err).toBeInstanceOf(LedgerError);
        const ledgerErr = err as LedgerError;
        expect(ledgerErr.code).toBe(LEDGER_ERROR.DEVICE_BUSY);
        expect(ledgerErr.opId).toBe('op_123');
        expect(ledgerErr.retryable).toBe(true);
    });

    it('preserves original Error for UNKNOWN code', () => {
        const original = new Error('Something went wrong');
        const err = toLedgerUserError(original);
        expect(err).toBe(original);
    });

    it('creates new Error for UNKNOWN non-Error input', () => {
        const err = toLedgerUserError({ message: 'oops' });
        expect(err).toBeInstanceOf(Error);
        expect(err.message).toBe('oops');
    });

    it('reads opId from ledgerOpId field', () => {
        const err = toLedgerUserError({ code: LEDGER_ERROR.DISCONNECTED, ledgerOpId: 'op_abc' }) as LedgerError;
        expect(err.opId).toBe('op_abc');
    });

    it('reads operation field', () => {
        const err = toLedgerUserError({ code: LEDGER_ERROR.DISCONNECTED, operation: 'getAddress' }) as LedgerError;
        expect(err.operation).toBe('getAddress');
    });

    it('overrides retryable from source when boolean', () => {
        const err = toLedgerUserError({
            code: LEDGER_ERROR.DISCONNECTED,
            retryable: false,
        }) as LedgerError;
        expect(err.retryable).toBe(false);
    });

    it('uses default retryable for the code when retryable is not boolean', () => {
        const err = toLedgerUserError({ code: LEDGER_ERROR.DISCONNECTED }) as LedgerError;
        expect(err.retryable).toBe(true);
    });

    it('stores causeMessage from original Error', () => {
        const err = toLedgerUserError(
            Object.assign(new Error('raw device error'), {
                code: LEDGER_ERROR.DEVICE_BUSY,
            }),
        ) as LedgerError;
        expect(err.causeMessage).toBe('raw device error');
    });

    it('returns LedgerError for WRONG_DEVICE with dynamic message', () => {
        const err = toLedgerUserError({
            code: LEDGER_ERROR.WRONG_DEVICE,
            message: 'Wrong Ledger device. Please connect your Nano S Plus and retry.',
        }) as LedgerError;
        expect(err).toBeInstanceOf(LedgerError);
        expect(err.code).toBe(LEDGER_ERROR.WRONG_DEVICE);
        expect(err.message).toContain('Nano S Plus');
    });
});

describe('getLedgerErrorCode', () => {
    it('returns code from object', () => {
        expect(getLedgerErrorCode({ code: LEDGER_ERROR.DEVICE_BUSY })).toBe(LEDGER_ERROR.DEVICE_BUSY);
    });

    it('returns null for non-object', () => {
        expect(getLedgerErrorCode('string')).toBeNull();
        expect(getLedgerErrorCode(42)).toBeNull();
        expect(getLedgerErrorCode(null)).toBeNull();
    });

    it('returns null for invalid code', () => {
        expect(getLedgerErrorCode({ code: 'INVALID' })).toBeNull();
    });
});

describe('getLedgerErrorOpId', () => {
    it('returns opId string', () => {
        expect(getLedgerErrorOpId({ opId: 'op_test' })).toBe('op_test');
    });

    it('falls back to ledgerOpId', () => {
        expect(getLedgerErrorOpId({ ledgerOpId: 'op_fallback' })).toBe('op_fallback');
    });

    it('returns null for non-object', () => {
        expect(getLedgerErrorOpId(null)).toBeNull();
    });

    it('returns null for empty opId', () => {
        expect(getLedgerErrorOpId({ opId: '  ' })).toBeNull();
    });

    it('trims whitespace', () => {
        expect(getLedgerErrorOpId({ opId: '  op_trimmed  ' })).toBe('op_trimmed');
    });
});

describe('isLedgerErrorCode', () => {
    it('returns true for every valid code', () => {
        for (const code of LEDGER_ERROR_CODES) {
            expect(isLedgerErrorCode(code)).toBe(true);
        }
    });

    it('returns false for invalid values', () => {
        expect(isLedgerErrorCode('INVALID')).toBe(false);
        expect(isLedgerErrorCode(42)).toBe(false);
        expect(isLedgerErrorCode(null)).toBe(false);
    });
});

describe('LedgerError', () => {
    it('has correct name and properties', () => {
        const err = new LedgerError({
            code: LEDGER_ERROR.DEVICE_BUSY,
            message: 'Device is busy',
            opId: 'op_1',
            operation: 'sign',
            retryable: true,
            causeMessage: 'raw cause',
        });

        expect(err.name).toBe('LedgerError');
        expect(err.message).toBe('Device is busy');
        expect(err.code).toBe(LEDGER_ERROR.DEVICE_BUSY);
        expect(err.opId).toBe('op_1');
        expect(err.operation).toBe('sign');
        expect(err.retryable).toBe(true);
        expect(err.causeMessage).toBe('raw cause');
        expect(err).toBeInstanceOf(Error);
    });

    it('retryable defaults to false when not provided', () => {
        const err = new LedgerError({ code: LEDGER_ERROR.UNKNOWN, message: 'test' });
        expect(err.retryable).toBe(false);
    });
});

describe('ledgerErrorTitle', () => {
    it('returns specific title for each known code', () => {
        expect(ledgerErrorTitle(LEDGER_ERROR.DEVICE_BUSY)).toBe('Device Busy');
        expect(ledgerErrorTitle(LEDGER_ERROR.TRANSPORT_LOCKED)).toBe('Transport Locked');
        expect(ledgerErrorTitle(LEDGER_ERROR.DEVICE_ALREADY_OPEN)).toBe('Transport Locked');
        expect(ledgerErrorTitle(LEDGER_ERROR.APP_NOT_OPEN)).toBe('App Not Open');
        expect(ledgerErrorTitle(LEDGER_ERROR.LOCKED)).toBe('Device Locked');
        expect(ledgerErrorTitle(LEDGER_ERROR.METADATA_MISMATCH)).toBe('Metadata Mismatch');
        expect(ledgerErrorTitle(LEDGER_ERROR.DISCONNECTED)).toBe('Device Disconnected');
        expect(ledgerErrorTitle(LEDGER_ERROR.USER_REJECTED)).toBe('Transaction Rejected');
        expect(ledgerErrorTitle(LEDGER_ERROR.WRONG_DEVICE)).toBe('Wrong Device');
        expect(ledgerErrorTitle(LEDGER_ERROR.UNKNOWN)).toBe('Ledger Error');
    });

    it('returns fallback for null', () => {
        expect(ledgerErrorTitle(null)).toBe('Ledger Error');
    });
});
