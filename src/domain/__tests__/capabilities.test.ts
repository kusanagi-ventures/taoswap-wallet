/**
 * Unit tests for capabilities.
 */
import { describe, expect, it } from 'vitest';
import { hasCapability } from '../capabilities';
import { CRYPTO_PROFILES, type CryptoProfile } from '../subtensor-crypto/types';
import { KIND } from '../../shared/types';

describe('hasCapability — multisig', () => {
    const multisig = { signer: { kind: KIND.multisig } };

    it('can_connect_dapp returns true for multisig', () => {
        expect(hasCapability(multisig, 'can_connect_dapp')).toBe(true);
    });

    it('can_be_pure_controller returns true for multisig', () => {
        expect(hasCapability(multisig, 'can_be_pure_controller')).toBe(true);
    });

    it('can_sign returns false for multisig', () => {
        expect(hasCapability(multisig, 'can_sign')).toBe(false);
    });

    it('can_sign_raw returns false for multisig', () => {
        expect(hasCapability(multisig, 'can_sign_raw')).toBe(false);
    });

    it('can_sign_dapp_payload returns false for multisig', () => {
        expect(hasCapability(multisig, 'can_sign_dapp_payload')).toBe(false);
    });

    it('can_send_direct returns false for multisig', () => {
        expect(hasCapability(multisig, 'can_send_direct')).toBe(false);
    });

    it('can_receive returns true for multisig', () => {
        expect(hasCapability(multisig, 'can_receive')).toBe(true);
    });
});

describe('hasCapability — pure_proxy', () => {
    const pure = { signer: { kind: KIND.pure_proxy } };

    it('can_connect_dapp returns true', () => {
        expect(hasCapability(pure, 'can_connect_dapp')).toBe(true);
    });

    it('can_be_pure_controller returns false', () => {
        expect(hasCapability(pure, 'can_be_pure_controller')).toBe(false);
    });
});

describe('hasCapability — qr_signer', () => {
    const qr = { signer: { kind: KIND.qr_signer } };

    it('can_sign returns true', () => {
        expect(hasCapability(qr, 'can_sign')).toBe(true);
    });

    it('can_sign_raw returns true', () => {
        expect(hasCapability(qr, 'can_sign_raw')).toBe(true);
    });

    it('can_connect_dapp returns true', () => {
        expect(hasCapability(qr, 'can_connect_dapp')).toBe(true);
    });

    it('can_send_direct returns true', () => {
        expect(hasCapability(qr, 'can_send_direct')).toBe(true);
    });

    it('can_receive returns true', () => {
        expect(hasCapability(qr, 'can_receive')).toBe(true);
    });

    it('can_be_multisig_signatory returns true', () => {
        expect(hasCapability(qr, 'can_be_multisig_signatory')).toBe(true);
    });
});

describe('hasCapability — can_be_multisig_signatory', () => {
    it('returns true for software', () => {
        expect(hasCapability({ signer: { kind: KIND.software } }, 'can_be_multisig_signatory')).toBe(true);
    });
    it('returns true for ledger', () => {
        expect(hasCapability({ signer: { kind: KIND.ledger } }, 'can_be_multisig_signatory')).toBe(true);
    });
    it('returns false for watch_only', () => {
        expect(hasCapability({ signer: { kind: KIND.watch_only } }, 'can_be_multisig_signatory')).toBe(false);
    });
    it('returns false for multisig', () => {
        expect(hasCapability({ signer: { kind: KIND.multisig } }, 'can_be_multisig_signatory')).toBe(false);
    });
    it('returns false for pure_proxy', () => {
        expect(hasCapability({ signer: { kind: KIND.pure_proxy } }, 'can_be_multisig_signatory')).toBe(false);
    });
});

describe('hasCapability — watch_only with CapabilityContext', () => {
    const watchOnly = { signer: { kind: KIND.watch_only } };

    it('can_connect_dapp returns false without context', () => {
        expect(hasCapability(watchOnly, 'can_connect_dapp')).toBe(false);
    });

    it('can_connect_dapp returns false when developerMode=false', () => {
        expect(hasCapability(watchOnly, 'can_connect_dapp', { developerMode: false })).toBe(false);
    });

    it('can_connect_dapp returns true when developerMode=true', () => {
        expect(hasCapability(watchOnly, 'can_connect_dapp', { developerMode: true })).toBe(true);
    });

    it('can_sign returns false regardless of developerMode', () => {
        expect(hasCapability(watchOnly, 'can_sign', { developerMode: true })).toBe(false);
    });

    it('can_sign_dapp_payload returns false regardless of developerMode', () => {
        expect(hasCapability(watchOnly, 'can_sign_dapp_payload', { developerMode: true })).toBe(false);
    });

    it('can_sign_raw returns false regardless of developerMode', () => {
        expect(hasCapability(watchOnly, 'can_sign_raw', { developerMode: true })).toBe(false);
    });

    it('can_send_direct returns false regardless of developerMode', () => {
        expect(hasCapability(watchOnly, 'can_send_direct', { developerMode: true })).toBe(false);
    });
});

describe('hasCapability — context does not affect non-watch_only accounts', () => {
    it('software can_connect_dapp unaffected by context', () => {
        const sw = { signer: { kind: KIND.software } };
        expect(hasCapability(sw, 'can_connect_dapp', { developerMode: true })).toBe(true);
        expect(hasCapability(sw, 'can_connect_dapp', { developerMode: false })).toBe(true);
        expect(hasCapability(sw, 'can_connect_dapp')).toBe(true);
    });

    it('dev accounts remain excluded from can_connect_dapp with context', () => {
        const dev = { signer: { kind: KIND.dev } };
        expect(hasCapability(dev, 'can_connect_dapp', { developerMode: true })).toBe(false);
    });

    it('multisig can_connect_dapp unaffected by context', () => {
        const ms = { signer: { kind: KIND.multisig } };
        expect(hasCapability(ms, 'can_connect_dapp', { developerMode: false })).toBe(true);
    });

    it('pure_proxy can_connect_dapp unaffected by context', () => {
        const pp = { signer: { kind: KIND.pure_proxy } };
        expect(hasCapability(pp, 'can_connect_dapp', { developerMode: false })).toBe(true);
    });
});

describe('versioned account capabilities', () => {
    it.each(Object.keys(CRYPTO_PROFILES) as CryptoProfile[])(
        '%s preserves transactions and exposes only supported messages',
        (cryptoType) => {
            const account = { signer: { kind: KIND.software }, cryptoType };
            expect(hasCapability(account, 'can_sign_raw')).toBe(CRYPTO_PROFILES[cryptoType].message !== null);
            for (const capability of [
                'can_sign',
                'can_sign_dapp_payload',
                'can_send_direct',
                'can_be_proxy_delegate',
                'can_be_multisig_signatory',
            ] as const)
                expect(hasCapability(account, capability)).toBe(true);
        },
    );
});
