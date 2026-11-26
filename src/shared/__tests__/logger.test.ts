/**
 * Unit tests for logger (src/shared/__tests__/logger.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { setVerbose, isVerbose, isVerboseLoggingEnabled, debug, error, errDetail, catchDebug } from '../logger';

describe('logger', () => {
    beforeEach(() => {
        setVerbose(false);
    });

    it('defaults to non-verbose', () => {
        expect(isVerbose()).toBe(false);
    });

    it('setVerbose toggles state', () => {
        setVerbose(true);
        expect(isVerbose()).toBe(true);
        setVerbose(false);
        expect(isVerbose()).toBe(false);
    });

    it('debug does nothing when non-verbose', () => {
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        debug('[test]', { key: 'value' });
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    it('debug emits when verbose', () => {
        setVerbose(true);
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        debug('[test]', { key: 'value' });
        expect(spy).toHaveBeenCalledWith('[test]', { key: 'value' });
        spy.mockRestore();
    });

    it('error always emits regardless of verbosity', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

        error('[err]', 'something broke');
        expect(spy).toHaveBeenCalledWith('[err]', 'something broke');

        spy.mockClear();
        setVerbose(true);
        error('[err]', 'still broke');
        expect(spy).toHaveBeenCalledWith('[err]', 'still broke');

        spy.mockRestore();
    });
});

describe('isVerboseLoggingEnabled', () => {
    it('is false for undefined', () => {
        expect(isVerboseLoggingEnabled(undefined)).toBe(false);
    });

    it('is false for empty object', () => {
        expect(isVerboseLoggingEnabled({})).toBe(false);
    });

    it('is false when only developerMode is true', () => {
        expect(isVerboseLoggingEnabled({ developerMode: true })).toBe(false);
    });

    it('is false when only verboseLogging is true', () => {
        expect(isVerboseLoggingEnabled({ verboseLogging: true })).toBe(false);
    });

    it('is false when developerMode true and verboseLogging false', () => {
        expect(isVerboseLoggingEnabled({ developerMode: true, verboseLogging: false })).toBe(false);
    });

    it('is false when developerMode false and verboseLogging true', () => {
        expect(isVerboseLoggingEnabled({ developerMode: false, verboseLogging: true })).toBe(false);
    });

    it('is true only when both are true', () => {
        expect(isVerboseLoggingEnabled({ developerMode: true, verboseLogging: true })).toBe(true);
    });
});

describe('errDetail', () => {
    it('extracts message from Error', () => {
        expect(errDetail(new Error('boom'))).toBe('boom');
    });

    it('returns non-Error values as-is', () => {
        expect(errDetail('raw string')).toBe('raw string');
    });

    it('returns undefined as-is', () => {
        expect(errDetail(undefined)).toBeUndefined();
    });
});

describe('catchDebug', () => {
    beforeEach(() => {
        setVerbose(false);
    });

    it('logs via debug when verbose', () => {
        setVerbose(true);
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const handler = catchDebug('[test]', 'op failed');
        handler(new Error('timeout'));
        expect(spy).toHaveBeenCalledWith('[test]', { message: 'op failed', detail: 'timeout' });
        spy.mockRestore();
    });

    it('does not log when non-verbose', () => {
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const handler = catchDebug('[test]', 'op failed');
        handler(new Error('timeout'));
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    it('executes fallback with err', () => {
        const fallback = vi.fn();
        const err = new Error('fail');
        const handler = catchDebug('[test]', 'op failed', fallback);
        handler(err);
        expect(fallback).toHaveBeenCalledWith(err);
    });

    it('works without fallback', () => {
        const handler = catchDebug('[test]', 'op failed');
        expect(() => handler(new Error('x'))).not.toThrow();
    });
});
