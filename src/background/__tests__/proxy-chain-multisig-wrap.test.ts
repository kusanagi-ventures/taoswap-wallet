/**
 * Unit tests for wrapping a dApp sign request in a multisig opening approval.
 *
 * The dApp preview fee (estimateSignRequestFee) and the submitted call must come from the
 * same as_multi builder, so the wrapper has to build through buildAsMultiExtrinsic.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { maybeWrapForMultisig } from '../proxy-chain';
import type { SignPayloadRequest } from '../../shared/types';

const INNER_HEX = '0x0500';
const WRAPPED_BYTES = new Uint8Array([0x1f, 0x01, 0xff]);
const SIGNATORY = `0x${'11'.repeat(32)}`;
const OTHER_SIGNATORY = `0x${'22'.repeat(32)}`;
const MULTISIG = `0x${'99'.repeat(32)}`;

const mockChainHandle = {
    buildCall: vi.fn(() => WRAPPED_BYTES),
    getNonce: vi.fn(async () => 7),
};

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(() => Promise.resolve(mockChainHandle)),
    PALLETS: { Proxy: 'Proxy', Multisig: 'Multisig' },
    CALLS: {
        Proxy: { proxy: 'proxy', announce: 'announce' },
        Multisig: { as_multi: 'as_multi', as_multi_threshold1: 'as_multi_threshold_1' },
    },
    STORAGE: { Proxy: { Proxies: 'Proxies', Announcements: 'Announcements' } },
    CONSTANTS: { Proxy: {} },
    RPC_METHODS: { state_getStorage: 'state_getStorage' },
}));

vi.mock('../chain/transport', () => ({
    trackCallStart: vi.fn(),
    trackCallEnd: vi.fn(),
}));

vi.mock('../proxy-filter', () => ({
    getProxyFilterData: vi.fn(),
    getProxyTypeIndex: vi.fn(() => 0),
}));

function makeRequest(): SignPayloadRequest {
    return {
        address: MULTISIG,
        blockHash: '0x' + 'ab'.repeat(32),
        blockNumber: '0x01',
        era: '0x0000',
        genesisHash: '0x' + 'cd'.repeat(32),
        method: INNER_HEX,
        nonce: '0x00',
        specVersion: '0x00000001',
        tip: '0x00',
        transactionVersion: '0x00000001',
        version: 4,
        signedExtensions: [],
    } as unknown as SignPayloadRequest;
}

function multisigFor(threshold: number) {
    return {
        multisigAddress: MULTISIG,
        threshold,
        allSignatories: [SIGNATORY, OTHER_SIGNATORY],
        signatoryAddress: SIGNATORY,
    };
}

beforeEach(() => {
    mockChainHandle.buildCall.mockClear();
    mockChainHandle.getNonce.mockClear();
});

describe('maybeWrapForMultisig', () => {
    it('builds the opening as_multi through the shared builder with zero max_weight', async () => {
        const { request, callDataHex } = await maybeWrapForMultisig(makeRequest(), multisigFor(2), 'wss://test');

        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Multisig', 'as_multi', [
            2,
            [OTHER_SIGNATORY],
            undefined,
            new Uint8Array([5, 0]),
            { ref_time: 0n, proof_size: 0n },
        ]);
        expect(request.method).toBe('0x1f01ff');
        expect(request.address).toBe(SIGNATORY);
        expect(callDataHex).toBe(INNER_HEX);
    });

    it('builds as_multi_threshold1 through the shared builder for a threshold-one multisig', async () => {
        await maybeWrapForMultisig(makeRequest(), multisigFor(1), 'wss://test');

        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Multisig', 'as_multi_threshold_1', [
            [OTHER_SIGNATORY],
            new Uint8Array([5, 0]),
        ]);
    });
});
