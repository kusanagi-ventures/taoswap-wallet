/**
 * Unit tests for mandatory vs optional signing routes.
 *
 * A call the dApp already wrapped in `proxy.proxy` / `proxy.proxyAnnounced` can be signed
 * directly, so the extra routes on top of it are a choice and get suppressed. Routes that are
 * the only way a signature can exist at all — pure proxy, multisig — are never suppressed:
 * suppressing them is what made `proxy.*` requests unsignable in issue #148.
 */
import { describe, expect, it } from 'vitest';
import { buildProxySigningPlan } from '../proxy-signing-plan';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../shared/types';

const ADDR_CTRL = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_DELEGATE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_REAL = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
const ADDR_MULTISIG = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const CREATED = '2026-01-01T00:00:00.000Z';
const METHOD_HEX = '0x0400aabbcc';

/** The flag `isAlreadyProxyApprovalCall` computes: the dApp sent `proxy.proxy` or `proxy.proxyAnnounced`. */
const PRE_WRAPPED = true;
const PLAIN_CALL = false;

function account(
    id: string,
    label: string,
    address: string,
    signer: VaultAccountPublicInfo['signer'] = { kind: KIND.software },
): VaultAccountPublicInfo {
    return { id, label, address, createdAt: CREATED, signer };
}

function rel(
    kind: typeof KIND.proxy | typeof KIND.pure_proxy,
    realAddress: string,
    delegateAddress: string,
): ProxyRelationship {
    return {
        id: `${kind}:${realAddress}:${delegateAddress}`,
        kind,
        realAddress,
        delegateAddress,
        proxyType: 'Any',
        delay: 0,
        createdAt: CREATED,
        realPaysFee: false,
    };
}

describe('mandatory routes survive a pre-wrapped call', () => {
    it('routes a pure proxy through its controller for an ordinary call', () => {
        const accounts = [
            account('c1', 'Controller', ADDR_CTRL),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const plan = buildProxySigningPlan(
            ADDR_PURE,
            accounts,
            METHOD_HEX,
            [rel(KIND.pure_proxy, ADDR_PURE, ADDR_CTRL)],
            PLAIN_CALL,
        );

        expect(plan.kind).toBe(KIND.pure);
        if (plan.kind === KIND.pure) expect(plan.controllerAddress).toBe(ADDR_CTRL);
    });

    it('keeps routing a pure proxy through its controller when the dApp pre-wrapped the call', () => {
        const accounts = [
            account('c1', 'Controller', ADDR_CTRL),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const plan = buildProxySigningPlan(
            ADDR_PURE,
            accounts,
            METHOD_HEX,
            [rel(KIND.pure_proxy, ADDR_PURE, ADDR_CTRL)],
            PRE_WRAPPED,
        );

        expect(plan.kind).toBe(KIND.pure);
        if (plan.kind === KIND.pure) expect(plan.controllerAddress).toBe(ADDR_CTRL);
    });

    it('keeps signatory selection for a multisig when the dApp pre-wrapped the call', () => {
        const accounts = [
            account('s1', 'Signatory', ADDR_CTRL),
            account('m1', 'Multisig', ADDR_MULTISIG, {
                kind: KIND.multisig,
                signatories: [ADDR_CTRL, ADDR_DELEGATE],
                threshold: 2,
            }),
        ];
        const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, METHOD_HEX, [], PRE_WRAPPED);

        expect(plan.kind).toBe(KIND.multisig);
        if (plan.kind === KIND.multisig) {
            expect(plan.signatoryAddress).toBe(ADDR_CTRL);
            expect(plan.eligibleSignatories.map((a) => a.address)).toEqual([ADDR_CTRL]);
        }
    });

    it('blocks a pure proxy whose controller is missing, pre-wrapped or not', () => {
        const accounts = [account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy })];
        for (const wrapped of [PLAIN_CALL, PRE_WRAPPED]) {
            const plan = buildProxySigningPlan(
                ADDR_PURE,
                accounts,
                METHOD_HEX,
                [rel(KIND.pure_proxy, ADDR_PURE, ADDR_CTRL)],
                wrapped,
            );
            expect(plan.kind).toBe('pure_incomplete');
        }
    });
});

