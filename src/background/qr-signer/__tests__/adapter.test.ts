/**
 * Unit tests for QrSignerAdapter.
 */
import { describe, expect, it, vi } from 'vitest';
import { QrSignerAdapter, QrSigningCancelledError } from '../adapter';
import { fetchAndParseMetadata } from '../../chain/metadata';
import { CMD_SIGN_MSG, CMD_SIGN_TX, CMD_SIGN_TX_WITH_PROOF, SUBSTRATE_ID, CRYPTO_SR25519 } from '../uos';

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        getMetadataHex: vi.fn().mockReturnValue('0x' + '00'.repeat(50)),
        specVersion: 1,
        endpoint: 'wss://test',
    };
    return { mockChainHandle: ch };
});

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue(mockChainHandle),
}));

vi.mock('../../chain/transport', () => ({
    getClient: vi.fn().mockResolvedValue({ request: vi.fn() }),
}));

vi.mock('../../chain/metadata', () => ({
    fetchAndParseMetadata: vi.fn().mockResolvedValue({
        parsed: { raw: new Uint8Array(100), rawHex: '0x' + '00'.repeat(50) },
        chainInfo: { specVersion: 1, genesisHash: '0x01', transactionVersion: 1 },
    }),
}));

const getOrComputeMerkleizedFacadeMock = vi.fn();
const computeMetadataHashMock = vi.fn();
vi.mock('../../chain/metadata-hash', () => ({
    getOrComputeMerkleized: (...args: unknown[]) => getOrComputeMerkleizedFacadeMock(...args),
    computeMetadataHash: (...args: unknown[]) => computeMetadataHashMock(...args),
}));

vi.mock('../../signing/build-extrinsic', () => ({
    buildSignedExtrinsic: vi.fn().mockResolvedValue('0xsigned'),
    buildSignedExtrinsicParamsFromRequest: vi.fn().mockReturnValue({}),
}));

vi.mock('@polkadot-api/tx-utils', () => ({
    getPjsTxHelper: vi.fn(() => () => ({
        callData: new Uint8Array(50).fill(0xbb),
        extra: new Uint8Array(30).fill(0xcc),
        additionalSigned: new Uint8Array(40).fill(0xdd),
    })),
}));

const NETWORK = { rpcEndpoint: 'wss://test', name: 'Test', genesisHash: '0x' + 'ab'.repeat(32), chainId: 'test' };
const BASE_REQUEST = {
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    blockHash: '0x01',
    blockNumber: '0x01',
    era: '0x00',
    genesisHash: '0x' + '01'.repeat(32),
    method: '0x0400',
    nonce: '0x00',
    specVersion: '0x01',
    tip: '0x00',
    transactionVersion: '0x01',
    signedExtensions: [],
    version: 4,
};

