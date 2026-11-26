/**
 * Ledger transport layer in the service worker: adapter.
 *
 * PAPI-only: uses ChainHandle for metadata resolution.
 */
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsU8a, signatureVerify } from '@polkadot/util-crypto';
import { LEDGER_APPROVAL_TIMEOUT_MS, LEDGER_SIGNING_BUFFER_MS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { signableMessageBytes } from '../../domain/accounts';
import type { LedgerSigner, NetworkConfig, SignPayloadRequest, SignRawRequest, VaultAccount } from '../../shared/types';
import { KIND } from '../../shared/types';
import { buildSignedExtrinsic, buildSignedExtrinsicParamsFromRequest } from '../signing/build-extrinsic';
import type { SignerAdapter, SignPayloadResult } from '../signing';
import { ledgerService, type LedgerDeviceVerify } from './service';
import { createLedgerSigningPayload, createMerkleized } from './signing';
import { getChainHandle } from '../chain';
import { fromHex, toHex } from '@polkadot-api/utils';

function isLedgerAccount(account: VaultAccount): account is VaultAccount & { signer: LedgerSigner } {
    return account.signer.kind === KIND.ledger;
}

function normalizeLedgerPayloadSignature(signature: string): `0x${string}` {
    const sig = signature.trim().toLowerCase();
    if (/^0x[0-9a-f]{128}$/.test(sig)) {
        return `0x00${sig.slice(2)}` as `0x${string}`;
    }
    return sig as `0x${string}`;
}

/** `SignerAdapter` implementation that talks to the device via `LedgerService`. */
export class LedgerSignerAdapter implements SignerAdapter {
    readonly isHardware = true;
    readonly signerKind = 'ledger' as const;
    readonly signingTimeoutMs = LEDGER_APPROVAL_TIMEOUT_MS + LEDGER_SIGNING_BUFFER_MS;
    private accountIndex: number;
    private addressOffset: number;
    private publicKeyHex: string;
    private deviceName?: string;

    constructor(account: VaultAccount) {
        if (!isLedgerAccount(account)) {
            throw new Error('Ledger account metadata is missing.');
        }

        const signer = account.signer as LedgerSigner;
        this.accountIndex = Number(signer.ledgerAccountIndex);
        this.addressOffset = Number(signer.ledgerAddressOffset);
        this.publicKeyHex = signer.publicKeyHex;
        this.deviceName = signer.ledgerDeviceName;

        if (!Number.isInteger(this.accountIndex) || this.accountIndex < 0) {
            throw new Error('Ledger account index is invalid.');
        }
        if (!Number.isInteger(this.addressOffset) || this.addressOffset < 0) {
            throw new Error('Ledger address offset is invalid.');
        }
    }

    static fromPublicMetadata(info: {
        ledgerAccountIndex: number;
        ledgerAddressOffset: number;
        publicKeyHex: string;
        ledgerDeviceName?: string;
    }): LedgerSignerAdapter {
        const instance = Object.create(LedgerSignerAdapter.prototype) as LedgerSignerAdapter;
        Object.defineProperty(instance, 'isHardware', { value: true, writable: false });
        Object.defineProperty(instance, 'signerKind', { value: 'ledger', writable: false });
        Object.defineProperty(instance, 'signingTimeoutMs', {
            value: LEDGER_APPROVAL_TIMEOUT_MS + LEDGER_SIGNING_BUFFER_MS,
            writable: false,
        });

        const accountIndex = Number(info.ledgerAccountIndex);
        const addressOffset = Number(info.ledgerAddressOffset);
        if (!Number.isInteger(accountIndex) || accountIndex < 0) {
            throw new Error('Ledger account index is invalid.');
        }
        if (!Number.isInteger(addressOffset) || addressOffset < 0) {
            throw new Error('Ledger address offset is invalid.');
        }
        if (!info.publicKeyHex) {
            throw new Error('Ledger public key is missing.');
        }

        (instance as unknown as { accountIndex: number }).accountIndex = accountIndex;
        (instance as unknown as { addressOffset: number }).addressOffset = addressOffset;
        (instance as unknown as { publicKeyHex: string }).publicKeyHex = info.publicKeyHex;
        (instance as unknown as { deviceName?: string }).deviceName = info.ledgerDeviceName;

        return instance;
    }

    private get deviceVerify(): LedgerDeviceVerify {
        return { expectedPublicKeyHex: this.publicKeyHex, deviceName: this.deviceName };
    }

    private async ensureLedgerMetadataContext(
        request: SignPayloadRequest,
        rpcEndpoint: string,
    ): Promise<SignPayloadRequest> {
        const next: SignPayloadRequest = { ...request, mode: 1 };

        if (!next.metadataBytesHex) {
            if (next.metadataRpc) {
                next.metadataBytesHex = next.metadataRpc;
            } else {
                try {
                    const chain = await getChainHandle(rpcEndpoint);
                    next.metadataBytesHex = chain.getMetadataHex();
                } catch (err) {
                    debug('[ledger-adapter]', 'getChainHandle for metadata context failed', errDetail(err));
                    throw err;
                }
            }
        }

        if (!next.metadataHash && next.metadataBytesHex) {
            const metadataBytes = fromHex(next.metadataBytesHex);
            const merkleized = createMerkleized(metadataBytes);
            next.metadataHash = toHex(merkleized.digest());
        }

        return next;
    }

    async signPayload(request: SignPayloadRequest, network: NetworkConfig): Promise<SignPayloadResult> {
        const normalized = await this.ensureLedgerMetadataContext(request, network.rpcEndpoint);
        const payload = await createLedgerSigningPayload(normalized, network);
        const rawSig = await ledgerService.signPayloadWithMetadata(
            payload.payloadToSign,
            payload.metadataProof,
            this.accountIndex,
            this.addressOffset,
            this.deviceVerify,
        );

        const verifyRaw = signatureVerify(payload.payloadToSign, rawSig, this.publicKeyHex);
        const verifyHashed = signatureVerify(blake2AsU8a(payload.payloadToSign), rawSig, this.publicKeyHex);
        debug('[ledger-signature]', {
            event: 'verify',
            accountIndex: this.accountIndex,
            addressOffset: this.addressOffset,
            payloadLen: payload.payloadToSign.length,
            verifyRaw: verifyRaw.isValid,
            verifyHashed: verifyHashed.isValid,
            cryptoRaw: verifyRaw.crypto,
            cryptoHashed: verifyHashed.crypto,
            requestMode: normalized.mode ?? 0,
            requestMetadataHash: normalized.metadataHash ?? null,
            publicKeyHex: this.publicKeyHex,
            signature: rawSig,
        });

        if (!verifyRaw.isValid && !verifyHashed.isValid) {
            throw new Error('Ledger post-sign verification failed: signature does not match the expected public key.');
        }

        const signature = normalizeLedgerPayloadSignature(rawSig);

        let signedTransaction: string | undefined;
        if (request.withSignedTransaction) {
            signedTransaction = await buildSignedExtrinsic(
                buildSignedExtrinsicParamsFromRequest(normalized, signature, normalized.mode, normalized.metadataHash),
                network.rpcEndpoint,
            );
        }

        return { signature, signedTransaction };
    }

    async signRaw(request: SignRawRequest, _network: NetworkConfig): Promise<string> {
        const rawSig = await ledgerService.signRaw(
            signableMessageBytes(request.data),
            this.accountIndex,
            this.addressOffset,
            this.deviceVerify,
        );
        // LedgerGeneric (@polkadot/hw-ledger) returns ed25519 raw signatures
        // as 65 bytes with a type-prefix byte (0x00). dApps and strict
        // verifiers (e.g. Signet SIWS) expect the unprefixed 64-byte
        // signature. Talisman does the same in useLedgerPolkadot.ts:
        //   signature.slice(1) // skip first byte (sig type) or signatureVerify fails
        const bytes = hexToU8a(rawSig);
        return bytes.length === 65 ? u8aToHex(bytes.subarray(1)) : rawSig;
    }
}
