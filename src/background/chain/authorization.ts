/** Decode the actual signer; Raw authorization is never inferred from its carrier signature. */
import { encodeAddress } from '@polkadot/util-crypto';
import { CRYPTO_PROFILES, loadCryptoSdk, type CryptoProfile } from '../../platform/subtensor-crypto';
import { canonicalizeAccountAddress } from '../../shared/identity';
import { BITTENSOR_SS58_PREFIX } from '../../shared/constants';
import type { ChainHandle } from './index';
import { RPC_METHODS } from './consts';
import { PALLETS, STORAGE } from './pallets';
import { parseMetadataHex } from './metadata';

/** Where the chain holds the generation and the commitment that a rotating account signs with next. */
export function authorityStorage(profile: CryptoProfile) {
    return CRYPTO_PROFILES[profile].authorization === 'subtensor-authorization-v1'
        ? STORAGE.HashedAccounts.Accounts
        : STORAGE.HashedAccounts.MlDsaAccounts;
}

/** Check finalized metadata before accessing storage absent from older runtimes. */
export async function requireCryptoNetworkSupport(chain: ChainHandle, blockHash: string, profile?: CryptoProfile) {
    return (await requireCryptoNetworkProfiles(chain, blockHash, profile ? [profile] : [])).version;
}

/** Returns the requested profiles the finalized runtime supports; rejects when none are usable. */
export async function requireCryptoNetworkProfiles(
    chain: ChainHandle,
    blockHash: string,
    profiles: readonly CryptoProfile[],
) {
    if (!blockHash) throw new Error('Finalized state is unavailable.');
    const [metadata, version] = await Promise.all([
        chain.getMetadataAtBlock(blockHash),
        chain.request(RPC_METHODS.state_getRuntimeVersion, [blockHash]) as Promise<{
            specVersion: number;
            transactionVersion: number;
        }>,
    ]);
    const unsupported = () =>
        Object.assign(new Error('This network does not support this account type yet.'), {
            i18nKey: 'accounts:recovery.networkUnsupported',
        });
    const {
        raw,
        unified: { pallets },
    } = parseMetadataHex(metadata);
    if (
        !pallets.some((pallet) => pallet.name === PALLETS.HashedAccounts) ||
        !pallets
            .find((pallet) => pallet.name === PALLETS.AdminUtils)
            ?.storage?.items.some((entry) => entry.name === STORAGE.AdminUtils.HashedAccountsEnabled)
    )
        throw unsupported();
    let supported: CryptoProfile[] = [];
    if (profiles.length) {
        const sdk = await loadCryptoSdk();
        const runtime = new sdk.Runtime(raw, version.specVersion, version.transactionVersion);
        try {
            supported = profiles.filter((profile) => runtime.supportsProfile(CRYPTO_PROFILES[profile].code));
        } finally {
            runtime.free();
        }
        if (!supported.length) throw unsupported();
    }
    if ((await chain.getStorage(PALLETS.AdminUtils, STORAGE.AdminUtils.HashedAccountsEnabled, [], blockHash)) !== true)
        throw Object.assign(new Error('Account authorization is not enabled on this network.'), {
            i18nKey: 'accounts:recovery.networkDisabled',
        });
    return { version, profiles: supported };
}

export async function decodeExtrinsicSigner(decoded: { type: string; address?: unknown }): Promise<
    | {
          address: string;
          profile?: CryptoProfile;
          generation?: bigint;
      }
    | undefined
> {
    if (decoded.type !== 'signed') return undefined;
    let address = decoded.address;
    if (address && typeof address === 'object' && 'type' in address) {
        const carrier = address as { type: string; value?: unknown };
        if (carrier.type === 'Raw') {
            if (!(carrier.value instanceof Uint8Array)) throw new Error('Invalid authorization carrier.');
            const sdk = await loadCryptoSdk();
            const info = new sdk.AuthorizationInfo(carrier.value);
            try {
                const profile = (Object.keys(CRYPTO_PROFILES) as CryptoProfile[]).find(
                    (profile) => CRYPTO_PROFILES[profile].code === info.profile,
                );
                if (!profile) throw new Error('Unknown authorization profile.');
                return {
                    address: encodeAddress(info.accountId, BITTENSOR_SS58_PREFIX),
                    profile,
                    generation: info.generation,
                };
            } finally {
                info.free();
            }
        }
        if (carrier.type !== 'Id') throw new Error('Unsupported signer address.');
        address = carrier.value;
    }
    if (address instanceof Uint8Array) address = encodeAddress(address, BITTENSOR_SS58_PREFIX);
    if (typeof address !== 'string' || !canonicalizeAccountAddress(address)) throw new Error('Invalid signer account.');
    return { address };
}