describe('QrSignerAdapter', () => {
    it('has correct signerKind', () => {
        const adapter = new QrSignerAdapter('sr25519');
        expect(adapter.signerKind).toBe('qr_signer');
    });

    it('isHardware is false', () => {
        const adapter = new QrSignerAdapter('sr25519');
        expect(adapter.isHardware).toBe(false);
    });

    it('signPayload sets pendingUosPayload and resolves on submitSignature', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signPayload(BASE_REQUEST, NETWORK);
        await adapter.payloadReady;

        expect(adapter.pendingUosPayload).not.toBeNull();
        expect(adapter.pendingUosPayload!.length).toBeGreaterThan(0);

        adapter.submitSignature('0xdeadbeef');
        const result = await promise;
        expect(result.signature).toBe('0xdeadbeef');
    });

    it('signPayload with withSignedTransaction returns signedTransaction', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signPayload({ ...BASE_REQUEST, withSignedTransaction: true }, NETWORK);
        await adapter.payloadReady;

        adapter.submitSignature('0xcafe');
        const result = await promise;
        expect(result.signature).toBe('0xcafe');
        expect(result.signedTransaction).toBe('0xsigned');
    });

    it('cancel rejects with QrSigningCancelledError', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signPayload(BASE_REQUEST, NETWORK);
        await adapter.payloadReady;

        adapter.cancel();
        await expect(promise).rejects.toThrow(QrSigningCancelledError);
    });

    it('cleanup clears pendingUosPayload after signature', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signPayload(BASE_REQUEST, NETWORK);
        await adapter.payloadReady;

        adapter.submitSignature('0xaa');
        await promise;

        expect(adapter.pendingUosPayload).toBeNull();
    });

    it('signRaw sets pendingUosPayload and resolves on submitSignature', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signRaw(
            {
                address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                data: '0xdeadbeef',
                type: 'bytes',
            },
            NETWORK,
        );
        await adapter.payloadReady;

        const payload = adapter.pendingUosPayload!;
        expect(payload).not.toBeNull();
        // Header: substrate id, sr25519 crypto byte, message command (0x03).
        expect(payload[0]).toBe(SUBSTRATE_ID[0]);
        expect(payload[1]).toBe(CRYPTO_SR25519[0]);
        expect(payload[2]).toBe(CMD_SIGN_MSG);
        // Trailing 32 bytes are the network genesis hash Vault resolves the chain from.
        expect(payload.slice(-32)).toEqual(new Uint8Array(32).fill(0xab));

        adapter.submitSignature('0xbeefdead');
        const result = await promise;
        expect(result).toBe('0xbeefdead');
    });

    it('signRaw returns the raw 64-byte message signature verbatim', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signRaw(
            { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', data: '0xdeadbeef', type: 'bytes' },
            NETWORK,
        );
        await adapter.payloadReady;

        // Vault emits raw 64 bytes for messages and the scan parser passes
        // them through; dApps must receive them without a MultiSignature
        // type prefix (Signet's SIWS backend rejects the prefixed form).
        adapter.submitSignature('0x' + 'ab'.repeat(64));
        const result = await promise;
        expect(result).toBe('0x' + 'ab'.repeat(64));
    });

    it('signPayload keeps the 65-byte MultiSignature intact (transaction path)', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signPayload(BASE_REQUEST, NETWORK);
        await adapter.payloadReady;

        adapter.submitSignature('0x01' + 'ab'.repeat(64));
        const result = await promise;
        expect(result.signature).toBe('0x01' + 'ab'.repeat(64));
    });

    it('signRaw cancel rejects with QrSigningCancelledError', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signRaw(
            {
                address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                data: 'hello',
                type: 'bytes',
            },
            NETWORK,
        );
        await adapter.payloadReady;

        adapter.cancel();
        await expect(promise).rejects.toThrow(QrSigningCancelledError);
    });

    it('submitSignature is a no-op when no pending promise', () => {
        const adapter = new QrSignerAdapter('sr25519');
        expect(() => adapter.submitSignature('0x00')).not.toThrow();
    });

    it('cancel is a no-op when no pending promise', () => {
        const adapter = new QrSignerAdapter('sr25519');
        expect(() => adapter.cancel()).not.toThrow();
    });

    it('cancel settles an early payload fetch before resetting readiness state', async () => {
        const adapter = new QrSignerAdapter('sr25519');
        const capturedPayloadReady = adapter.payloadReady;
        const earlyPayloadFetch = capturedPayloadReady.then(() => {
            if (!adapter.pendingUosPayload) {
                throw new Error('QR signing payload is not yet available.');
            }
            return adapter.pendingUosPayload;
        });

        adapter.cancel();

        await expect(earlyPayloadFetch).rejects.toThrow('QR signing payload is not yet available.');
        expect(adapter.payloadReady).not.toBe(capturedPayloadReady);
    });

    it('signPayload with mode=1 uses CMD_SIGN_TX_WITH_PROOF and embeds proof', async () => {
        const fakeProof = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
        const getProofMock = vi.fn().mockReturnValue(fakeProof);
        getOrComputeMerkleizedFacadeMock.mockReturnValueOnce({
            getProofForExtrinsicPayload: getProofMock,
        });

        const adapter = new QrSignerAdapter('sr25519');
        const request = { ...BASE_REQUEST, mode: 1, metadataHash: '0x' + 'ff'.repeat(32) };

        const promise = adapter.signPayload(request, NETWORK);
        await adapter.payloadReady;

        expect(adapter.pendingUosPayload).not.toBeNull();
        const payload = adapter.pendingUosPayload!;
        expect(payload[0]).toBe(SUBSTRATE_ID[0]);
        expect(payload[1]).toBe(CRYPTO_SR25519[0]);
        expect(payload[2]).toBe(CMD_SIGN_TX_WITH_PROOF);
        expect(getOrComputeMerkleizedFacadeMock).toHaveBeenCalled();

        // Proof is computed over the bare payload (no compact prefix):
        // callData(50×0xbb) ++ extra(30×0xcc) ++ additional(40×0xdd)
        expect(getProofMock).toHaveBeenCalledWith('0x' + 'bb'.repeat(50) + 'cc'.repeat(30) + 'dd'.repeat(40));

        // Layout: header(3) + address(32) + proof(4), then compact(50)=0xc8 prefix + callData
        expect(payload[35]).toBe(0xde);
        expect(payload[38]).toBe(0xef);
        expect(payload[39]).toBe(0xc8);
        expect(payload[40]).toBe(0xbb);

        adapter.submitSignature('0xsig_v7');
        const result = await promise;
        expect(result.signature).toBe('0xsig_v7');
    });

    it('legacy payload (mode=0) prefixes call data with compact length', async () => {
        const adapter = new QrSignerAdapter('sr25519');

        const promise = adapter.signPayload({ ...BASE_REQUEST, mode: 0 }, NETWORK);
        await adapter.payloadReady;

        const payload = adapter.pendingUosPayload!;
        expect(payload[2]).toBe(CMD_SIGN_TX);
        // Layout: header(3) + address(32), then compact(callData.len=50)=0xc8 + callData
        expect(payload[35]).toBe(0xc8);
        expect(payload[36]).toBe(0xbb);
        // prefix(1) + callData(50) + extra(30) + additional(40) + genesis(32)
        expect(payload.length).toBe(35 + 1 + 120 + 32);

        adapter.submitSignature('0xsig');
        await promise;
    });

    it('signPayload with mode=0 does not call getOrComputeMerkleized', async () => {
        getOrComputeMerkleizedFacadeMock.mockClear();

        const adapter = new QrSignerAdapter('sr25519');
        const request = { ...BASE_REQUEST, mode: 0 };

        const promise = adapter.signPayload(request, NETWORK);
        await adapter.payloadReady;

        expect(getOrComputeMerkleizedFacadeMock).not.toHaveBeenCalled();

        adapter.submitSignature('0xsig_legacy');
        const result = await promise;
        expect(result.signature).toBe('0xsig_legacy');
    });

    it('resolves payloadReady even when proof computation fails', async () => {
        getOrComputeMerkleizedFacadeMock.mockImplementationOnce(() => {
            throw new Error('RPC down');
        });

        const adapter = new QrSignerAdapter('sr25519');
        const request = { ...BASE_REQUEST, mode: 1, metadataHash: '0x' + 'ff'.repeat(32) };

        const signPromise = adapter.signPayload(request, NETWORK);
        await adapter.payloadReady;

        expect(adapter.pendingUosPayload).toBeNull();
        await expect(signPromise).rejects.toThrow('RPC down');
    });

    describe('regeneratePayload', () => {
        it('regenerates from mode=0 to mode=1', async () => {
            const fakeProof = new Uint8Array([0xde, 0xad]);
            getOrComputeMerkleizedFacadeMock.mockReturnValue({
                getProofForExtrinsicPayload: vi.fn().mockReturnValue(fakeProof),
            });
            computeMetadataHashMock.mockReturnValue('0x' + 'ab'.repeat(32));

            const adapter = new QrSignerAdapter('sr25519');
            const request = { ...BASE_REQUEST, mode: 0, withSignedTransaction: true };
            const signing = adapter.signPayload(request, NETWORK);
            await adapter.payloadReady;

            const originalPayload = adapter.pendingUosPayload!;
            expect(originalPayload[2]).toBe(CMD_SIGN_TX);

            const regenerated = await adapter.regeneratePayload(true);
            expect(regenerated[2]).toBe(CMD_SIGN_TX_WITH_PROOF);
            expect(computeMetadataHashMock).toHaveBeenCalled();

            adapter.submitSignature('0xsig');
            const signedMode = { mode: 1, metadataHash: '0x' + 'ab'.repeat(32) };
            expect((await signing).signedMode).toEqual(signedMode);
        });

        it('regenerates from mode=1 to mode=0', async () => {
            const fakeProof = new Uint8Array([0xde, 0xad]);
            getOrComputeMerkleizedFacadeMock.mockReturnValue({
                getProofForExtrinsicPayload: vi.fn().mockReturnValue(fakeProof),
            });
            computeMetadataHashMock.mockReturnValue('0x' + 'ab'.repeat(32));

            const adapter = new QrSignerAdapter('sr25519');
            const request = {
                ...BASE_REQUEST,
                mode: 1,
                metadataHash: '0x' + 'ff'.repeat(32),
                withSignedTransaction: true,
            };
            const signing = adapter.signPayload(request, NETWORK);
            await adapter.payloadReady;

            expect(adapter.pendingUosPayload![2]).toBe(CMD_SIGN_TX_WITH_PROOF);

            getOrComputeMerkleizedFacadeMock.mockClear();
            const regenerated = await adapter.regeneratePayload(false);
            expect(regenerated[2]).toBe(CMD_SIGN_TX);
            expect(getOrComputeMerkleizedFacadeMock).not.toHaveBeenCalled();

            adapter.submitSignature('0xsig');
            expect((await signing).signedMode).toEqual({ mode: 0, metadataHash: undefined });
        });

        it('keeps the code and its mode when the other one cannot be made', async () => {
            computeMetadataHashMock.mockReturnValue('0x' + 'ab'.repeat(32));
            getOrComputeMerkleizedFacadeMock.mockReturnValue({
                getProofForExtrinsicPayload: () => {
                    throw new Error('no proof');
                },
            });
            const adapter = new QrSignerAdapter('sr25519');
            const signing = adapter.signPayload({ ...BASE_REQUEST, mode: 0, withSignedTransaction: true }, NETWORK);
            await adapter.payloadReady;
            const shown = adapter.pendingUosPayload;

            await expect(adapter.regeneratePayload(true)).rejects.toThrow('no proof');
            expect(adapter.pendingUosPayload).toBe(shown);

            adapter.submitSignature('0xsig');
            expect(await signing).not.toHaveProperty('signedMode');
        });

        it('keeps the last mode chosen, whichever code is ready first', async () => {
            computeMetadataHashMock.mockReturnValue('0x' + 'ab'.repeat(32));
            getOrComputeMerkleizedFacadeMock.mockReturnValue({
                getProofForExtrinsicPayload: () => new Uint8Array([0xde, 0xad]),
            });
            const metadata = await vi.mocked(fetchAndParseMetadata)({} as never, NETWORK.rpcEndpoint);
            let release!: () => void;
            vi.mocked(fetchAndParseMetadata).mockReturnValueOnce(
                new Promise((resolve) => {
                    release = () => resolve(metadata);
                }),
            );
            const adapter = new QrSignerAdapter('sr25519');
            const signing = adapter.signPayload({ ...BASE_REQUEST, mode: 0, withSignedTransaction: true }, NETWORK);
            await adapter.payloadReady;

            const withProof = adapter.regeneratePayload(true);
            await adapter.regeneratePayload(false);
            release();
            await withProof;
            expect(adapter.pendingUosPayload![2]).toBe(CMD_SIGN_TX);

            adapter.submitSignature('0xsig');
            expect(await signing).not.toHaveProperty('signedMode');
        });

        it('leaves the next signature alone when a code comes after its own', async () => {
            computeMetadataHashMock.mockReturnValue('0x' + 'ab'.repeat(32));
            getOrComputeMerkleizedFacadeMock.mockReturnValue({
                getProofForExtrinsicPayload: () => new Uint8Array([0xde, 0xad]),
            });
            const metadata = await vi.mocked(fetchAndParseMetadata)({} as never, NETWORK.rpcEndpoint);
            let release!: () => void;
            vi.mocked(fetchAndParseMetadata).mockReturnValueOnce(
                new Promise((resolve) => {
                    release = () => resolve(metadata);
                }),
            );
            const adapter = new QrSignerAdapter('sr25519');
            const request = { ...BASE_REQUEST, mode: 0, withSignedTransaction: true };
            const inner = adapter.signPayload(request, NETWORK);
            await adapter.payloadReady;
            const late = adapter.regeneratePayload(true);
            adapter.submitSignature('0xinner');
            await inner;

            const wrapper = adapter.signPayload({ ...request, method: '0x0401' }, NETWORK);
            await adapter.payloadReady;
            release();
            await late;
            adapter.submitSignature('0xwrapper');
            expect(await wrapper).not.toHaveProperty('signedMode');
        });

        it('keeps the mode of a site that takes the signature alone', async () => {
            const adapter = new QrSignerAdapter('sr25519');
            const signing = adapter.signPayload({ ...BASE_REQUEST, mode: 0 }, NETWORK);
            await adapter.payloadReady;
            const asked = adapter.pendingUosPayload;
            expect(await adapter.regeneratePayload(true)).toBe(asked);
            adapter.submitSignature('0xsig');
            expect(await signing).toEqual({ signature: '0xsig', signedTransaction: undefined });
        });

        it('throws when no active signing session', async () => {
            const adapter = new QrSignerAdapter('sr25519');
            await expect(adapter.regeneratePayload(true)).rejects.toThrow('No active signing session');
        });

        it('returns raw-message payload unchanged (mode-agnostic CMD_SIGN_MSG)', async () => {
            const adapter = new QrSignerAdapter('sr25519');
            const promise = adapter.signRaw(
                { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', data: '0xdeadbeef', type: 'bytes' },
                NETWORK,
            );
            await adapter.payloadReady;

            const original = new Uint8Array(adapter.pendingUosPayload!);
            const regenerated = await adapter.regeneratePayload(true);
            expect(new Uint8Array(regenerated)).toEqual(original);

            adapter.submitSignature('0xsig');
            await promise;
        });

        it('is idempotent when mode is already the same', async () => {
            const adapter = new QrSignerAdapter('sr25519');
            const request = { ...BASE_REQUEST, mode: 0 };
            void adapter.signPayload(request, NETWORK);
            await adapter.payloadReady;

            const original = new Uint8Array(adapter.pendingUosPayload!);
            const regenerated = await adapter.regeneratePayload(false);
            expect(new Uint8Array(regenerated)).toEqual(original);

            adapter.submitSignature('0xsig');
        });
    });
});

describe('QrSigningCancelledError', () => {
    it('has correct name', () => {
        const err = new QrSigningCancelledError();
        expect(err.name).toBe('QrSigningCancelledError');
    });

    it('has correct default message', () => {
        const err = new QrSigningCancelledError();
        expect(err.message).toBe('QR signing was cancelled.');
    });

    it('accepts custom message', () => {
        const err = new QrSigningCancelledError('Custom message');
        expect(err.message).toBe('Custom message');
    });

    it('is instance of Error', () => {
        expect(new QrSigningCancelledError()).toBeInstanceOf(Error);
    });
});
