/**
 * Unit tests for routing dApp signing by canonical AccountId instead of SS58 text.
 *
 * A dApp may re-encode an injected address with its own chain prefix, so the same
 * AccountId reaches the wallet as a different string. Authorization already compares
 * canonical ids; routing must reach the same plan for both spellings.
 */
import { describe, expect, it } from 'vitest';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import {
    buildProxySigningPlan,
    findAllPureProxyControllers,
    findBestDelegateForReal,
    findPureProxyController,
    resolveSignPayloadExecution,
} from '../proxy-signing-plan';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../shared/types';

const ADDR_CTRL = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_DELEGATE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_REAL = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
const ADDR_MULTISIG = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const CREATED = '2026-01-01T00:00:00.000Z';
const METHOD_HEX = '0x0400aabbcc';
const POLKADOT_PREFIX = 0;

/** Same AccountId, encoded with the Polkadot relay prefix instead of the native one. */
function foreign(address: string): string {
    return encodeAddress(decodeAddress(address), POLKADOT_PREFIX);
}

function account(
    id: string,
    label: string,
    address: string,
    signer: VaultAccountPublicInfo['signer'] = { kind: KIND.software },
): VaultAccountPublicInfo {
    return { id, label, address, createdAt: CREATED, signer };
}

function pureRel(realAddress: string, delegateAddress: string): ProxyRelationship {
    return {
        id: `pure_${realAddress}`,
        kind: KIND.pure_proxy,
        realAddress,
        delegateAddress,
        proxyType: 'Any',
        delay: 0,
        createdAt: CREATED,
        realPaysFee: false,
    };
}

function proxyRel(realAddress: string, delegateAddress: string): ProxyRelationship {
    return {
        id: `proxy_${realAddress}`,
        kind: KIND.proxy,
        realAddress,
        delegateAddress,
        proxyType: 'Any',
        delay: 0,
        createdAt: CREATED,
        realPaysFee: false,
    };
}

const noRels: ProxyRelationship[] = [];

