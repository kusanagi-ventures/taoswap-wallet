/**
 * Unit tests for signing-full (src/background/__tests__/signing-full.test.ts).
 *
 * Tests SoftwareSignerAdapter and signPayloadUnified (PAPI-era signing).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    KIND,
    type NetworkConfig,
    type SignPayloadRequest,
    type SignRawRequest,
    type VaultAccount,
} from '../../shared/types';
import { DevSignerAdapter, signPayloadUnified, SoftwareSignerAdapter } from '../signing';
import { sessionChanged } from '../signing/session';
import { REVIEW_CHANGED_ERROR } from '../../shared/tx-messages';
import { buildSigningKey, signPayloadWithKey, signRawWithKey } from '../../domain/accounts';

vi.mock('../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../domain/accounts', () => ({
    buildSigningKey: vi.fn(),
    signPayloadWithKey: vi.fn(),
    signRawWithKey: vi.fn(),
}));

vi.mock('../ledger/signing', () => ({
    createLedgerSigningPayload: vi.fn(async () => ({
        payloadToSign: new Uint8Array([1, 2, 3]),
        metadataProof: new Uint8Array([4, 5]),
    })),
}));

vi.mock('../ledger/service', () => ({
    ledgerService: {
        signPayloadWithMetadata: vi.fn(async () => `0x${'aa'.repeat(64)}`),
        signRaw: vi.fn(async () => `0x${'bb'.repeat(64)}`),
    },
}));

vi.mock('../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue({
        getMetadataHex: vi.fn().mockReturnValue('0x' + '00'.repeat(50)),
        decodeModuleError: vi.fn().mockReturnValue('Unknown'),
        specVersion: 1,
        endpoint: 'wss://test',
    }),
}));

function makeNetwork(): NetworkConfig {
    return {
        name: 'Latent',
        rpcEndpoint: 'wss://lite.sub.latent.to:443',
        genesisHash: '0xabc',
        chainId: 'bittensor-finney',
    };
}

function makeSoftwareAccount(address = '5Main'): VaultAccount {
    return {
        id: 'acct_1',
        label: 'Main',
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: {
            kind: KIND.software,
            mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
        },
    };
}

function makePayload(address = '5Main'): SignPayloadRequest {
    return {
        id: 1,
        address,
        blockHash: `0x${'11'.repeat(32)}`,
        blockNumber: '1',
        era: '0x00',
        genesisHash: `0x${'22'.repeat(32)}`,
        method: '0x0501',
        nonce: '0',
        specVersion: '1',
        tip: '0',
        transactionVersion: '1',
        version: 4,
    };
}

describe('signing full coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const keyOf = (byte: number) => ({
        address: '5Main',
        publicKey: new Uint8Array(32).fill(byte),
        secretKey: new Uint8Array(64).fill(byte),
        cryptoType: 'sr25519' as const,
    });

    it('signs with the key that the wallet holds at that time, and keeps no copy of it', async () => {
        let held = keyOf(1);
        const signer = new SoftwareSignerAdapter(makeSoftwareAccount(), () => held);
        const used: { byte: number; copy: Uint8Array }[] = [];
        const sign = async (key: { secretKey: Uint8Array }) => {
            const [byte] = key.secretKey;
            // The wallet writes its vault meanwhile: its key is wiped, and another made.
            held.secretKey.fill(0);
            held = keyOf(byte + 1);
            used.push({ byte: key.secretKey[0], copy: key.secretKey });
            return '0xsig';
        };
        vi.mocked(signPayloadWithKey).mockImplementationOnce(sign);
        vi.mocked(signRawWithKey).mockImplementationOnce(sign);

        expect((await signer.signPayload(makePayload(), makeNetwork())).signature).toBe('0xsig');
        await signer.signRaw({ address: '5Main', data: '0x00', type: 'bytes' }, makeNetwork());

        expect(used.map(({ byte }) => byte)).toEqual([1, 2]);
        expect(used.flatMap(({ copy }) => [...copy]).some(Boolean)).toBe(false);
        expect(held).toEqual(keyOf(3));
        expect(buildSigningKey).not.toHaveBeenCalled();
    });

    it('SoftwareSignerAdapter.signPayload builds ephemeral key and zeroes it in finally', async () => {
        const key = {
            address: '5Main',
            publicKey: new Uint8Array(32).fill(9),
            secretKey: new Uint8Array(64).fill(7),
        };
        vi.mocked(buildSigningKey).mockReturnValueOnce(key as never);
        vi.mocked(signPayloadWithKey).mockResolvedValueOnce('0xsig2');
        const adapter = new SoftwareSignerAdapter(makeSoftwareAccount());

        await adapter.signPayload(makePayload(), makeNetwork());

        expect(buildSigningKey).toHaveBeenCalled();
        expect(Array.from(key.secretKey).every((v) => v === 0)).toBe(true);
        expect(Array.from(key.publicKey).every((v) => v === 0)).toBe(true);
    });

    it('SoftwareSignerAdapter.signRaw propagates address mismatch errors', async () => {
        vi.mocked(signRawWithKey).mockRejectedValueOnce(new Error('Address mismatch'));
        const adapter = new SoftwareSignerAdapter(makeSoftwareAccount(), () => keyOf(0));
        const rawReq: SignRawRequest = { address: '5Other', data: '0x1234', type: 'bytes' };

        await expect(adapter.signRaw(rawReq, makeNetwork())).rejects.toThrow('Address mismatch');
    });

    it.each([
        ['an account', () => new SoftwareSignerAdapter(makeSoftwareAccount())],
        ['a test account', () => new DevSignerAdapter('alice')],
    ])('signs nothing with %s that its wallet has let go', async (_, make) => {
        const signer = make();
        signer.assertActive = () => {
            throw sessionChanged();
        };
        const [payload, raw] = [makePayload(), { address: '5Main', data: '0x00', type: 'bytes' as const }];
        await expect(signer.signPayload(payload, makeNetwork())).rejects.toMatchObject({
            i18nKey: REVIEW_CHANGED_ERROR,
        });
        await expect(signer.signRaw(raw, makeNetwork())).rejects.toMatchObject({ i18nKey: REVIEW_CHANGED_ERROR });
        expect(buildSigningKey).not.toHaveBeenCalled();
        expect(signPayloadWithKey).not.toHaveBeenCalled();
        expect(signRawWithKey).not.toHaveBeenCalled();
    });

    it('does not confirm what it signed once its wallet has let it go', async () => {
        const signer = new SoftwareSignerAdapter(makeSoftwareAccount());
        await expect(signer.recheck()).resolves.toBeUndefined();
        signer.assertActive = () => {
            throw sessionChanged();
        };
        await expect(signer.recheck()).rejects.toMatchObject({ i18nKey: REVIEW_CHANGED_ERROR });
    });

    it('signPayloadUnified delegates to adapter.signPayload', async () => {
        const adapter = {
            isHardware: false,
            signerKind: 'software' as const,
            signingTimeoutMs: 1000,
            signPayload: vi.fn(async () => ({ signature: '0xdelegated' })),
            signRaw: vi.fn(),
        };
        const result = await signPayloadUnified(makePayload(), adapter, makeNetwork());

        expect(adapter.signPayload).toHaveBeenCalledTimes(1);
        expect(result.signature).toBe('0xdelegated');
    });
});
