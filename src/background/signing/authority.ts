import { SDK_PQ_MESSAGE_UNSUPPORTED } from '../../shared/constants';
/** Finalized authority resolution for the existing software signing adapter. */
import { decodeAddress } from '@polkadot/util-crypto';
import { hexToU8a, u8aEq } from '@polkadot/util';
import type { NetworkConfig, VaultAccount } from '../../shared/types';
import { SDK_U64_MAX } from '../../shared/constants';
import { recoverySecret } from '../../domain/subtensor-crypto/recovery';
import {
    CRYPTO_PROFILES,
    isCryptoProfile,
    withCryptoKey,
    readCryptoIdentity,
    requireU64,
} from '../../platform/subtensor-crypto';
import { PALLETS, STORAGE } from '../chain/pallets';
import { getChainHandle, RPC_METHODS } from '../chain';
import type { PreparedCryptoContext } from './subtensor';
import { toBytes } from '../../shared/codec';
import { requireCryptoNetworkSupport } from '../chain/authorization';

export class MessageAuthorityRequiredError extends Error {
    readonly i18nKey = 'accounts:messageAuthority.error';
}

export interface AuthoritySnapshot {
    blockHash: string;
    blockNumber: bigint;
    nonce: bigint;
    specVersion?: bigint;
    transactionVersion?: bigint;
    generation: bigint;
    descriptorRecord?: Uint8Array;
    commitment?: Uint8Array;
}
function integer(value: unknown): bigint {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Unsafe chain integer.');
    if (typeof value !== 'number' && typeof value !== 'bigint' && typeof value !== 'string')
        throw new Error('Missing chain integer.');
    return requireU64(BigInt(value));
}
export async function readCryptoAuthority(
    address: string,
    profile: keyof typeof CRYPTO_PROFILES,
    network: NetworkConfig,
): Promise<AuthoritySnapshot> {
    const chain = await getChainHandle(network.rpcEndpoint);
    const genesis = await chain.request(RPC_METHODS.chain_getBlockHash, [0]);
    if (typeof genesis !== 'string' || genesis.toLowerCase() !== network.genesisHash.toLowerCase())
        throw new Error('Network mismatch.');
    const blockHash = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
    const version = await requireCryptoNetworkSupport(chain, blockHash, profile);
    const config = CRYPTO_PROFILES[profile];
    const entry =
        config.authorization === 'subtensor-authorization-v1'
            ? STORAGE.HashedAccounts.Accounts
            : STORAGE.HashedAccounts.MlDsaAccounts;
    const [header, account, record, pending] = await Promise.all([
        chain.request(RPC_METHODS.chain_getHeader, [blockHash]) as Promise<{ number: string }>,
        chain.getStorage(PALLETS.System, STORAGE.System.Account, [address], blockHash) as Promise<{ nonce: unknown }>,
        chain.getStorage(PALLETS.HashedAccounts, entry, [address], blockHash) as Promise<
            { generation: unknown; commitment: unknown } | undefined
        >,
        chain.request(RPC_METHODS.system_accountNextIndex, [address]),
    ]);
    const nonce = integer(account.nonce);
    if (config.mode === 'rotating' && integer(pending) !== nonce)
        throw Object.assign(new Error('Wait for the pending transaction to finalize before signing.'), {
            i18nKey: 'accounts:messageAuthority.pending',
        });
    const generation = config.mode === 'fixed' ? 0n : record ? integer(record.generation) : 0n;
    const raw = record
        ? await chain.request(RPC_METHODS.state_getStorage, [
              chain.buildStorageKey(PALLETS.HashedAccounts, entry, [address]),
              blockHash,
          ])
        : undefined;
    return {
        blockHash,
        specVersion: integer(version.specVersion),
        transactionVersion: integer(version.transactionVersion),
        blockNumber: integer(header.number),
        nonce: config.mode === 'fixed' ? integer(pending) : nonce,
        generation,
        descriptorRecord: typeof raw === 'string' ? hexToU8a(raw) : undefined,
        commitment: record ? (toBytes(record.commitment) ?? undefined) : undefined,
    };
}

