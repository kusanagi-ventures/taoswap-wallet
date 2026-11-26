/**
 * Unit tests for pure-proxy (src/domain/__tests__/pure-proxy.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeAddress, decodeAddress } from '@polkadot/util-crypto';
import { BITTENSOR_SS58_PREFIX } from '../../shared/constants';
import { addPureProxyAccount, getNetworkData, removeAccountFromVault, upgradeAccountToPureProxy } from '../vault';
import { addProxyRelationship } from '../proxy';
import { getPureProxyMeta, KIND, type VaultPlaintext, type PureProxyMeta } from '../../shared/types';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const ADDR_CONTROLLER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

const testMeta: PureProxyMeta = {
    spawner: ADDR_CONTROLLER,
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 100,
    creationExtrinsicIndex: 1,
};

function makeBaseVault(): VaultPlaintext {
    return {
        version: 1,
        updatedAt: new Date().toISOString(),
        settings: {
            autoLockMinutes: 15,
            network: { name: 'test', rpcEndpoint: 'ws://localhost:9944', genesisHash: '0x00', chainId: 'test' },
        },
        accounts: [
            {
                id: 'acct_controller',
                label: 'Controller',
                address: ADDR_CONTROLLER,
                createdAt: new Date().toISOString(),
                signer: { kind: KIND.software, mnemonic: 'test mnemonic' },
            },
        ],
        permissions: {},
        networkData: {},
    };
}

describe('addPureProxyAccount', () => {
    it('creates account with pure_proxy signer and meta', () => {
        const { vault, account } = addPureProxyAccount(makeBaseVault(), ADDR_PURE, testMeta);
        expect(account.signer.kind).toBe(KIND.pure_proxy);
        expect(getPureProxyMeta(account, getNetworkData(vault).pureProxyMetas)).toMatchObject(testMeta);
        expect(vault.accounts).toHaveLength(2);
        expect(vault.accounts[1]).toEqual(account);
    });

    it('uses custom label', () => {
        const { account } = addPureProxyAccount(makeBaseVault(), ADDR_PURE, testMeta, 'My Pure Proxy');
        expect(account.label).toBe('My Pure Proxy');
    });

    it('defaults label to Pure Proxy', () => {
        const { account } = addPureProxyAccount(makeBaseVault(), ADDR_PURE, testMeta);
        expect(account.label).toBe('Pure Proxy');
    });

    it('normalizes SS58 address', () => {
        const rawHex = decodeAddress(ADDR_PURE);
        const altEncoded = encodeAddress(rawHex, 0);
        const { account } = addPureProxyAccount(makeBaseVault(), altEncoded, testMeta);
        expect(account.address).toBe(encodeAddress(rawHex, BITTENSOR_SS58_PREFIX));
    });

    it('rejects empty address', () => {
        expect(() => addPureProxyAccount(makeBaseVault(), '', testMeta)).toThrow('Address is required');
    });

    it('rejects duplicate address', () => {
        let vault = makeBaseVault();
        const { vault: v1 } = addPureProxyAccount(vault, ADDR_PURE, testMeta);
        expect(() => addPureProxyAccount(v1, ADDR_PURE, testMeta)).toThrow('already exists');
    });

    it('upgrades watch-only account to pure proxy', () => {
        const vault = makeBaseVault();
        const watchAccount = {
            id: 'acct_watch',
            label: 'Watch Account',
            address: ADDR_PURE,
            createdAt: new Date().toISOString(),
            signer: { kind: KIND.watch_only },
        };
        const vaultWithWatch = { ...vault, accounts: [...vault.accounts, watchAccount] };

        const { vault: upgraded, account } = addPureProxyAccount(vaultWithWatch, ADDR_PURE, testMeta, 'Upgraded Pure');
        expect(upgraded.accounts).toHaveLength(2);
        expect(account.id).toBe('acct_watch');
        expect(getPureProxyMeta(account, getNetworkData(upgraded).pureProxyMetas)).toMatchObject(testMeta);
        expect(account.label).toBe('Upgraded Pure');
        expect(account.signer.kind).toBe(KIND.pure_proxy);
    });

    it('preserves vault-level pure_proxy relationships when upgrading watch to pure', () => {
        const vault = makeBaseVault();
        const watchAccount = {
            id: 'acct_watch',
            label: 'Watch Account',
            address: ADDR_PURE,
            createdAt: new Date().toISOString(),
            signer: { kind: KIND.watch_only },
        };
        let vaultWithWatch = { ...vault, accounts: [...vault.accounts, watchAccount] };
        vaultWithWatch = addProxyRelationship(vaultWithWatch, {
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            realPaysFee: false,
        });

        const { vault: v, account } = addPureProxyAccount(vaultWithWatch, ADDR_PURE, testMeta);
        expect(getPureProxyMeta(account, getNetworkData(v).pureProxyMetas)).toMatchObject(testMeta);
        expect(account.signer.kind).toBe(KIND.pure_proxy);
        expect(getNetworkData(v).proxyRelationships).toHaveLength(1);
        expect(getNetworkData(v).proxyRelationships[0].id).toBe(
            getNetworkData(vaultWithWatch).proxyRelationships[0].id,
        );
    });

    it('rejects upgrade of non-watch-only account to pure proxy', () => {
        const vault = makeBaseVault();
        expect(() => addPureProxyAccount(vault, ADDR_CONTROLLER, testMeta)).toThrow('already exists');
    });
});

describe('upgradeAccountToPureProxy', () => {
    it('upgrades watch-only to pure proxy preserving id', () => {
        const vault = makeBaseVault();
        const watchAccount = {
            id: 'acct_watch',
            label: 'Watch',
            address: ADDR_PURE,
            createdAt: new Date().toISOString(),
            signer: { kind: KIND.watch_only },
        };
        const vaultWithWatch = { ...vault, accounts: [...vault.accounts, watchAccount] };

        const { vault: upgraded, account } = upgradeAccountToPureProxy(vaultWithWatch, ADDR_PURE, testMeta, 'My Pure');
        expect(account.id).toBe('acct_watch');
        expect(account.label).toBe('My Pure');
        expect(getPureProxyMeta(account, getNetworkData(upgraded).pureProxyMetas)).toMatchObject(testMeta);
        expect(upgraded.accounts).toHaveLength(2);
    });

    it('keeps original label when no new label provided', () => {
        const vault = makeBaseVault();
        const watchAccount = {
            id: 'acct_watch',
            label: 'Original Label',
            address: ADDR_PURE,
            createdAt: new Date().toISOString(),
            signer: { kind: KIND.watch_only },
        };
        const vaultWithWatch = { ...vault, accounts: [...vault.accounts, watchAccount] };

        const { account } = upgradeAccountToPureProxy(vaultWithWatch, ADDR_PURE, testMeta);
        expect(account.label).toBe('Original Label');
    });

    it('rejects non-watch-only accounts', () => {
        expect(() => upgradeAccountToPureProxy(makeBaseVault(), ADDR_CONTROLLER, testMeta)).toThrow(
            'Can only upgrade watch only accounts to Pure Proxy',
        );
    });

    it('refreshes meta and label when upgrading an existing pure proxy account', () => {
        let vault = makeBaseVault();
        const { vault: v1 } = addPureProxyAccount(vault, ADDR_PURE, testMeta);
        const updatedMeta = { ...testMeta, creationHeight: 999 };
        const { vault: upgradedVault, account } = upgradeAccountToPureProxy(
            v1,
            ADDR_PURE,
            updatedMeta,
            'Relabeled Pure',
        );
        expect(account.signer.kind).toBe(KIND.pure_proxy);
        expect(getPureProxyMeta(account, getNetworkData(upgradedVault).pureProxyMetas)?.creationHeight).toBe(999);
        expect(account.label).toBe('Relabeled Pure');
    });

    it('rejects missing account', () => {
        expect(() => upgradeAccountToPureProxy(makeBaseVault(), ADDR_PURE, testMeta)).toThrow('Account not found');
    });
});

describe('importPureProxy (domain-level batch)', () => {
    it('adds pure proxy account and multiple controller relationships in sequence', () => {
        const vault = makeBaseVault();
        const ADDR_CTRL2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        const ctrl2 = {
            id: 'acct_ctrl2',
            label: 'Controller 2',
            address: ADDR_CTRL2,
            createdAt: new Date().toISOString(),
            signer: { kind: KIND.software, mnemonic: 'test2' },
        };
        const base = { ...vault, accounts: [...vault.accounts, ctrl2] };

        const { vault: withPure } = addPureProxyAccount(base, ADDR_PURE, testMeta);
        let patched = addProxyRelationship(withPure, {
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            realPaysFee: true,
        });
        patched = addProxyRelationship(patched, {
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CTRL2,
            realAddress: ADDR_PURE,
            proxyType: 'Staking',
            delay: 5,
            realPaysFee: true,
        });

        expect(patched.accounts).toHaveLength(3);
        const pureAcct = patched.accounts.find((a) => a.address === ADDR_PURE);
        expect(getPureProxyMeta(pureAcct!, getNetworkData(patched).pureProxyMetas)).toMatchObject(testMeta);

        const relsCtrl1 = getNetworkData(patched).proxyRelationships.filter(
            (r) => r.delegateAddress === ADDR_CONTROLLER,
        );
        expect(relsCtrl1).toHaveLength(1);
        expect(relsCtrl1[0].realAddress).toBe(ADDR_PURE);
        expect(relsCtrl1[0].proxyType).toBe('Any');
        expect(relsCtrl1[0].kind).toBe(KIND.pure_proxy);

        const relsCtrl2 = getNetworkData(patched).proxyRelationships.filter((r) => r.delegateAddress === ADDR_CTRL2);
        expect(relsCtrl2).toHaveLength(1);
        expect(relsCtrl2[0].realAddress).toBe(ADDR_PURE);
        expect(relsCtrl2[0].proxyType).toBe('Staking');
        expect(relsCtrl2[0].delay).toBe(5);
    });

    it('upgrades existing watch-only then adds controller relationships', () => {
        const vault = makeBaseVault();
        const watchAccount = {
            id: 'acct_watch',
            label: 'Watch Account',
            address: ADDR_PURE,
            createdAt: new Date().toISOString(),
            signer: { kind: KIND.watch_only },
        };
        const base = { ...vault, accounts: [...vault.accounts, watchAccount] };

        const { vault: withPure, account } = addPureProxyAccount(base, ADDR_PURE, testMeta, 'Imported Pure');
        expect(account.id).toBe('acct_watch');
        expect(getPureProxyMeta(account, getNetworkData(withPure).pureProxyMetas)).toMatchObject(testMeta);

        const patched = addProxyRelationship(withPure, {
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            realPaysFee: true,
        });

        expect(patched.accounts).toHaveLength(2);
        const rels = getNetworkData(patched).proxyRelationships.filter((r) => r.delegateAddress === ADDR_CONTROLLER);
        expect(rels).toHaveLength(1);
        expect(rels[0].kind).toBe(KIND.pure_proxy);
    });
});

describe('removeAccountFromVault', () => {
    it('removes pure proxy and cleans controller relationships', () => {
        let vault = makeBaseVault();
        vault = addProxyRelationship(vault, {
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
        });
        const { vault: withPure } = addPureProxyAccount(vault, ADDR_PURE, testMeta);
        expect(getNetworkData(withPure).proxyRelationships).toHaveLength(1);

        const result = removeAccountFromVault(withPure, ADDR_PURE);
        expect(result.accounts).toHaveLength(1);
        expect(getNetworkData(result).proxyRelationships).toHaveLength(0);
    });

    it('blocks deletion of controller with active pure proxies', () => {
        let vault = makeBaseVault();
        vault = addProxyRelationship(vault, {
            kind: KIND.pure_proxy,
            delegateAddress: ADDR_CONTROLLER,
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
        });
        const { vault: withPure } = addPureProxyAccount(vault, ADDR_PURE, testMeta);

        expect(() => removeAccountFromVault(withPure, ADDR_CONTROLLER)).toThrow(
            /Cannot remove this account.*Pure Proxy account\(s\)/,
        );
    });
});
