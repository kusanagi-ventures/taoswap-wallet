/**
 * Unit tests for signer-behavior.
 */
import { describe, expect, it } from 'vitest';
import { signerBehavior, signerBehaviorByKind, type SignerBehavior } from '../signer-behavior';
import { KIND } from '../types';
import { QR_SIGNING_TIMEOUT_MS, LEDGER_APPROVAL_TIMEOUT_MS, SOFTWARE_SIGNING_TIMEOUT_MS } from '../constants';

const ALL_DEFINED_KINDS = [KIND.software, KIND.dev, KIND.ledger, KIND.qr_signer];

describe('signerBehaviorByKind', () => {
    it('returns a behavior for every defined kind', () => {
        for (const kind of ALL_DEFINED_KINDS) {
            const b = signerBehaviorByKind(kind);
            expect(b).toBeDefined();
            expect(b.buttonVariant).toBeTruthy();
        }
    });

    it('falls back to software for unknown kind', () => {
        const unknown = signerBehaviorByKind('magic_new_signer');
        const sw = signerBehaviorByKind(KIND.software);
        expect(unknown).toEqual(sw);
    });

    it('falls back to software for watch_only', () => {
        const wo = signerBehaviorByKind(KIND.watch_only);
        const sw = signerBehaviorByKind(KIND.software);
        expect(wo).toEqual(sw);
    });
});

describe('signerBehavior (account overload)', () => {
    it('returns correct behavior from account object', () => {
        const b = signerBehavior({ signer: { kind: KIND.ledger } });
        expect(b.buttonVariant).toBe('ledger');
    });
});

describe('software behavior', () => {
    const b = signerBehaviorByKind(KIND.software);

    it('needsAuth is true', () => expect(b.needsAuth).toBe(true));
    it('isDevice is false', () => expect(b.isDevice).toBe(false));
    it('buttonVariant is primary', () => expect(b.buttonVariant).toBe('primary'));
    it('signingTimeoutMs matches SOFTWARE_SIGNING_TIMEOUT_MS', () => {
        expect(b.signingTimeoutMs).toBe(SOFTWARE_SIGNING_TIMEOUT_MS);
    });
    it('initialPhase is signing', () => expect(b.initialPhase).toBe('signing'));
    it('initialMessage returns undefined', () => expect(b.initialMessage()).toBeUndefined());
    it('mapError is identity', () => {
        const err = new Error('test');
        expect(b.mapError(err)).toBe(err);
    });
});

describe('dev behavior', () => {
    const b = signerBehaviorByKind(KIND.dev);

    it('needsAuth is false', () => expect(b.needsAuth).toBe(false));
    it('isDevice is false', () => expect(b.isDevice).toBe(false));
    it('initialPhase is signing', () => expect(b.initialPhase).toBe('signing'));
});

describe('ledger behavior', () => {
    const b = signerBehaviorByKind(KIND.ledger);

    it('needsAuth is false', () => expect(b.needsAuth).toBe(false));
    it('isDevice is true', () => expect(b.isDevice).toBe(true));
    it('buttonVariant is ledger', () => expect(b.buttonVariant).toBe('ledger'));
    it('signingTimeoutMs matches LEDGER_APPROVAL_TIMEOUT_MS', () => {
        expect(b.signingTimeoutMs).toBe(LEDGER_APPROVAL_TIMEOUT_MS);
    });
    it('initialPhase is waiting_user', () => expect(b.initialPhase).toBe('waiting_user'));
    it('initialMessage returns default prompt', () => {
        expect(b.initialMessage()).toBeTruthy();
    });
    it('initialMessage uses fallback when provided', () => {
        expect(b.initialMessage('custom')).toBe('custom');
    });
    it('badgeType is ledger', () => expect(b.badgeType).toBe('ledger'));
    it('filterKey is ledger', () => expect(b.filterKey).toBe('ledger'));
});

describe('qr_signer behavior', () => {
    const b = signerBehaviorByKind(KIND.qr_signer);

    it('needsAuth is false', () => expect(b.needsAuth).toBe(false));
    it('isDevice is true', () => expect(b.isDevice).toBe(true));
    it('buttonVariant is vault', () => expect(b.buttonVariant).toBe('vault'));
    it('signingTimeoutMs matches QR_SIGNING_TIMEOUT_MS', () => {
        expect(b.signingTimeoutMs).toBe(QR_SIGNING_TIMEOUT_MS);
    });
    it('initialPhase is waiting_user', () => expect(b.initialPhase).toBe('waiting_user'));
    it('initialMessage returns default prompt', () => {
        expect(b.initialMessage()).toBeTruthy();
    });
    it('initialMessage uses fallback when provided', () => {
        expect(b.initialMessage('scan now')).toBe('scan now');
    });
    it('badgeType is vault', () => expect(b.badgeType).toBe('vault'));
    it('filterKey is vault', () => expect(b.filterKey).toBe('vault'));
    it('mapError is identity', () => {
        const err = new Error('qr error');
        expect(b.mapError(err)).toBe(err);
    });
});

describe('all behaviors expose required fields', () => {
    const REQUIRED_KEYS: (keyof SignerBehavior)[] = [
        'needsAuth',
        'isDevice',
        'buttonVariant',
        'buttonLabel',
        'buttonLabelLoading',
        'initialPhase',
        'signingTimeoutMs',
        'badgeType',
        'filterKey',
        'initialMessage',
        'mapError',
    ];

    for (const kind of ALL_DEFINED_KINDS) {
        it(`${kind} has all required keys`, () => {
            const b = signerBehaviorByKind(kind);
            for (const key of REQUIRED_KEYS) {
                expect(b[key]).toBeDefined();
            }
        });
    }
});
