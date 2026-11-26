import { encodeAddress } from '@polkadot/util-crypto';
import { BITTENSOR_SS58_PREFIX, SDK_INITIAL_GENERATION } from '../../shared/constants';
import { recoverySecret, validateRecovery } from '../../domain/subtensor-crypto/recovery';
import type { CryptoProfile, Recovery } from '../../domain/subtensor-crypto/types';
import { withCryptoKey } from './index';

/** Browser SDK initialization stays in the platform layer. No private key is retained. */
export function deriveProfileAddress(profile: CryptoProfile, recovery: Recovery): Promise<string> {
    return withCryptoKey(profile, recoverySecret(validateRecovery(recovery, profile)), SDK_INITIAL_GENERATION, (key) =>
        encodeAddress(key.accountId, BITTENSOR_SS58_PREFIX),
    );
}
