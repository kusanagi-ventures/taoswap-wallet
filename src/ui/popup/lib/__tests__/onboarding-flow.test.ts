/**
 * Unit tests for onboarding-flow (src/ui/popup/lib/__tests__/onboarding-flow.test.ts).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
    clearOnboarding,
    onboardingAddress,
    onboardingIntent,
    onboardingLabel,
    onboardingMnemonic,
    onboardingPassword,
    onboardingSecretAcknowledgedRevision,
    onboardingSecretRevision,
    setOnboardingPassword,
    startOnboarding,
} from '../onboardingFlow';

describe('onboardingFlow signals', () => {
    beforeEach(() => {
        clearOnboarding();
    });

    it('startOnboarding sets intent and clears other onboarding signals', () => {
        onboardingPassword.value = 'old-password';
        onboardingMnemonic.value = ['one', 'two'];
        onboardingAddress.value = '5Address';
        onboardingLabel.value = 'Label';
        onboardingSecretRevision.value = 4;
        onboardingSecretAcknowledgedRevision.value = 3;

        startOnboarding('ledger');

        expect(onboardingIntent.value).toBe('ledger');
        expect(onboardingPassword.value).toBeNull();
        expect(onboardingMnemonic.value).toBeNull();
        expect(onboardingAddress.value).toBeNull();
        expect(onboardingLabel.value).toBeNull();
        expect(onboardingSecretRevision.value).toBe(0);
        expect(onboardingSecretAcknowledgedRevision.value).toBeNull();
    });

    it('setOnboardingPassword sets password signal value', () => {
        setOnboardingPassword('StrongPass123');
        expect(onboardingPassword.value).toBe('StrongPass123');
    });

    it('clearOnboarding resets all onboarding signals to null', () => {
        startOnboarding('import');
        setOnboardingPassword('pwd');
        onboardingMnemonic.value = ['seed', 'words'];
        onboardingAddress.value = '5Address';
        onboardingLabel.value = 'Name';
        onboardingSecretRevision.value = 2;
        onboardingSecretAcknowledgedRevision.value = 2;

        clearOnboarding();

        expect(onboardingIntent.value).toBeNull();
        expect(onboardingPassword.value).toBeNull();
        expect(onboardingMnemonic.value).toBeNull();
        expect(onboardingAddress.value).toBeNull();
        expect(onboardingLabel.value).toBeNull();
        expect(onboardingSecretRevision.value).toBe(0);
        expect(onboardingSecretAcknowledgedRevision.value).toBeNull();
    });
});