export async function prepareCryptoContext(
    account: VaultAccount,
    network: NetworkConfig,
    assertActive: () => void,
    mode: 'payload' | 'raw',
    generationOffset = 0n,
): Promise<PreparedCryptoContext> {
    if (!isCryptoProfile(account.cryptoType) || account.signer.kind !== 'software' || !account.signer.recovery)
        throw new Error('Account recovery is unavailable.');
    const profile = account.cryptoType;
    if (mode === 'raw' && CRYPTO_PROFILES[profile].message === null)
        throw Object.assign(new Error(SDK_PQ_MESSAGE_UNSUPPORTED), {
            i18nKey: 'accounts:messageAuthority.unsupported',
        });
    const recovery = account.signer.recovery;
    assertActive();
    const snapshot = await readCryptoAuthority(account.address, profile, network);
    assertActive();
    const config = CRYPTO_PROFILES[profile];
    if (config.mode === 'rotating' && !snapshot.descriptorRecord)
        throw mode === 'raw'
            ? new MessageAuthorityRequiredError('Account registration must finalize before signing.')
            : new Error('Account registration must finalize before signing.');
    if (mode === 'raw' && config.message === 'subtensor-hashed-message-v1' && snapshot.generation === 0n)
        throw new MessageAuthorityRequiredError('Generation zero must be retired before signing messages.');
    if (mode === 'payload' && config.mode === 'rotating' && snapshot.generation === SDK_U64_MAX)
        throw new Error('Signing generation is exhausted.');
    const generation = config.mode === 'fixed' ? 0n : requireU64(snapshot.generation + generationOffset);
    const identity = await withCryptoKey(
        profile,
        recoverySecret(recovery),
        generation,
        readCryptoIdentity,
        assertActive,
    );
    if (!u8aEq(identity.accountId, decodeAddress(account.address))) throw new Error('Signing authority mismatch.');
    if (
        snapshot.descriptorRecord &&
        !u8aEq(identity.descriptor, snapshot.descriptorRecord.subarray(0, identity.descriptor.length))
    )
        throw new Error('Signing descriptor mismatch.');
    // A same-signer MEV inner proof uses the next generation, while checking current chain authority.
    if (snapshot.commitment && config.mode === 'rotating') {
        const current =
            generationOffset === 0n
                ? identity
                : await withCryptoKey(
                      profile,
                      recoverySecret(recovery),
                      snapshot.generation,
                      readCryptoIdentity,
                      assertActive,
                  );
        if (!u8aEq(current.currentCommitment, snapshot.commitment)) throw new Error('Signing commitment mismatch.');
    }
    const recheck = authorityRecheck(account.address, profile, network, snapshot, assertActive);
    return {
        profile,
        generation,
        descriptor: identity.descriptor,
        currentCommitment: identity.currentCommitment,
        genesisHash: network.genesisHash as `0x${string}`,
        nonce: snapshot.nonce + generationOffset,
        specVersion: snapshot.specVersion,
        transactionVersion: snapshot.transactionVersion,
        loadSecret: () => recoverySecret(recovery),
        assertActive,
        recheck,
    };
}

// This retained guard contains only public chain state and a session assertion, never recovery material.
function authorityRecheck(
    address: string,
    profile: keyof typeof CRYPTO_PROFILES,
    network: NetworkConfig,
    snapshot: AuthoritySnapshot,
    assertActive: () => void,
): () => Promise<void> {
    return async () => {
        assertActive();
        const current = await readCryptoAuthority(address, profile, network);
        assertActive();
        if (
            current.nonce !== snapshot.nonce ||
            current.specVersion !== snapshot.specVersion ||
            current.transactionVersion !== snapshot.transactionVersion ||
            current.generation !== snapshot.generation ||
            !u8aEq(current.descriptorRecord ?? new Uint8Array(), snapshot.descriptorRecord ?? new Uint8Array())
        )
            throw Object.assign(new Error('Signing terms changed. Review and approve the request again.'), {
                i18nKey: 'accounts:messageAuthority.changed',
            });
    };
}
