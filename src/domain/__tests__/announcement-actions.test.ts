import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { resolveSupportedAnnouncementActions } from '../announcement-actions';

const announcement = { delegateAddress: '5Delegate', realAddress: '5Real' };

function account(address: string, kind: string, signatories?: string[]) {
    return { address, signer: { kind, ...(signatories ? { signatories } : {}) } };
}

describe('resolveSupportedAnnouncementActions', () => {
    it('resolves delegate-only direct Withdraw', () => {
        expect(resolveSupportedAnnouncementActions(announcement, [account('5Delegate', 'software')])).toEqual({
            withdraw: { route: 'direct', signerAddress: '5Delegate' },
            reject: null,
        });
    });

    it('resolves real-only direct Reject', () => {
        expect(resolveSupportedAnnouncementActions(announcement, [account('5Real', 'ledger')])).toEqual({
            withdraw: null,
            reject: { signerAddress: '5Real' },
        });
    });

    it('resolves both direct routes independently', () => {
        expect(
            resolveSupportedAnnouncementActions(announcement, [
                account('5Delegate', 'qr_signer'),
                account('5Real', 'software'),
            ]),
        ).toEqual({
            withdraw: { route: 'direct', signerAddress: '5Delegate' },
            reject: { signerAddress: '5Real' },
        });
    });

    it('resolves neither route for watch-only accounts', () => {
        expect(
            resolveSupportedAnnouncementActions(announcement, [
                account('5Delegate', 'watch_only'),
                account('5Real', 'watch_only'),
            ]),
        ).toEqual({ withdraw: null, reject: null });
    });

    it('never exposes Reject for a Pure Proxy real account', () => {
        expect(resolveSupportedAnnouncementActions(announcement, [account('5Real', 'pure_proxy')])).toEqual({
            withdraw: null,
            reject: null,
        });
    });

    it('never exposes direct Reject for a real multisig account', () => {
        expect(
            resolveSupportedAnnouncementActions(announcement, [account('5Real', 'multisig', ['5Signatory'])]),
        ).toEqual({
            withdraw: null,
            reject: null,
        });
    });

    it('preserves delegate-multisig Withdraw when a direct signatory is available', () => {
        expect(
            resolveSupportedAnnouncementActions(announcement, [
                account('5Delegate', 'multisig', ['5Signatory']),
                account('5Signatory', 'dev'),
                account('5Real', 'pure_proxy'),
            ]),
        ).toEqual({
            withdraw: { route: 'multisig', signerAddress: '5Delegate' },
            reject: null,
        });
    });

    it('does not expose delegate-multisig Withdraw when the real account is not in the vault', () => {
        expect(
            resolveSupportedAnnouncementActions(announcement, [
                account('5Delegate', 'multisig', ['5Signatory']),
                account('5Signatory', 'dev'),
            ]),
        ).toEqual({ withdraw: null, reject: null });
    });

    it('does not expose delegate-multisig Withdraw without a direct signatory', () => {
        expect(
            resolveSupportedAnnouncementActions(announcement, [
                account('5Delegate', 'multisig', ['5Signatory']),
                account('5Signatory', 'watch_only'),
            ]),
        ).toEqual({ withdraw: null, reject: null });
    });

    it('resolves direct routes across SS58 prefixes and returns wallet addresses', () => {
        const delegateKey = new Uint8Array(32).fill(1);
        const realKey = new Uint8Array(32).fill(2);
        const chainAnnouncement = {
            delegateAddress: encodeAddress(delegateKey, 42),
            realAddress: encodeAddress(realKey, 42),
        };
        const walletDelegate = encodeAddress(delegateKey, 13116);
        const walletReal = encodeAddress(realKey, 13116);

        expect(
            resolveSupportedAnnouncementActions(chainAnnouncement, [
                account(walletDelegate, 'software'),
                account(walletReal, 'ledger'),
            ]),
        ).toEqual({
            withdraw: { route: 'direct', signerAddress: walletDelegate },
            reject: { signerAddress: walletReal },
        });
    });

    it('resolves a multisig signatory across SS58 prefixes', () => {
        const delegateKey = new Uint8Array(32).fill(3);
        const signatoryKey = new Uint8Array(32).fill(4);
        const realKey = new Uint8Array(32).fill(5);
        const chainDelegate = encodeAddress(delegateKey, 42);
        const chainReal = encodeAddress(realKey, 42);
        const walletDelegate = encodeAddress(delegateKey, 13116);
        const walletReal = encodeAddress(realKey, 13116);
        const multisigSignatory = encodeAddress(signatoryKey, 42);
        const walletSignatory = encodeAddress(signatoryKey, 13116);

        expect(
            resolveSupportedAnnouncementActions({ delegateAddress: chainDelegate, realAddress: chainReal }, [
                account(walletDelegate, 'multisig', [multisigSignatory]),
                account(walletSignatory, 'software'),
                account(walletReal, 'pure_proxy'),
            ]),
        ).toEqual({
            withdraw: { route: 'multisig', signerAddress: walletDelegate },
            reject: null,
        });
    });
});
