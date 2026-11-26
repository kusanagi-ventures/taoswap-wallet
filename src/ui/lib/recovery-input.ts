import { debug } from '../../shared/logger';
import type { AccountType } from '../../shared/types';
import type { DeriveAddressPayload } from '../../shared/messages';
import { isCryptoProfile } from '../../domain/subtensor-crypto/types';
import { recoveryFromInput, validateRecovery } from '../../domain/subtensor-crypto/recovery';

/** The existing import field accepts a phrase, seed32, or a complete typed recovery export. */
export function recoveryInputPayload(input: string, profile: AccountType, passphrase: string): DeriveAddressPayload {
    if (!isCryptoProfile(profile)) return { mnemonic: input.trim() };
    const text = input.trim();
    if (text.startsWith('{')) {
        let parsed: Record<string, unknown>;
        try {
            parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
            debug('[recovery-input]', { message: 'Invalid recovery JSON.' });
            throw new Error('accounts:recovery.invalid');
        }
        if (
            parsed.cryptoType !== profile ||
            Object.keys(parsed).some((key) => key !== 'cryptoType' && key !== 'recovery') ||
            passphrase
        )
            throw new Error('accounts:recovery.invalid');
        return { recovery: validateRecovery(parsed.recovery, profile) };
    }
    const recovery = recoveryFromInput(text, profile);
    if (recovery.kind === 'seed' && passphrase) throw new Error('accounts:recovery.invalid');
    return { recovery: recovery.kind === 'mnemonic' && passphrase ? { ...recovery, passphrase } : recovery };
}
