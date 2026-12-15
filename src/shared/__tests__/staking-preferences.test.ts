import { beforeAll, describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((err: unknown) => String(err)),
}));

import { initLanguage } from '../../i18n';
import {
    DEFAULT_STAKING_PREFERENCES,
    isFinney,
    reconcilePreferences,
    stakingSettingsDesc,
    type ReconcileContext,
} from '../staking-preferences';
import { FINNEY_GENESIS_HASH } from '../constants';
import { KIND, type NetworkConfig, type StakingPreferences, type VaultAccountPublicInfo } from '../types';

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

beforeAll(async () => {
    await initLanguage();
});

const FINNEY_NETWORK: NetworkConfig = {
    name: 'Finney',
    rpcEndpoint: 'wss://finney.example',
    genesisHash: FINNEY_GENESIS_HASH,
    chainId: 'bittensor-finney',
};

const TESTNET_NETWORK: NetworkConfig = {
    name: 'Testnet',
    rpcEndpoint: 'wss://testnet.example',
    genesisHash: '0xaabbccdd',
    chainId: 'bittensor-testnet',
};

function makeAccount(address: string, kind: string = KIND.software): VaultAccountPublicInfo {
    return {
        id: address,
        label: `Account ${address.slice(0, 4)}`,
        address,
        createdAt: new Date().toISOString(),
        signer: { kind } as VaultAccountPublicInfo['signer'],
    };
}

const SIGNER = makeAccount('5Signer');
const RELAY = makeAccount('5Relay');
const WATCH_ONLY_RELAY = makeAccount('5WatchOnly', KIND.watch_only);

function baseContext(overrides: Partial<ReconcileContext> = {}): ReconcileContext {
    return {
        saved: { ...DEFAULT_STAKING_PREFERENCES },
        network: FINNEY_NETWORK,
        accounts: [SIGNER, RELAY],
        signerAddress: SIGNER.address,
        ...overrides,
    };
}

describe('DEFAULT_STAKING_PREFERENCES', () => {
    it('has expected default values', () => {
        expect(DEFAULT_STAKING_PREFERENCES).toEqual({
            mevShield: true,
            relayEnabled: false,
            relayMode: 'personal',
            personalRelayAddress: undefined,
            compensateRelayFee: true,
        });
    });
});

describe('isFinney', () => {
    it('returns true for Finney genesis hash', () => {
        expect(isFinney(FINNEY_NETWORK)).toBe(true);
    });

    it('returns false for non-Finney genesis hash', () => {
        expect(isFinney(TESTNET_NETWORK)).toBe(false);
    });
});

describe('reconcilePreferences', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns unchanged preferences when all settings are valid', () => {
        const saved: StakingPreferences = {
            mevShield: true,
            relayEnabled: true,
            relayMode: 'personal',
            personalRelayAddress: RELAY.address,
            compensateRelayFee: true,
        };
        const result = reconcilePreferences(baseContext({ saved }));
        expect(result).toEqual(saved);
    });

    it('does not mutate the saved object', () => {
        const saved: StakingPreferences = {
            mevShield: false,
            relayEnabled: true,
            relayMode: 'external',
            personalRelayAddress: undefined,
            compensateRelayFee: true,
        };
        const frozen = { ...saved };
        reconcilePreferences(baseContext({ saved }));
        expect(saved).toEqual(frozen);
    });

    describe('EC-1: MEV Shield off disables relay', () => {
        it('forces relayEnabled to false when mevShield is off', () => {
            const saved: StakingPreferences = {
                mevShield: false,
                relayEnabled: true,
                relayMode: 'external',
                personalRelayAddress: undefined,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved }));
            expect(result.relayEnabled).toBe(false);
            expect(result.mevShield).toBe(false);
        });
    });

    describe('EC-2: External relay on non-Finney', () => {
        it('falls back to personal if personalRelayAddress exists', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'external',
                personalRelayAddress: RELAY.address,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved, network: TESTNET_NETWORK }));
            expect(result.relayMode).toBe('personal');
            expect(result.relayEnabled).toBe(true);
        });

        it('disables relay if no personalRelayAddress on non-Finney', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'external',
                personalRelayAddress: undefined,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved, network: TESTNET_NETWORK }));
            expect(result.relayEnabled).toBe(false);
        });
    });

    describe('EC-3: Personal relay with no address', () => {
        it('disables relay when personal mode has no address', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: undefined,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved }));
            expect(result.relayEnabled).toBe(false);
        });
    });

    describe('EC-4: Personal relay account not in wallet', () => {
        it('disables relay when relay account is missing from accounts', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: '5Missing',
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved }));
            expect(result.relayEnabled).toBe(false);
            expect(result.personalRelayAddress).toBeUndefined();
        });
    });

    describe('EC-5: Personal relay with excluded account kind', () => {
        it('disables relay when relay account is watch-only', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: WATCH_ONLY_RELAY.address,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved, accounts: [SIGNER, WATCH_ONLY_RELAY] }));
            expect(result.relayEnabled).toBe(false);
            expect(result.personalRelayAddress).toBeUndefined();
        });
    });

    describe('EC-6: Nonce collision (signer === relay)', () => {
        it('disables relay when personal relay matches the signer', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: SIGNER.address,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved }));
            expect(result.relayEnabled).toBe(false);
            expect(result.personalRelayAddress).toBeUndefined();
        });

        it('skips nonce collision check when signerAddress is undefined', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY.address,
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved, signerAddress: undefined }));
            expect(result.relayEnabled).toBe(true);
            expect(result.personalRelayAddress).toBe(RELAY.address);
        });
    });

    describe('relay disabled early return', () => {
        it('returns early without relay checks when relay is disabled', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: false,
                relayMode: 'personal',
                personalRelayAddress: '5Missing',
                compensateRelayFee: true,
            };
            const result = reconcilePreferences(baseContext({ saved }));
            expect(result.relayEnabled).toBe(false);
            expect(result.personalRelayAddress).toBe('5Missing');
        });
    });

    describe('external relay on Finney', () => {
        it('keeps external relay on Finney unchanged', () => {
            const saved: StakingPreferences = {
                mevShield: true,
                relayEnabled: true,
                relayMode: 'external',
                personalRelayAddress: undefined,
                compensateRelayFee: false,
            };
            const result = reconcilePreferences(baseContext({ saved }));
            expect(result.relayEnabled).toBe(true);
            expect(result.relayMode).toBe('external');
            expect(result.compensateRelayFee).toBe(false);
        });
    });

    describe('stakingSettingsDesc', () => {
        it('returns "MEV Shield off" when mevShield is false', () => {
            expect(stakingSettingsDesc({ ...DEFAULT_STAKING_PREFERENCES, mevShield: false })).toBe('MEV Shield off');
        });

        it('returns "MEV Shield on" when mevShield is true and relay disabled', () => {
            expect(stakingSettingsDesc({ ...DEFAULT_STAKING_PREFERENCES, mevShield: true, relayEnabled: false })).toBe(
                'MEV Shield on',
            );
        });

        it('returns "MEV Shield on · Relay active" when both enabled', () => {
            expect(stakingSettingsDesc({ ...DEFAULT_STAKING_PREFERENCES, mevShield: true, relayEnabled: true })).toBe(
                'MEV Shield on \u00b7 Relay active',
            );
        });
    });
});