describe('buildProxySigningPlan — foreign ss58 prefixes', () => {
    it('routes a pure proxy through its controller in either prefix', () => {
        const accounts = [
            account('c1', 'Controller', ADDR_CTRL),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const rels = [pureRel(ADDR_PURE, ADDR_CTRL)];

        const native = buildProxySigningPlan(ADDR_PURE, accounts, METHOD_HEX, rels, false);
        const alien = buildProxySigningPlan(foreign(ADDR_PURE), accounts, METHOD_HEX, rels, false);

        expect(native.kind).toBe(KIND.pure);
        expect(alien.kind).toBe(native.kind);
        if (alien.kind === KIND.pure && native.kind === KIND.pure) {
            expect(alien.controllerAddress).toBe(native.controllerAddress);
            expect(alien.feePayerAddress).toBe(native.feePayerAddress);
            expect(alien.proxyFor).toEqual(native.proxyFor);
        }
    });

    it('routes a multisig account through its signatories in either prefix', () => {
        const accounts = [
            account('s1', 'Signatory', ADDR_CTRL),
            account('m1', 'Multisig', ADDR_MULTISIG, {
                kind: KIND.multisig,
                signatories: [ADDR_CTRL, ADDR_DELEGATE],
                threshold: 2,
            }),
        ];

        const native = buildProxySigningPlan(ADDR_MULTISIG, accounts, METHOD_HEX, noRels, false);
        const alien = buildProxySigningPlan(foreign(ADDR_MULTISIG), accounts, METHOD_HEX, noRels, false);

        expect(native.kind).toBe(KIND.multisig);
        expect(alien.kind).toBe(native.kind);
        if (alien.kind === KIND.multisig && native.kind === KIND.multisig) {
            expect(alien.multisigAddress).toBe(native.multisigAddress);
            expect(alien.signatoryAddress).toBe(native.signatoryAddress);
        }
    });

    it('offers the delegate routes of a real account in either prefix', () => {
        const accounts = [account('r1', 'Real', ADDR_REAL), account('d1', 'Delegate', ADDR_DELEGATE)];
        const rels = [proxyRel(ADDR_REAL, ADDR_DELEGATE)];

        const native = buildProxySigningPlan(ADDR_REAL, accounts, METHOD_HEX, rels, false);
        const alien = buildProxySigningPlan(foreign(ADDR_REAL), accounts, METHOD_HEX, rels, false);

        expect(native.kind).toBe('regular_proxy_options');
        expect(alien.kind).toBe(native.kind);
        if (alien.kind === 'regular_proxy_options' && native.kind === 'regular_proxy_options') {
            expect(alien.executeViaDelegate.bestDelegate).toEqual(native.executeViaDelegate.bestDelegate);
            expect(alien.feePayerAddress).toBe(ADDR_REAL);
        }
    });

    it('reports the fee payer of a plain account in vault format for either prefix', () => {
        const accounts = [account('a1', 'Plain', ADDR_CTRL)];

        const native = buildProxySigningPlan(ADDR_CTRL, accounts, METHOD_HEX, noRels, false);
        const alien = buildProxySigningPlan(foreign(ADDR_CTRL), accounts, METHOD_HEX, noRels, false);

        expect(native.kind).toBe(KIND.direct);
        expect(alien.kind).toBe(KIND.direct);
        expect(alien.feePayerAddress).toBe(ADDR_CTRL);
    });

    it('leaves an address that belongs to no account untouched', () => {
        const plan = buildProxySigningPlan(foreign(ADDR_PURE), [], METHOD_HEX, noRels, false);

        expect(plan.kind).toBe(KIND.direct);
        expect(plan.feePayerAddress).toBe(foreign(ADDR_PURE));
    });
});

describe('resolveSignPayloadExecution — foreign ss58 prefixes', () => {
    it('resolves the controller as signer for a foreign-prefix pure proxy', () => {
        const accounts = [
            account('c1', 'Controller', ADDR_CTRL),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const rels = [pureRel(ADDR_PURE, ADDR_CTRL)];

        const native = resolveSignPayloadExecution(ADDR_PURE, accounts, METHOD_HEX, undefined, rels);
        const alien = resolveSignPayloadExecution(foreign(ADDR_PURE), accounts, METHOD_HEX, undefined, rels);

        expect(native.effectiveSignerAddress).toBe(ADDR_CTRL);
        expect(alien.effectiveSignerAddress).toBe(native.effectiveSignerAddress);
        expect(alien.effectiveProxyFor).toEqual(native.effectiveProxyFor);
    });

    it('treats a foreign-prefix proxy target that is the signer itself as no proxy at all', () => {
        const accounts = [account('d1', 'Delegate', ADDR_DELEGATE), account('r1', 'Real', ADDR_REAL)];
        const rels = [proxyRel(ADDR_REAL, ADDR_DELEGATE), proxyRel(ADDR_DELEGATE, ADDR_REAL)];
        const selfProxyFor = { realAddress: foreign(ADDR_DELEGATE), proxyType: 'Any', delay: 0 };

        const native = resolveSignPayloadExecution(
            ADDR_DELEGATE,
            accounts,
            METHOD_HEX,
            {
                realAddress: ADDR_DELEGATE,
                proxyType: 'Any',
                delay: 0,
            },
            rels,
        );
        const alien = resolveSignPayloadExecution(ADDR_DELEGATE, accounts, METHOD_HEX, selfProxyFor, rels);

        expect(native.effectiveProxyFor).toBeUndefined();
        expect(alien.effectiveProxyFor).toBeUndefined();
        expect(alien.effectiveSignerAddress).toBe(native.effectiveSignerAddress);
    });
});

describe('proxy lookup helpers — foreign ss58 prefixes', () => {
    it('finds the pure proxy controller for a foreign-prefix address', () => {
        const accounts = [
            account('c1', 'Controller', ADDR_CTRL),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const rels = [pureRel(ADDR_PURE, ADDR_CTRL)];

        expect(findPureProxyController(foreign(ADDR_PURE), accounts, rels)?.controllerAddress).toBe(ADDR_CTRL);
        expect(findAllPureProxyControllers(foreign(ADDR_PURE), accounts, rels)).toHaveLength(1);
    });

    it('finds the best delegate of a foreign-prefix real address', () => {
        const accounts = [account('r1', 'Real', ADDR_REAL), account('d1', 'Delegate', ADDR_DELEGATE)];
        const rels = [proxyRel(ADDR_REAL, ADDR_DELEGATE)];

        expect(findBestDelegateForReal(foreign(ADDR_REAL), accounts, rels)?.delegateAddress).toBe(ADDR_DELEGATE);
    });
});
