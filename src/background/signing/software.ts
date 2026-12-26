import { SDK_PQ_MESSAGE_UNSUPPORTED } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { answered } from '../utils';
import { SerialTaskQueue } from '../concurrency';
import { canonicalizeAccountAddress } from '../permissions/identity';
import { isCryptoProfile, isPostQuantumProfile } from '../../domain/subtensor-crypto/types';
/**
 * Tx signing pipeline: software.
 */
import { buildSigningKey, signPayloadWithKey, signRawWithKey } from '../../domain/accounts';
import type {
    AccountSigningKey,
    NetworkConfig,
    SignPayloadRequest,
    SignRawRequest,
    VaultAccount,
} from '../../shared/types';
import { SOFTWARE_SIGNING_TIMEOUT_MS } from '../../shared/constants';
import { buildSignedExtrinsic, buildSignedExtrinsicParamsFromRequest } from './build-extrinsic';
import type { SignerAdapter, SignPayloadResult, AdapterRawResult } from './types';

import { signSubtensorPayload, signSubtensorRaw, type PreparedCryptoContext } from './subtensor';

type ContextResolver = (
    network: NetworkConfig,
    mode: 'payload' | 'raw',
    offset: bigint,
) => Promise<PreparedCryptoContext>;
const signingQueues = new Map<string, { queue: SerialTaskQueue; users: number }>();

export class SoftwareSignerAdapter implements SignerAdapter {
    assertActive?: () => void;
    private recheckPrepared?: () => Promise<void>;
    private signingScopeActive = true;
    async recheck(): Promise<void> {
        try {
            this.assertActive?.();
            await answered(this.recheckPrepared?.() ?? Promise.resolve(), 'Signing authority', this.signingTimeoutMs);
        } catch (error) {
            debug('[signing]', 'authority recheck failed', errDetail(error));
            if (error instanceof Error)
                Object.assign(error, {
                    i18nKey: (error as Error & { i18nKey?: string }).i18nKey ?? 'accounts:messageAuthority.unavailable',
                });
            throw error;
        }
    }

    get authorizationProfile() {
        return isCryptoProfile(this.account.cryptoType) ? this.account.cryptoType : undefined;
    }
    readonly isHardware = false;
    readonly signerKind = 'software' as const;
    readonly signingTimeoutMs = SOFTWARE_SIGNING_TIMEOUT_MS;

    constructor(
        private account: VaultAccount,
        private walletKey?: () => AccountSigningKey | undefined,
        private cryptoContext?: PreparedCryptoContext,
        private resolveContext?: ContextResolver,
        private queueHeld = false,
    ) {}

    async signPayload(
        request: SignPayloadRequest,
        network: NetworkConfig,
        generationOffset = 0n,
    ): Promise<SignPayloadResult> {
        this.assertActive?.();
        if (this.resolveContext)
            return this.withPreparedContext(network, 'payload', generationOffset, (context) =>
                signSubtensorPayload(context, request, network),
            );
        if (this.cryptoContext) return signSubtensorPayload(this.cryptoContext, request, network);
        if (isCryptoProfile(this.account.cryptoType))
            throw Object.assign(new Error('Versioned accounts require a prepared signing context.'), {
                i18nKey: 'common:operationFailed',
            });
        const signature = await this.withKey((key) => signPayloadWithKey(key, request, network));

        let signedTransaction: string | undefined;
        if (request.withSignedTransaction) {
            signedTransaction = await buildSignedExtrinsic(
                buildSignedExtrinsicParamsFromRequest(request, signature, request.mode, request.metadataHash),
                network.rpcEndpoint,
            );
        }

        return { signature, signedTransaction };
    }

