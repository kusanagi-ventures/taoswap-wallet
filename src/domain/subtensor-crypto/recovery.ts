import { mnemonicValidate } from '@polkadot/util-crypto';
import { hexToU8a } from '@polkadot/util';
import { KIND, type VaultAccount } from '../../shared/types';
import { PQ_MNEMONIC_WORDS, VAULT_PLAINTEXT_VERSION, LEGACY_VAULT_PLAINTEXT_VERSION } from '../../shared/constants';
import { isCryptoProfile, isPostQuantumProfile, type CryptoProfile, type Recovery, type RecoverySecret } from './types';

export type ProfileAddressDeriver = (profile: CryptoProfile, recovery: Recovery) => Promise<string>;
export interface SoftwareAccountOptions {
    deriveProfileAddress?: ProfileAddressDeriver;
}

/** Reject ambiguous recovery data rather than silently dropping secret fields. */
export function validateRecovery(value: unknown, profile: CryptoProfile): Recovery {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('accounts:recovery.invalid');
    const input = value as Record<string, unknown>;
    if (input.kind === 'seed' && Object.keys(input).every((key) => key === 'kind' || key === 'seedHex')) {
        if (typeof input.seedHex !== 'string' || !/^0x[0-9a-f]{64}$/.test(input.seedHex))
            throw new Error('accounts:recovery.invalid');
        return { kind: 'seed', seedHex: input.seedHex };
    }
    if (
        input.kind === 'mnemonic' &&
        Object.keys(input).every((key) => ['kind', 'phrase', 'passphrase'].includes(key))
    ) {
        if (
            typeof input.phrase !== 'string' ||
            input.phrase.includes('/') ||
            (input.passphrase !== undefined && typeof input.passphrase !== 'string')
        )
            throw new Error('accounts:recovery.invalid');
        const phrase = input.phrase.trim().replace(/\s+/g, ' ');
        if (
            !mnemonicValidate(phrase) ||
            (isPostQuantumProfile(profile) && phrase.split(' ').length !== PQ_MNEMONIC_WORDS)
        )
            throw new Error('accounts:recovery.invalid');
        return {
            kind: 'mnemonic',
            phrase,
            ...(input.passphrase !== undefined ? { passphrase: input.passphrase as string } : {}),
        };
    }
    throw new Error('accounts:recovery.invalid');
}

export function recoveryFromInput(input: string | Recovery, profile: CryptoProfile): Recovery {
    if (typeof input !== 'string') return validateRecovery(input, profile);
    const text = input.trim();
    return validateRecovery(
        text.startsWith('0x') ? { kind: 'seed', seedHex: text.toLowerCase() } : { kind: 'mnemonic', phrase: text },
        profile,
    );
}

/** Each call owns new buffers. The SDK consumer clears them after use. */
export function recoverySecret(recovery: Recovery): RecoverySecret {
    return recovery.kind === 'seed'
        ? { kind: 'seed', bytes: hexToU8a(recovery.seedHex) }
        : {
              kind: 'mnemonic',
              bytes: new TextEncoder().encode(recovery.phrase),
              ...(recovery.passphrase !== undefined ? { password: new TextEncoder().encode(recovery.passphrase) } : {}),
          };
}

export function assertAccountRecovery(account: VaultAccount, version: 1 | 2): void {
    const profile = account.cryptoType;
    if (
        'cryptoType' in account.signer &&
        account.signer.cryptoType !== 'sr25519' &&
        account.signer.cryptoType !== 'ed25519'
    )
        throw new Error('accounts:recovery.invalid');
    if (profile !== undefined && profile !== 'sr25519' && profile !== 'ed25519' && !isCryptoProfile(profile))
        throw new Error('accounts:recovery.invalid');
    if (isCryptoProfile(profile)) {
        if (
            version !== VAULT_PLAINTEXT_VERSION ||
            account.signer.kind !== KIND.software ||
            'mnemonic' in account.signer ||
            Object.keys(account).some(
                (key) => !['id', 'label', 'address', 'createdAt', 'pinned', 'cryptoType', 'signer'].includes(key),
            ) ||
            Object.keys(account.signer).some((key) => key !== 'kind' && key !== 'recovery')
        )
            throw new Error('accounts:recovery.invalid');
        validateRecovery(account.signer.recovery, profile);
    } else if (
        'recovery' in account.signer ||
        (account.signer.kind === KIND.software && typeof account.signer.mnemonic !== 'string')
    ) {
        throw new Error('accounts:recovery.invalid');
    }
}

export function compatiblePlaintextVersion(accounts: readonly VaultAccount[]): 1 | 2 {
    return accounts.some((account) => isCryptoProfile(account.cryptoType))
        ? VAULT_PLAINTEXT_VERSION
        : LEGACY_VAULT_PLAINTEXT_VERSION;
}
