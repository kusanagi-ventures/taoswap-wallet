/**
 * Unit tests for vault-verbose-logging (src/domain/__tests__/vault-verbose-logging.test.ts).
 */
import { describe, expect, it } from 'vitest';
import type { VaultPlaintext } from '../../shared/types';
import { updateDeveloperMode, updateVerboseLogging } from '../vault';

function sampleVault(): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Bittensor Finney',
                rpcEndpoint: 'wss://lite.sub.latent.to:443',
                genesisHash: '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03',
                chainId: 'bittensor-finney',
            },
        },
        accounts: [],
        permissions: {},
        networkData: {},
    };
}

describe('updateDeveloperMode — verboseLogging reset', () => {
    it('resets verboseLogging to false when disabling devMode', () => {
        const vault = sampleVault();
        vault.settings.developerMode = true;
        vault.settings.verboseLogging = true;

        const result = updateDeveloperMode(vault, false);
        expect(result.settings.verboseLogging).toBe(false);
        expect(result.settings.developerMode).toBe(false);
    });

    it('resets showTxCountdown to false when disabling devMode', () => {
        const vault = sampleVault();
        vault.settings.developerMode = true;
        vault.settings.showTxCountdown = true;

        const result = updateDeveloperMode(vault, false);
        expect(result.settings.showTxCountdown).toBe(false);
        expect(result.settings.developerMode).toBe(false);
    });

    it('preserves showTxCountdown when enabling devMode', () => {
        const vault = sampleVault();
        vault.settings.developerMode = true;
        vault.settings.showTxCountdown = true;

        const result = updateDeveloperMode(vault, true, 4);
        expect(result.settings.showTxCountdown).toBe(true);
    });

    it('preserves verboseLogging when enabling devMode', () => {
        const vault = sampleVault();
        vault.settings.verboseLogging = true;

        const result = updateDeveloperMode(vault, true, 4);
        expect(result.settings.verboseLogging).toBe(true);
        expect(result.settings.developerMode).toBe(true);
    });

    it('does not set verboseLogging when enabling devMode from clean state', () => {
        const vault = sampleVault();

        const result = updateDeveloperMode(vault, true, 4);
        expect(result.settings.verboseLogging).toBeUndefined();
        expect(result.settings.developerMode).toBe(true);
    });
});

describe('updateVerboseLogging', () => {
    it('enables verboseLogging when devMode is on', () => {
        const vault = sampleVault();
        vault.settings.developerMode = true;

        const result = updateVerboseLogging(vault, true);
        expect(result.settings.verboseLogging).toBe(true);
        expect(result.updatedAt).not.toBe(vault.updatedAt);
    });

    it('disables verboseLogging when devMode is on', () => {
        const vault = sampleVault();
        vault.settings.developerMode = true;
        vault.settings.verboseLogging = true;

        const result = updateVerboseLogging(vault, false);
        expect(result.settings.verboseLogging).toBe(false);
    });

    it('is a no-op when devMode is off', () => {
        const vault = sampleVault();
        vault.settings.developerMode = false;

        const result = updateVerboseLogging(vault, true);
        expect(result).toBe(vault);
        expect(result.settings.verboseLogging).toBeUndefined();
    });

    it('is a no-op when devMode is undefined', () => {
        const vault = sampleVault();

        const result = updateVerboseLogging(vault, true);
        expect(result).toBe(vault);
    });
});
