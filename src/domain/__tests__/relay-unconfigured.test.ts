import { describe, expect, it } from 'vitest';
import { EXTERNAL_RELAY, FINNEY_GENESIS_HASH } from '../../shared/constants';
import { canUseExternalRelay, relayUnavailableTooltip } from '../relay-policy';
import { DEFAULT_STAKING_PREFERENCES, reconcilePreferences } from '../../shared/staking-preferences';
import { submitViaRelay } from '../../background/relay-client';
import type { NetworkConfig } from '../../shared/types';

const FINNEY: NetworkConfig = {
    name: 'OTF',
    rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443',
    genesisHash: FINNEY_GENESIS_HASH,
    chainId: 'bittensor-finney',
};

describe('the build without an external relay service', () => {
    it('ships no relay service and no fee recipient', () => {
        expect(EXTERNAL_RELAY).toBeNull();
    });

    it('never offers the external relay, even on Finney', () => {
        expect(canUseExternalRelay(FINNEY)).toBe(false);
        expect(relayUnavailableTooltip('no_relay_service')).toBe('common:relay.noRelayService');
    });

    it('turns a saved external relay off when no personal relay can take over', () => {
        const applied = reconcilePreferences({
            saved: { ...DEFAULT_STAKING_PREFERENCES, relayEnabled: true, relayMode: 'external' },
            network: FINNEY,
            accounts: [],
            signerAddress: undefined,
        });
        expect(applied.relayEnabled).toBe(false);
    });

    it('refuses to submit through a relay without sending anything', async () => {
        const result = await submitViaRelay('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', '0x00');
        expect(result).toEqual({ success: false, error: 'No relay service is available.' });
    });
});
