import { REVIEW_CHANGED_ERROR } from '../../shared/tx-messages';
import type { NetworkConfig, VaultAccountPublicInfo } from '../../shared/types';
import type { VaultManager } from '../vault-manager';

/** What tells the wallet that is open from another. */
export type OpenVault = Pick<VaultManager, 'unlockedState' | 'signingSessionRevision'>;

/** Throws once what it holds to is gone, or on another network than the one named. */
export type SessionCheck = (network: NetworkConfig | undefined) => void;

export const sessionChanged = (): Error =>
    Object.assign(new Error('Signing session changed.'), { i18nKey: REVIEW_CHANGED_ERROR });

/** Holds what is asked now to the open wallet, until it is locked, replaced, given another password or left by the signer. */
export function holdSession(vault: OpenVault, signer?: VaultAccountPublicInfo): SessionCheck {
    const { signingSessionRevision } = vault;
    const held = signer && { ...signer };
    return (network) => {
        const { unlockedState: state } = vault;
        const isSame =
            vault.signingSessionRevision === signingSessionRevision &&
            state?.settings.network.genesisHash === network?.genesisHash &&
            state?.settings.network.rpcEndpoint === network?.rpcEndpoint &&
            (!held ||
                state?.accounts.some(
                    ({ id, address, cryptoType }) =>
                        id === held.id && address === held.address && cryptoType === held.cryptoType,
                ));
        if (!isSame) throw sessionChanged();
    };
}