    async signRaw(request: SignRawRequest, network: NetworkConfig): Promise<AdapterRawResult> {
        if (isPostQuantumProfile(this.account.cryptoType))
            throw Object.assign(new Error(SDK_PQ_MESSAGE_UNSUPPORTED), {
                i18nKey: 'accounts:messageAuthority.unsupported',
            });
        this.assertActive?.();
        if (this.resolveContext)
            return this.withPreparedContext(network, 'raw', 0n, (context) =>
                signSubtensorRaw(context, request, network),
            );
        if (this.cryptoContext) return signSubtensorRaw(this.cryptoContext, request, network);
        if (isCryptoProfile(this.account.cryptoType))
            throw Object.assign(new Error('Versioned accounts require a prepared signing context.'), {
                i18nKey: 'common:operationFailed',
            });
        return this.withKey((key) => signRawWithKey(key, request));
    }

    /** Signs with a copy of its own, wiped at once: any write of the vault wipes the key of the wallet and makes another. */
    private async withKey<T>(sign: (key: AccountSigningKey) => Promise<T>): Promise<T> {
        const held = this.walletKey?.();
        const key = held
            ? { ...held, publicKey: held.publicKey.slice(), secretKey: held.secretKey.slice() }
            : buildSigningKey(this.account);
        try {
            return await sign(key);
        } finally {
            key.secretKey.fill(0);
            key.publicKey.fill(0);
        }
    }
    async runExclusiveSigning<T>(
        network: NetworkConfig,
        operation: (adapter: SignerAdapter) => Promise<T>,
    ): Promise<T> {
        if (this.queueHeld || !this.resolveContext) return operation(this);
        return this.runQueued(network, async () => {
            const scoped = new SoftwareSignerAdapter(
                this.account,
                this.walletKey,
                this.cryptoContext,
                this.resolveContext,
                true,
            );
            scoped.assertActive = this.assertActive;
            try {
                const result = await operation(scoped);
                this.recheckPrepared = scoped.recheckPrepared;
                return result;
            } finally {
                // A timeout ends the caller scope even if an RPC resolver settles later.
                scoped.signingScopeActive = false;
            }
        });
    }

    private async runQueued<T>(network: NetworkConfig, operation: () => Promise<T>): Promise<T> {
        if (this.queueHeld) return operation();
        const id = `${network.genesisHash.toLowerCase()}:${canonicalizeAccountAddress(this.account.address)}`;
        let entry = signingQueues.get(id);
        if (!entry) {
            entry = { queue: new SerialTaskQueue(), users: 0 };
            signingQueues.set(id, entry);
        }
        entry.users++;
        try {
            return await entry.queue.run(operation);
        } finally {
            if (--entry.users === 0) signingQueues.delete(id);
        }
    }

    private assertSigningScope(): void {
        if (!this.signingScopeActive)
            throw Object.assign(new Error('Signing scope ended.'), { i18nKey: 'accounts:messageAuthority.changed' });
    }

    private async withPreparedContext<T>(
        network: NetworkConfig,
        mode: 'payload' | 'raw',
        offset: bigint,
        sign: (context: PreparedCryptoContext) => Promise<T>,
    ): Promise<T> {
        return this.runQueued(network, async () => {
            try {
                this.assertSigningScope();
                const context = await answered(
                    this.resolveContext!(network, mode, offset),
                    'Signing context',
                    this.signingTimeoutMs,
                );
                this.assertSigningScope();
                await answered(context.recheck?.() ?? Promise.resolve(), 'Signing authority', this.signingTimeoutMs);
                this.assertSigningScope();
                const result = await sign(context);
                await answered(context.recheck?.() ?? Promise.resolve(), 'Signing authority', this.signingTimeoutMs);
                this.assertSigningScope();
                context.assertActive();
                this.recheckPrepared = context.recheck;
                return result;
            } catch (error) {
                debug('[signing]', 'prepared signing failed', errDetail(error));
                if (error instanceof Error)
                    Object.assign(error, {
                        i18nKey:
                            (error as Error & { i18nKey?: string }).i18nKey ?? 'accounts:messageAuthority.unavailable',
                    });
                throw error;
            }
        });
    }
}
