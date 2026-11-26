/**
 * Persistent setting: Polkadot Vault v7 toggle.
 *
 * When enabled, signing payloads include `mode: 1` + `metadataHash`
 * (CheckMetadataHash signed extension). Vault v7 uses this to generate
 * a Merkle proof of the runtime types, providing additional security.
 */
import { getLocalStorageValue, setLocalStorageValue } from '../platform/storage';
import { STORAGE_KEYS } from './constants';

export async function isVaultV7Enabled(): Promise<boolean> {
    const value = await getLocalStorageValue<boolean>(STORAGE_KEYS.vaultV7Enabled);
    return value !== false;
}

export async function setVaultV7Enabled(enabled: boolean): Promise<void> {
    await setLocalStorageValue(STORAGE_KEYS.vaultV7Enabled, enabled);
}
