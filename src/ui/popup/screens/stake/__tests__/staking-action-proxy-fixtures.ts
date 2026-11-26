import { SUBTENSOR_MODULE_PALLET } from '../../../../../shared/constants';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../../../shared/types';
import type { StakingProxyRoute } from '../../../../../domain/staking-proxy-routes';
import { formatProxyBadge } from '../../../../../domain/proxy';

export const ADDR_SOFTWARE = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
export const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

export function softwareAccount(): VaultAccountPublicInfo {
    return {
        id: 'acct_sw',
        label: 'Software',
        address: ADDR_SOFTWARE,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
}

export function delegateAccount(): VaultAccountPublicInfo {
    return {
        id: 'acct_delegate',
        label: 'Delegate',
        address: ADDR_DELEGATE,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
}

export function stakingProxyFilter() {
    return {
        specVersion: 1,
        types: [
            { name: 'Any', index: 0, deprecated: false },
            { name: 'Staking', index: 8, deprecated: false },
            { name: 'Registration', index: 9, deprecated: false },
        ],
        filters: [
            { proxyType: 'Any', mode: 'AllowAll' as const, calls: [] },
            {
                proxyType: 'Staking',
                mode: 'Allow' as const,
                calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: '*' }],
            },
            {
                proxyType: 'Registration',
                mode: 'Allow' as const,
                calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
            },
        ],
    };
}

export function proxyRelationship(overrides: Partial<ProxyRelationship> = {}): ProxyRelationship {
    return {
        id: 'proxy_real_1',
        kind: KIND.proxy,
        delegateAddress: ADDR_DELEGATE,
        realAddress: ADDR_SOFTWARE,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        verified: true,
        realPaysFee: false,
        ...overrides,
    };
}

export function minimalProxyRoute(overrides: Partial<StakingProxyRoute> = {}): StakingProxyRoute {
    const stakingAccountAddress = overrides.stakingAccountAddress ?? ADDR_SOFTWARE;
    const executionSignerAddress = overrides.executionSignerAddress ?? ADDR_DELEGATE;
    const proxyType = overrides.proxyType ?? 'Any';
    const delay = overrides.delay ?? 0;
    const id = overrides.id ?? 'proxy_real_any';
    return {
        id,
        relationshipId: id,
        kind: 'real_delegate',
        stakingAccountAddress,
        stakingAccountLabel: 'Software',
        executionSignerAddress,
        executionSignerLabel: 'Delegate',
        onBehalfOfAddress: stakingAccountAddress,
        onBehalfOfLabel: 'Software',
        signingAsAddress: executionSignerAddress,
        signingAsLabel: 'Delegate',
        primaryAddress: executionSignerAddress,
        primaryLabel: 'Delegate',
        displayAddress: executionSignerAddress,
        displayLabel: 'Delegate',
        summaryLabel: 'Delegate',
        proxyFor: { realAddress: stakingAccountAddress, proxyType, delay },
        proxyType,
        delay,
        realPaysFee: overrides.realPaysFee ?? false,
        badgeText: formatProxyBadge(proxyType, delay),
        badgeVariant: 'proxy',
        tooltip: '',
        rank: 1,
        canExecute: true,
        disabledReason: undefined,
        ...overrides,
    };
}
