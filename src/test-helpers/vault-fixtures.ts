import type { VaultPlaintext } from '../shared/types';
import { DEFAULT_NETWORK } from '../shared/constants';

export function makeVault(overrides?: Partial<VaultPlaintext>): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2025-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts: [],
        permissions: {},
        networkData: {},
        ...overrides,
    };
}
