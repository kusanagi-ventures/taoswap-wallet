/**
 * Unit tests for signing (src/background/__tests__/signing.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { u8aWrapBytes, hexToU8a } from '@polkadot/util';
import { KIND, type NetworkConfig, type SignPayloadRequest, type VaultAccount } from '../../shared/types';

const createLedgerSigningPayloadMock = vi.fn();
const signPayloadWithMetadataMock = vi.fn();
const signRawMock = vi.fn();
const signatureVerifyMock = vi.fn();

vi.mock('../ledger/signing', () => ({
    createLedgerSigningPayload: createLedgerSigningPayloadMock,
    createMerkleized: vi.fn(),
    getOrComputeMerkleized: vi.fn(async () => ({
        digest: () => new Uint8Array([1, 2, 3, 4]),
        getProofForExtrinsicPayload: () => new Uint8Array([8, 8]),
    })),
    _resetMerkleizedCache: vi.fn(),
}));

vi.mock('../ledger/service', () => ({
    ledgerService: {
        signPayloadWithMetadata: signPayloadWithMetadataMock,
        signRaw: signRawMock,
    },
}));

vi.mock('@polkadot/util-crypto', () => ({
    signatureVerify: signatureVerifyMock,
    blake2AsU8a: (data: Uint8Array) => data,
}));

vi.mock('../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
}));

const STUB_NETWORK: NetworkConfig = {
    name: 'Test',
    rpcEndpoint: 'wss://test',
    genesisHash: `0x${'aa'.repeat(32)}`,
    chainId: 'test',
};

describe('LedgerSignerAdapter', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        createLedgerSigningPayloadMock.mockResolvedValue({
            payloadToSign: new Uint8Array([1, 2, 3]),
            metadataProof: new Uint8Array([4, 5]),
        });
        signPayloadWithMetadataMock.mockResolvedValue(`0x${'bb'.repeat(64)}`);
        signatureVerifyMock.mockReturnValue({ isValid: true, crypto: 'ed25519' });
    });

    it(
        'sets mode=1 with metadataHash and normalizes signature to MultiSignature::Ed25519',
        { timeout: 15_000 },
        async () => {
            const { LedgerSignerAdapter } = await import('../signing');

            const account: VaultAccount = {
                id: 'acct-ledger',
                label: 'Ledger',
                address: '5LedgerAddress',
                createdAt: new Date().toISOString(),
                signer: {
                    kind: KIND.ledger,
                    derivationPath: `m/44'/354'/0'/0'/0'`,
                    publicKeyHex: `0x${'11'.repeat(32)}`,
                    ledgerAccountIndex: 0,
                    ledgerAddressOffset: 0,
                },
            };

            const request: SignPayloadRequest = {
                id: 1,
                address: account.address,
                blockHash: `0x${'ab'.repeat(32)}`,
                blockNumber: '1',
                era: '0x0000',
                genesisHash: `0x${'cd'.repeat(32)}`,
                method: '0x0501',
                nonce: '0',
                specVersion: '1',
                tip: '0',
                transactionVersion: '1',
                version: 4,
                metadataBytesHex: '0xaabb',
                metadataHash: `0x${'aa'.repeat(32)}`,
            };

            const network: NetworkConfig = {
                name: 'Test',
                rpcEndpoint: 'wss://test',
                genesisHash: request.genesisHash,
                chainId: 'test',
            };

            const adapter = new LedgerSignerAdapter(account);
            const signature = await adapter.signPayload(request, network);

            const calledRequest = createLedgerSigningPayloadMock.mock.calls[0][0];
            expect(calledRequest.mode).toBe(1);
            expect(calledRequest.metadataHash).toBe(`0x${'aa'.repeat(32)}`);
            expect(calledRequest.metadataBytesHex).toBe('0xaabb');
            expect(createLedgerSigningPayloadMock.mock.calls[0][1]).toEqual(network);
            expect(signPayloadWithMetadataMock).toHaveBeenCalledWith(
                new Uint8Array([1, 2, 3]),
                new Uint8Array([4, 5]),
                0,
                0,
                { expectedPublicKeyHex: `0x${'11'.repeat(32)}`, deviceName: undefined },
            );
            expect(signature.signature).toBe(`0x00${'bb'.repeat(64)}`);
        },
    );

    it('passes deviceName through deviceVerify when ledgerDeviceName is set', async () => {
        const { LedgerSignerAdapter } = await import('../signing');

        const account: VaultAccount = {
            id: 'acct-ledger-named',
            label: 'Nano S Plus',
            address: '5LedgerAddress',
            createdAt: new Date().toISOString(),
            signer: {
                kind: KIND.ledger,
                derivationPath: `m/44'/354'/0'/0'/0'`,
                publicKeyHex: `0x${'22'.repeat(32)}`,
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
                ledgerDeviceName: 'Nano S Plus',
            },
        };

        const adapter = new LedgerSignerAdapter(account);
        // Ledger returns a 65-byte ed25519 signature (0x00 prefix + 64 bytes).
        // The adapter must strip the prefix so dApps receive a plain 64-byte sig.
        const rawSig64 = `0x${'cc'.repeat(64)}`;
        signRawMock.mockResolvedValue(`0x00${rawSig64.slice(2)}`); // 65 bytes with 0x00 prefix

        const result = await adapter.signRaw(
            { data: '0xdeadbeef', address: account.address, type: 'bytes' },
            STUB_NETWORK,
        );

        expect(signRawMock).toHaveBeenCalledWith(expect.any(Uint8Array), 0, 0, {
            expectedPublicKeyHex: `0x${'22'.repeat(32)}`,
            deviceName: 'Nano S Plus',
        });
        // Prefix stripped: adapter returns the bare 64-byte signature.
        expect(result).toBe(rawSig64);
    });

    it('signRaw passes through a 64-byte signature unchanged', async () => {
        const { LedgerSignerAdapter } = await import('../signing');

        const adapter = LedgerSignerAdapter.fromPublicMetadata({
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
            publicKeyHex: `0x${'22'.repeat(32)}`,
        });

        const bare64 = `0x${'ab'.repeat(64)}`;
        signRawMock.mockResolvedValue(bare64);

        const result = await adapter.signRaw({ data: '0xdeadbeef', address: '5Test', type: 'bytes' }, STUB_NETWORK);
        expect(result).toBe(bare64);
    });

    it('fromPublicMetadata preserves ledgerDeviceName', async () => {
        const { LedgerSignerAdapter } = await import('../signing');

        const adapter = LedgerSignerAdapter.fromPublicMetadata({
            ledgerAccountIndex: 1,
            ledgerAddressOffset: 0,
            publicKeyHex: `0x${'33'.repeat(32)}`,
            ledgerDeviceName: 'Nano X',
        });

        signRawMock.mockResolvedValue(`0x${'dd'.repeat(64)}`);
        await adapter.signRaw({ data: '0xab', address: '5Test', type: 'bytes' }, STUB_NETWORK);

        expect(signRawMock).toHaveBeenCalledWith(expect.any(Uint8Array), 1, 0, {
            expectedPublicKeyHex: `0x${'33'.repeat(32)}`,
            deviceName: 'Nano X',
        });
    });

    it('signRaw wraps payload with <Bytes> for type === bytes', async () => {
        const { LedgerSignerAdapter } = await import('../signing');

        const adapter = LedgerSignerAdapter.fromPublicMetadata({
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
            publicKeyHex: `0x${'44'.repeat(32)}`,
        });

        signRawMock.mockResolvedValue(`0x${'ee'.repeat(64)}`);
        await adapter.signRaw({ data: '0xdeadbeef', address: '5Test', type: 'bytes' }, STUB_NETWORK);

        const passedBytes = signRawMock.mock.calls[0][0] as Uint8Array;
        const expected = u8aWrapBytes(hexToU8a('0xdeadbeef'));
        expect(Buffer.from(passedBytes)).toEqual(Buffer.from(expected));
    });

    it('signRaw wraps payload with <Bytes> for type === payload too (wrap is unconditional)', async () => {
        const { LedgerSignerAdapter } = await import('../signing');

        const adapter = LedgerSignerAdapter.fromPublicMetadata({
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
            publicKeyHex: `0x${'55'.repeat(32)}`,
        });

        signRawMock.mockResolvedValue(`0x${'ff'.repeat(64)}`);
        await adapter.signRaw({ data: '0xdeadbeef', address: '5Test', type: 'payload' }, STUB_NETWORK);

        const passedBytes = signRawMock.mock.calls[0][0] as Uint8Array;
        const expected = u8aWrapBytes(hexToU8a('0xdeadbeef'));
        expect(Buffer.from(passedBytes)).toEqual(Buffer.from(expected));
    });
});