describe('optional routes are suppressed for a pre-wrapped call', () => {
    it('drops the delegate routes of a plain signing account', () => {
        const accounts = [account('r1', 'Real', ADDR_REAL), account('d1', 'Delegate', ADDR_DELEGATE)];
        const relationships = [rel(KIND.proxy, ADDR_REAL, ADDR_DELEGATE)];

        expect(buildProxySigningPlan(ADDR_REAL, accounts, METHOD_HEX, relationships, PLAIN_CALL).kind).toBe(
            'regular_proxy_options',
        );
        expect(buildProxySigningPlan(ADDR_REAL, accounts, METHOD_HEX, relationships, PRE_WRAPPED).kind).toBe(
            KIND.direct,
        );
    });

    it('drops the extra routes of a multisig but keeps its signatories', () => {
        const accounts = [
            account('s1', 'Signatory', ADDR_CTRL),
            account('m1', 'Multisig', ADDR_MULTISIG, {
                kind: KIND.multisig,
                signatories: [ADDR_CTRL],
                threshold: 1,
            }),
            account('d1', 'Delegate', ADDR_DELEGATE),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const relationships = [
            rel(KIND.proxy, ADDR_REAL, ADDR_MULTISIG),
            rel(KIND.proxy, ADDR_MULTISIG, ADDR_DELEGATE),
            rel(KIND.pure_proxy, ADDR_PURE, ADDR_MULTISIG),
        ];

        const plain = buildProxySigningPlan(ADDR_MULTISIG, accounts, METHOD_HEX, relationships, PLAIN_CALL);
        expect(plain.kind).toBe(KIND.multisig);
        if (plain.kind === KIND.multisig) {
            expect(plain.proxies.length).toBeGreaterThan(0);
            expect(plain.pureProxies.length).toBeGreaterThan(0);
            expect(plain.ownDelegates.length).toBeGreaterThan(0);
            expect(plain.bestOwnDelegate).not.toBeNull();
        }

        const wrapped = buildProxySigningPlan(ADDR_MULTISIG, accounts, METHOD_HEX, relationships, PRE_WRAPPED);
        expect(wrapped.kind).toBe(KIND.multisig);
        if (wrapped.kind === KIND.multisig) {
            expect(wrapped.proxies).toEqual([]);
            expect(wrapped.pureProxies).toEqual([]);
            expect(wrapped.ownDelegates).toEqual([]);
            expect(wrapped.bestOwnDelegate).toBeNull();
            expect(wrapped.eligibleSignatories.map((a) => a.address)).toEqual([ADDR_CTRL]);
        }
    });

    it('drops the act-on-behalf routes of a delegate account', () => {
        const accounts = [account('d1', 'Delegate', ADDR_DELEGATE)];
        const relationships = [rel(KIND.proxy, ADDR_REAL, ADDR_DELEGATE)];

        expect(buildProxySigningPlan(ADDR_DELEGATE, accounts, METHOD_HEX, relationships, PLAIN_CALL).kind).toBe(
            'regular_proxy_options',
        );
        expect(buildProxySigningPlan(ADDR_DELEGATE, accounts, METHOD_HEX, relationships, PRE_WRAPPED).kind).toBe(
            KIND.direct,
        );
    });

    it('still returns direct for an empty method, pre-wrapped or not', () => {
        const accounts = [account('r1', 'Real', ADDR_REAL)];
        for (const wrapped of [PLAIN_CALL, PRE_WRAPPED]) {
            expect(buildProxySigningPlan(ADDR_REAL, accounts, '', [], wrapped).kind).toBe(KIND.direct);
        }
    });
});

describe('every plan kind reacts to a pre-wrapped call as specified', () => {
    const ADDR_SIGNATORY_B = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
    const ADDR_OUTSIDE = '5D5Ff2fXvCBQVPmQKvhWJDdgFa9GEEbSNKDNsemHwUwzYVGa';

    function multisigAccount(address: string, signatories: string[], threshold = 2): VaultAccountPublicInfo {
        return account('m1', 'Multisig', address, { kind: KIND.multisig, signatories, threshold });
    }

    it('keeps a pure proxy controlled by a multisig routed through its signatories', () => {
        const accounts = [
            account('s1', 'Signatory', ADDR_CTRL),
            multisigAccount(ADDR_MULTISIG, [ADDR_CTRL, ADDR_SIGNATORY_B]),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const relationships = [rel(KIND.pure_proxy, ADDR_PURE, ADDR_MULTISIG)];

        for (const wrapped of [PLAIN_CALL, PRE_WRAPPED]) {
            const plan = buildProxySigningPlan(ADDR_PURE, accounts, METHOD_HEX, relationships, wrapped);
            expect(plan.kind).toBe('pure_via_multisig');
            if (plan.kind === 'pure_via_multisig') {
                expect(plan.multisigAddress).toBe(ADDR_MULTISIG);
                expect(plan.pureProxyAddress).toBe(ADDR_PURE);
                expect(plan.signatoryAddress).toBe(ADDR_CTRL);
                expect(plan.eligibleSignatories.map((a) => a.address)).toEqual([ADDR_CTRL]);
            }
        }
    });

    it('keeps a pure proxy blocked when its multisig controller has no signatory in the wallet', () => {
        const accounts = [
            multisigAccount(ADDR_MULTISIG, ['5NotInWalletOne', '5NotInWalletTwo']),
            account('p1', 'Pure', ADDR_PURE, { kind: KIND.pure_proxy }),
        ];
        const relationships = [rel(KIND.pure_proxy, ADDR_PURE, ADDR_MULTISIG)];

        for (const wrapped of [PLAIN_CALL, PRE_WRAPPED]) {
            const plan = buildProxySigningPlan(ADDR_PURE, accounts, METHOD_HEX, relationships, wrapped);
            expect(plan.kind).toBe('multisig_incomplete');
            if (plan.kind === 'multisig_incomplete') {
                expect(plan.multisigAddress).toBe(ADDR_MULTISIG);
                expect(plan.signatories).toEqual(['5NotInWalletOne', '5NotInWalletTwo']);
            }
        }
    });

    it('keeps a multisig blocked when none of its signatories is in the wallet', () => {
        const accounts = [multisigAccount(ADDR_MULTISIG, ['5NotInWalletOne', '5NotInWalletTwo'])];

        for (const wrapped of [PLAIN_CALL, PRE_WRAPPED]) {
            const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, METHOD_HEX, [], wrapped);
            expect(plan.kind).toBe('multisig_incomplete');
            if (plan.kind === 'multisig_incomplete') {
                expect(plan.signatories).toEqual(['5NotInWalletOne', '5NotInWalletTwo']);
            }
        }
    });

    it('drops the delegate routes of a real account the wallet does not hold', () => {
        const accounts = [account('d1', 'Delegate', ADDR_DELEGATE)];
        const relationships = [rel(KIND.proxy, ADDR_OUTSIDE, ADDR_DELEGATE)];

        expect(buildProxySigningPlan(ADDR_OUTSIDE, accounts, METHOD_HEX, relationships, PLAIN_CALL).kind).toBe(
            'real_with_delegates',
        );
        expect(buildProxySigningPlan(ADDR_OUTSIDE, accounts, METHOD_HEX, relationships, PRE_WRAPPED).kind).toBe(
            KIND.direct,
        );
    });

    it('drops the act-on-behalf routes of a delegate the wallet does not hold', () => {
        const relationships = [rel(KIND.proxy, ADDR_REAL, ADDR_OUTSIDE)];

        expect(buildProxySigningPlan(ADDR_OUTSIDE, [], METHOD_HEX, relationships, PLAIN_CALL).kind).toBe(
            'delegate_for_reals',
        );
        expect(buildProxySigningPlan(ADDR_OUTSIDE, [], METHOD_HEX, relationships, PRE_WRAPPED).kind).toBe(KIND.direct);
    });
});
