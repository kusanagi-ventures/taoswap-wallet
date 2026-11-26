import { decodeExtrinsicSigner, requireCryptoNetworkSupport } from './authorization';
/** Finalized recipient registration and economic outcome verification. */
import { fromHex, toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { decodeReceivingAddress } from '../../platform/subtensor-crypto';
import { canonicalizeAccountAddress, accountAddressesEqual } from '../../shared/identity';
import type { NetworkConfig, TxOperationStatus } from '../../shared/types';
import type { TranslatableString } from '../../shared/translatable';
import { getChainHandle, RPC_METHODS, type ChainHandle, type InclusionEvent } from './index';
import { SDK_GENERATION_BYTES, BITTENSOR_SS58_PREFIX } from '../../shared/constants';
import { PALLETS, CALLS, STORAGE } from './pallets';

/** Convert SDK public bytes to the PAPI fixed-byte representation; PAPI owns SCALE encoding. */
export function buildRecipientRegistrationCall(
    chain: Pick<ChainHandle, 'buildCall'>,
    receiver: Awaited<ReturnType<typeof decodeReceivingAddress>>,
    method: typeof CALLS.HashedAccounts.register | typeof CALLS.HashedAccounts.check_registered,
): Uint8Array {
    return chain.buildCall(PALLETS.HashedAccounts, method, {
        descriptor: {
            ...receiver.registrationDescriptor,
            value: {
                ...receiver.registrationDescriptor.value,
                initial_commitment: toHex(receiver.registrationDescriptor.value.initial_commitment),
            },
        },
    });
}

/** Verify an already-agreed PAPI-decoded guard against the destination's finalized immutable descriptor.
 * The destination/descriptor binding was validated by the SDK before the call was agreed.
 * Generation and current commitment intentionally do not participate in receiving identity.
 */
export async function readRegisteredRecipientGuard(
    chain: ChainHandle,
    address: string,
    descriptor: { type: string; value: unknown },
    network: Pick<NetworkConfig, 'genesisHash' | 'rpcEndpoint'>,
    pinnedBlockHash?: string,
): Promise<void> {
    if (!canonicalizeAccountAddress(address) || !['Classical', 'MlDsa65', 'Falcon'].includes(descriptor.type))
        throw new Error('Recipient descriptor mismatch.');
    const genesis = await chain.request(RPC_METHODS.chain_getBlockHash, [0]);
    if (typeof genesis !== 'string' || genesis.toLowerCase() !== network.genesisHash.toLowerCase())
        throw new Error('Network mismatch.');
    const blockHash = pinnedBlockHash ?? ((await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string);
    if (!blockHash) throw new Error('Finalized state is unavailable.');
    await requireCryptoNetworkSupport(chain, blockHash);
    const record = (await chain.getStorage(
        PALLETS.HashedAccounts,
        descriptor.type === 'Classical' ? STORAGE.HashedAccounts.Accounts : STORAGE.HashedAccounts.MlDsaAccounts,
        [address],
        blockHash,
    )) as { descriptor: unknown } | undefined;
    if (!record) throw new Error('Recipient registration is required.');
    const expected = chain.buildCall(PALLETS.HashedAccounts, CALLS.HashedAccounts.check_registered, { descriptor });
    const actual = chain.buildCall(PALLETS.HashedAccounts, CALLS.HashedAccounts.check_registered, {
        descriptor: { type: descriptor.type, value: record.descriptor },
    });
    if (!u8aEq(expected, actual)) throw new Error('Recipient descriptor mismatch.');
}

/** Finalized descriptor equality is independent of the recipient's advancing generation. */
export async function readRecipientRegistration(
    recipient: string,
    network: Pick<NetworkConfig, 'genesisHash' | 'rpcEndpoint'>,
    pinnedChain?: ChainHandle,
    pinnedBlockHash?: string,
) {
    if (!recipient.startsWith('tao_')) {
        if (!canonicalizeAccountAddress(recipient)) throw new Error('Invalid receiving address.');
        return { status: 'not_required' as const, recipient, address: recipient };
    }
    const receiver = await decodeReceivingAddress(recipient);
    const address = encodeAddress(receiver.accountId, BITTENSOR_SS58_PREFIX);
    const chain = pinnedChain ?? (await getChainHandle(network.rpcEndpoint));
    const genesis = await chain.request(RPC_METHODS.chain_getBlockHash, [0]);
    if (typeof genesis !== 'string' || genesis.toLowerCase() !== network.genesisHash.toLowerCase())
        throw new Error('Network mismatch.');
    const blockHash = pinnedBlockHash ?? ((await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string);
    if (!blockHash) throw new Error('Finalized state is unavailable.');
    const version = await requireCryptoNetworkSupport(chain, blockHash, receiver.profile);
    const entry =
        receiver.registrationDescriptor.type === 'Classical'
            ? STORAGE.HashedAccounts.Accounts
            : STORAGE.HashedAccounts.MlDsaAccounts;
    const raw = await chain.request(RPC_METHODS.state_getStorage, [
        chain.buildStorageKey(PALLETS.HashedAccounts, entry, [address]),
        blockHash,
    ]);
    if (
        raw !== null &&
        (typeof raw !== 'string' ||
            fromHex(raw).length !==
                receiver.descriptor.length +
                    SDK_GENERATION_BYTES +
                    receiver.registrationDescriptor.value.initial_commitment.length ||
            !u8aEq(fromHex(raw).subarray(0, receiver.descriptor.length), receiver.descriptor))
    )
        throw new Error('Recipient descriptor mismatch.');
    return {
        status: raw == null ? ('registration_required' as const) : ('registered' as const),
        recipient: receiver.receivingAddress,
        address,
        receiver,
        blockHash,
        version,
        chain,
    };
}

/** Called only after positive scoped dispatch and canonical finalized inclusion evidence. */
export async function verifyRecipientRegistration(
    chain: ChainHandle,
    network: Pick<NetworkConfig, 'genesisHash' | 'rpcEndpoint'>,
    context: NonNullable<TxOperationStatus['registration']>,
    evidence: { events?: InclusionEvent[]; callDataHex?: string; signer?: { type: string; address?: unknown } },
): Promise<TranslatableString> {
    const events = evidence.events;
    const signer = evidence.signer ? await decodeExtrinsicSigner(evidence.signer) : undefined;
    if (
        !context ||
        typeof context.recipient !== 'string' ||
        !context.recipient.startsWith('tao_') ||
        typeof context.sponsorAddress !== 'string' ||
        !canonicalizeAccountAddress(context.sponsorAddress) ||
        typeof context.depositRao !== 'string' ||
        !/^(0|[1-9][0-9]*)$/.test(context.depositRao) ||
        !signer ||
        !accountAddressesEqual(signer.address, context.sponsorAddress) ||
        !Array.isArray(events) ||
        !events.some(({ event }) => event.section === 'system' && event.method === 'ExtrinsicSuccess')
    )
        throw new Error('Registration evidence is unavailable.');
    const registered = await readRecipientRegistration(context.recipient, network, chain);
    if (registered.status !== 'registered') throw new Error('Finalized recipient registration could not be verified.');
    const expectedCall = buildRecipientRegistrationCall(chain, registered.receiver, CALLS.HashedAccounts.register);
    if (evidence.callDataHex !== toHex(expectedCall)) throw new Error('Registration call does not match the receipt.');
    const registrations = events.filter(
        ({ event }) =>
            event.section === 'hashedAccounts' && (event.method === 'Registered' || event.method === 'RegisteredMlDsa'),
    );
    if (registrations.length === 0) {
        // The pinned register call emits no event only for an identical pre-existing descriptor.
        return { key: 'accounts:recipientRegistration.alreadyRegistered' };
    }
    const event = registrations[0].event;
    const expectedMethod =
        registered.receiver.registrationDescriptor.type === 'Classical' ? 'Registered' : 'RegisteredMlDsa';
    const { account, sponsor, deposit } = event.data;
    if (
        registrations.length !== 1 ||
        event.method !== expectedMethod ||
        typeof account !== 'string' ||
        typeof sponsor !== 'string' ||
        !accountAddressesEqual(account, registered.address) ||
        !accountAddressesEqual(sponsor, context.sponsorAddress) ||
        (typeof deposit !== 'bigint' && typeof deposit !== 'number' && typeof deposit !== 'string') ||
        String(deposit) !== context.depositRao
    )
        throw new Error('Registration reserve could not be verified.');
    return { key: 'accounts:recipientRegistration.finality' };
}
