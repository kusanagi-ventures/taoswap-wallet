/**
 * Popup onboarding helpers: onboardingFlow.
 */
import { signal } from '@preact/signals';
import type { AccountType } from '../../../shared/types';
import { DEFAULT_CRYPTO_TYPE } from '../../../shared/constants';

export type OnboardingIntent = 'create' | 'import' | 'ledger' | 'vault';

/** Single source of truth for onboarding screen header titles. */

export const onboardingIntent = signal<OnboardingIntent | null>(null);
export const onboardingMnemonic = signal<string[] | null>(null);
export const onboardingPassword = signal<string | null>(null);
export const onboardingAddress = signal<string | null>(null);
export const onboardingLabel = signal<string | null>(null);
export const onboardingCryptoType = signal<AccountType>(DEFAULT_CRYPTO_TYPE);
export const onboardingSecretRevision = signal(0);
export const onboardingSecretAcknowledgedRevision = signal<number | null>(null);

export function startOnboarding(intent: OnboardingIntent): void {
    onboardingIntent.value = intent;
    onboardingPassword.value = null;
    onboardingMnemonic.value = null;
    onboardingAddress.value = null;
    onboardingLabel.value = null;
    onboardingCryptoType.value = DEFAULT_CRYPTO_TYPE;
    onboardingSecretRevision.value = 0;
    onboardingSecretAcknowledgedRevision.value = null;
}

export function setOnboardingPassword(password: string): void {
    onboardingPassword.value = password;
}

export function clearOnboarding(): void {
    onboardingIntent.value = null;
    onboardingPassword.value = null;
    onboardingMnemonic.value = null;
    onboardingAddress.value = null;
    onboardingLabel.value = null;
    onboardingCryptoType.value = DEFAULT_CRYPTO_TYPE;
    onboardingSecretRevision.value = 0;
    onboardingSecretAcknowledgedRevision.value = null;
}
