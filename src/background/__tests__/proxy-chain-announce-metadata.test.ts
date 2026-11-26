/**
 * Unit tests for maybeWrapForProxy announcement metadata.
 *
 * A delayed proxy announce whose delegate is a multisig must record the multisig
 * address in the metadata: announcement execution resolves the signer from that
 * field, and the announcement recovery path keys cached call data by it.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { maybeWrapForProxy } from '../proxy-chain';
import type { SignPayloadRequest } from '../../shared/types';

const INNER_TRANSFER_HEX = '0x0400aabbcc';
const REAL_ADDRESS = '5RealPureProxy';
const MULTISIG_ADDRESS = '5MultisigDelegate';
const PLAIN_SIGNER = '5PlainSigner';

const mockChainHandle = {
    decodeCall: vi.fn(() => ({ palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} })),
    buildCall: vi.fn(() => new Uint8Array([0x1e, 0x03])),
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
        address: '5Requester',
        blockHash: '0x' + 'ab'.repeat(32),
        blockNumber: '0x01',
        era: '0x0000',
        genesisHash: '0x' + 'cd'.repeat(32),
        method: INNER_TRANSFER_HEX,
        nonce: '0x00',
        specVersion: '0x00000001',
        tip: '0x00',
        transactionVersion: '0x00000001',
        version: 4,
        signedExtensions: [],
    } as unknown as SignPayloadRequest;
}

const DELAYED_PROXY = { realAddress: REAL_ADDRESS, proxyType: 'Any', delay: 5 };

beforeEach(() => {
    mockChainHandle.decodeCall.mockClear();
    mockChainHandle.buildCall.mockClear();
    mockChainHandle.getNonce.mockClear();
});

describe('maybeWrapForProxy — announcement metadata', () => {
    it('records the multisig address when the announce delegate is a multisig', async () => {
        const result = await maybeWrapForProxy(
            makeRequest(),
            DELAYED_PROXY,
            'wss://test',
            MULTISIG_ADDRESS,
            MULTISIG_ADDRESS,
        );

        expect(result.announceMetadata).toBeDefined();
        expect(result.announceMetadata?.multisigAddress).toBe(MULTISIG_ADDRESS);
    });

    it('leaves the multisig address unset for a plain (non-multisig) delegate', async () => {
        const result = await maybeWrapForProxy(makeRequest(), DELAYED_PROXY, 'wss://test', PLAIN_SIGNER);

        expect(result.announceMetadata).toBeDefined();
        expect(result.announceMetadata?.multisigAddress).toBeUndefined();
    });

    it('keeps the inner call as callDataHex so announcement recovery can decode it', async () => {
        const result = await maybeWrapForProxy(
            makeRequest(),
            DELAYED_PROXY,
            'wss://test',
            MULTISIG_ADDRESS,
            MULTISIG_ADDRESS,
        );

        expect(result.announceMetadata?.callDataHex).toBe(INNER_TRANSFER_HEX);
        expect(result.announceMetadata?.realAddress).toBe(REAL_ADDRESS);
        expect(result.announceMetadata?.delegateAddress).toBe(MULTISIG_ADDRESS);
    });

    it('does not produce announcement metadata when the proxy has no delay', async () => {
        const result = await maybeWrapForProxy(
            makeRequest(),
            { realAddress: REAL_ADDRESS, proxyType: 'Any', delay: 0 },
            'wss://test',
            MULTISIG_ADDRESS,
        );

        expect(result.announceMetadata).toBeUndefined();
    });
});
