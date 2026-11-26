/**
 * Unit tests for multisig ↔ pure proxy links stored as vault-level proxyRelationships.
 * Multisig accounts are not valid delegates for addProxyRelationship (no signing key in wallet);
 * on-chain links are represented the same way in the vault, so tests inject relationships directly.
 */
import { describe, it, expect } from 'vitest';
import {
    addMultisigAccountToVault,
    addWatchOnlyAccountToVault,
    addPureProxyAccount,
    getNetworkData,
    removeAccountFromVault,
    addPendingOperation,
    removePendingOperation,
    EMPTY_NETWORK_DATA,
} from '../vault';
import { addProxyRelationship, removeProxyRelationship } from '../proxy';
import {
    getPureProxyMeta,
    KIND,
    type VaultPlaintext,
    type PureProxyMeta,
    type PendingOperation,
    type ProxyRelationship,
} from '../../shared/types';

const PURE_ADDR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_SOFTWARE_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

function makeVaultWithMultisig(): VaultPlaintext {
    const base: VaultPlaintext = {
        version: 1,
        updatedAt: '2024-01-01T00:00:00Z',
        settings: {
            autoLockMinutes: 5,
            network: { name: 'test', rpcEndpoint: 'wss://test', genesisHash: '0x123', chainId: 'test' },
        },
        accounts: [],
        permissions: {},
        networkData: {},
    };
    return addMultisigAccountToVault(base, [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`], 2, 'Test Multisig');
}

const sampleMeta: PureProxyMeta = {
    spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 100,
    creationExtrinsicIndex: 1,
};

/** Inserts a pure_proxy row as persisted for a multisig-controlled pure (same shape as runtime / importers). */
function injectPureProxyLink(
    vault: VaultPlaintext,
    multisigAddress: string,
    pureAddress: string,
    proxyType: string,
    delay: number,
    id: string,
): VaultPlaintext {
    const rel: ProxyRelationship = {
        id,
        kind: KIND.pure_proxy,
        delegateAddress: multisigAddress,
        realAddress: pureAddress,
        proxyType,
        delay,
        createdAt: '2026-01-01T00:00:00.000Z',
        realPaysFee: false,
    };
    const hash = vault.settings.network.genesisHash;
    const nd = vault.networkData[hash] ?? { ...EMPTY_NETWORK_DATA };
    return {
        ...vault,
        networkData: {
            ...vault.networkData,
            [hash]: {
                ...nd,
                proxyRelationships: [...nd.proxyRelationships, rel],
            },
        },
    };
}

function unlinkPureProxyFromMultisig(
    vault: VaultPlaintext,
    multisigAddress: string,
    pureAddress: string,
): VaultPlaintext {
    const rel = getNetworkData(vault).proxyRelationships.find(
        (r) => r.kind === KIND.pure_proxy && r.delegateAddress === multisigAddress && r.realAddress === pureAddress,
    );
    if (!rel) throw new Error('Pure Proxy link not found');
    return removeProxyRelationship(vault, rel.id);
}

function vaultWithMultisigAndPure(): VaultPlaintext {
    let vault = makeVaultWithMultisig();
    const multisigAddr = vault.accounts[0].address;
    vault = addPureProxyAccount(vault, PURE_ADDR, sampleMeta, 'Test Pure').vault;
    return injectPureProxyLink(vault, multisigAddr, PURE_ADDR, 'Any', 0, 'rel_pure_msig');
}

describe('vault pure_proxy link for multisig delegate', () => {
    it('stores pure_proxy relationship on the vault for the multisig address', () => {
        const vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        const rels = getNetworkData(vault).proxyRelationships.filter((r) => r.delegateAddress === multisig.address);
        expect(rels).toHaveLength(1);
        expect(rels[0].realAddress).toBe(PURE_ADDR);
        expect(rels[0].kind).toBe(KIND.pure_proxy);
        expect(rels[0].proxyType).toBe('Any');
        expect(rels[0].delay).toBe(0);
    });

    it('pure proxy exists as separate VaultAccount', () => {
        const vault = vaultWithMultisigAndPure();
        const pureAcc = vault.accounts.find((a) => a.address === PURE_ADDR);
        expect(pureAcc).toBeDefined();
        expect(pureAcc!.signer.kind).toBe(KIND.pure_proxy);
        expect(getPureProxyMeta(pureAcc!, getNetworkData(vault).pureProxyMetas)).toMatchObject(sampleMeta);
    });

    it('addProxyRelationship accepts multisig as delegate', () => {
        const vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        const updated = addProxyRelationship(vault, {
            kind: KIND.pure_proxy,
            delegateAddress: multisig.address,
            realAddress: PURE_ADDR,
            proxyType: 'Staking',
            delay: 0,
        });
        const rels = getNetworkData(updated).proxyRelationships;
        expect(rels.some((r) => r.delegateAddress === multisig.address && r.proxyType === 'Staking')).toBe(true);
    });

    it('throws for non-existent multisig when injecting would use missing delegate', () => {
        const vault = makeVaultWithMultisig();
        expect(() =>
            addProxyRelationship(vault, {
                kind: KIND.pure_proxy,
                delegateAddress: '5NonExistent',
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
            }),
        ).toThrow('not found');
    });

    it('allows two pure_proxy rows for same multisig + pure with different proxyType', () => {
        let vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        vault = injectPureProxyLink(vault, multisig.address, PURE_ADDR, 'Staking', 0, 'rel_pure_msig_2');
        const rels = getNetworkData(vault).proxyRelationships.filter(
            (r) => r.delegateAddress === multisig.address && r.realAddress === PURE_ADDR,
        );
        expect(rels).toHaveLength(2);
        expect(rels.map((r) => r.proxyType).sort()).toEqual(['Any', 'Staking']);
    });
});

describe('unlinkPureProxyFromMultisig (removeProxyRelationship)', () => {
    it('removes one pure_proxy relationship from the vault', () => {
        const vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        const result = unlinkPureProxyFromMultisig(vault, multisig.address, PURE_ADDR);
        expect(
            getNetworkData(result).proxyRelationships.filter((r) => r.delegateAddress === multisig.address),
        ).toHaveLength(0);
    });

    it('preserves the VaultAccount (does not delete the pure proxy account)', () => {
        const vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        const result = unlinkPureProxyFromMultisig(vault, multisig.address, PURE_ADDR);
        expect(result.accounts.find((a) => a.address === PURE_ADDR)).toBeDefined();
    });

    it('throws when link not found', () => {
        const vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        expect(() => unlinkPureProxyFromMultisig(vault, multisig.address, '5NonExistent')).toThrow(
            'Pure Proxy link not found',
        );
    });

    it('throws for non-existent multisig', () => {
        const vault = makeVaultWithMultisig();
        expect(() => unlinkPureProxyFromMultisig(vault, '5NonExistent', PURE_ADDR)).toThrow(
            'Pure Proxy link not found',
        );
    });
});

describe('removeAccountFromVault guards', () => {
    it('prevents removal of pure proxy linked to a multisig', () => {
        const vault = vaultWithMultisigAndPure();
        expect(() => removeAccountFromVault(vault, PURE_ADDR)).toThrow(
            'Cannot remove this Pure Proxy. It is linked to',
        );
    });

    it('prevents removal of multisig that controls pure proxies via pure_proxy relationships', () => {
        const vault = vaultWithMultisigAndPure();
        const multisig = vault.accounts[0];
        expect(() => removeAccountFromVault(vault, multisig.address)).toThrow(
            'Cannot remove this account. It controls Pure Proxy',
        );
    });

    it('allows removal after unlinking', () => {
        let vault = vaultWithMultisigAndPure();
        vault = unlinkPureProxyFromMultisig(vault, vault.accounts[0].address, PURE_ADDR);
        const result = removeAccountFromVault(vault, PURE_ADDR);
        expect(result.accounts.find((a) => a.address === PURE_ADDR)).toBeUndefined();
    });
});

describe('removeAccountFromVault externalRelationships', () => {
    function vaultWithDelegateAndPure(): VaultPlaintext {
        const base: VaultPlaintext = {
            version: 1,
            updatedAt: '2024-01-01T00:00:00Z',
            settings: {
                autoLockMinutes: 5,
                network: { name: 'test', rpcEndpoint: 'wss://test', genesisHash: '0x123', chainId: 'test' },
            },
            accounts: [
                {
                    id: 'acct_delegate',
                    label: 'Delegate',
                    address: ADDR_SOFTWARE_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'test mnemonic' },
                },
            ],
            permissions: {},
            networkData: {},
        };
        return addPureProxyAccount(base, PURE_ADDR, sampleMeta, 'Pure').vault;
    }

    it('blocks removal when externalRelationships reference the account', () => {
        const vault = vaultWithDelegateAndPure();
        const externalRelationships: ProxyRelationship[] = [
            {
                id: 'ext_pure',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_SOFTWARE_DELEGATE,
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        expect(() => removeAccountFromVault(vault, ADDR_SOFTWARE_DELEGATE, false, externalRelationships)).toThrow(
            /controls pure proxy account/i,
        );
    });

    it('allows removal when no externalRelationships reference the account', () => {
        const vault = vaultWithDelegateAndPure();
        const result = removeAccountFromVault(vault, ADDR_SOFTWARE_DELEGATE, false, []);
        expect(result.accounts).toHaveLength(1);
        expect(result.accounts[0].address).toBe(PURE_ADDR);
    });
});

describe('watch-only cannot link as proxy delegate', () => {
    it('rejects watch-only multisig substitute via addProxyRelationship', () => {
        const base: VaultPlaintext = {
            version: 1,
            updatedAt: '2024-01-01T00:00:00Z',
            settings: {
                autoLockMinutes: 5,
                network: { name: 'test', rpcEndpoint: 'wss://test', genesisHash: '0x123', chainId: 'test' },
            },
            accounts: [],
            permissions: {},
            networkData: {},
        };
        const vault = addWatchOnlyAccountToVault(
            base,
            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            'Watch only',
        );
        expect(() =>
            addProxyRelationship(vault, {
                kind: KIND.pure_proxy,
                delegateAddress: vault.accounts[0].address,
                realAddress: PURE_ADDR,
                proxyType: 'Any',
                delay: 0,
            }),
        ).toThrow('cannot be used as a proxy delegate');
    });
});

describe('pending pure proxy setup (pendingOperations)', () => {
    it('sets and clears pending setup', () => {
        const vault = makeVaultWithMultisig();
        const multisig = vault.accounts[0];
        const pending: PendingOperation = {
            id: 'op_setup_1',
            kind: KIND.pure_proxy_setup,
            createdAt: '2026-01-01T00:00:00.000Z',
            data: {
                multisigAddress: multisig.address,
                pureAddress: PURE_ADDR,
                meta: sampleMeta,
                proxyType: 'Any',
                delay: 0,
                controllerAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            },
        };
        const withPending = addPendingOperation(vault, pending);
        expect(getNetworkData(withPending).pendingOperations).toEqual([pending]);

        const cleared = removePendingOperation(withPending, pending.id);
        expect(getNetworkData(cleared).pendingOperations).toHaveLength(0);
    });
});
