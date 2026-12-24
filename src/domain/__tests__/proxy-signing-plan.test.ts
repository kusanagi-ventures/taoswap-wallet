/**
 * Unit tests for proxy-signing-plan.
 */
import { APPROVAL_ERROR_MESSAGES } from '../../shared/tx-messages';
import { describe, expect, it } from 'vitest';
import {
    buildProxySigningPlan,
    enrichRelationshipsWithEligibility,
    findPureProxyController,
    findPureProxyManager,
    preferredRelation,
    findAllPureProxyControllers,
    findBestDelegateForReal,
    findBestProxiedForDelegate,
    PROXY_ELIGIBILITY_ERRORS,
    SIGNER_MISSING_ERRORS,
    resolveSignPayloadExecution,
} from '../proxy-signing-plan';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../shared/types';
import { createProxyCapabilityChecker, PROXY_CONDITION_KIND } from '../../shared/proxy-filter';
import { SMALL_TRANSFER_LIMIT_RAO } from '../../shared/__tests__/fixtures/proxy-filter-conditions';

const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_REAL = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const CREATED = '2026-01-01T00:00:00.000Z';

function delegateAcc(): VaultAccountPublicInfo {
    return {
        id: 'd1',
        label: 'Delegate',
        address: ADDR_DELEGATE,
        createdAt: CREATED,
        signer: { kind: KIND.software },
    };
}

function proxyRel(
    overrides: Partial<ProxyRelationship> & Pick<ProxyRelationship, 'id' | 'realAddress' | 'proxyType' | 'delay'>,
): ProxyRelationship {
    return {
        kind: KIND.proxy,
        delegateAddress: ADDR_DELEGATE,
        createdAt: CREATED,
        realPaysFee: false,
        ...overrides,
    };
}

function pureRel(
    overrides: Partial<ProxyRelationship> & Pick<ProxyRelationship, 'id' | 'realAddress' | 'proxyType' | 'delay'>,
): ProxyRelationship {
    return {
        kind: KIND.pure_proxy,
        delegateAddress: ADDR_DELEGATE,
        createdAt: CREATED,
        realPaysFee: false,
        ...overrides,
    };
}

function makePureAccount(): VaultAccountPublicInfo {
    return {
        id: 'p1',
        label: 'Pure',
        address: ADDR_PURE,
        createdAt: CREATED,
        signer: { kind: KIND.pure_proxy },
    };
}

const emptyRels: ProxyRelationship[] = [];

const ROUTE_GONE = APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable;

describe('buildProxySigningPlan', () => {
    it('returns direct when method is empty', () => {
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [], '', emptyRels, false);
        expect(plan.kind).toBe(KIND.direct);
        if (plan.kind === KIND.direct) expect(plan.feePayerAddress).toBe(ADDR_DELEGATE);
    });

    it('returns direct for already proxy.proxy call', () => {
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [], '0x1000', emptyRels, true);
        expect(plan.kind).toBe(KIND.direct);
    });

    it('returns delegate_for_reals when signing address is a delegate', () => {
        const relOk = proxyRel({ id: 'r1', realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 });
        const relDelayed = proxyRel({ id: 'r2', realAddress: ADDR_REAL, proxyType: 'Staking', delay: 10 });
        const rels = [relOk, relDelayed];
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [delegateAcc()], '0x0400', rels, false);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.actOnBehalf.proxiedAccounts).toHaveLength(2);
            expect(plan.actOnBehalf.bestProxied!.proxyType).toBe('Any');
            expect(plan.actOnBehalf.bestProxied!.delay).toBe(0);
            expect(plan.feePayerAddress).toBe(ADDR_DELEGATE);
        }
    });

    it('returns pure when controller lists pure relationship', () => {
        const rel = pureRel({ id: 'pure1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const plan = buildProxySigningPlan(ADDR_PURE, [delegateAcc()], '0x0400', [rel], false);
        expect(plan.kind).toBe(KIND.pure);
        if (plan.kind === KIND.pure) {
            expect(plan.controllerAddress).toBe(ADDR_DELEGATE);
            expect(plan.feePayerAddress).toBe(ADDR_DELEGATE);
            expect(plan.proxyFor.realAddress).toBe(ADDR_PURE);
            expect(plan.proxyDelay).toBe(0);
        }
    });

    it('sets feePayerAddress to signingAddress when realPaysFee is true for KIND.pure', () => {
        const rel = pureRel({ id: 'pure1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0, realPaysFee: true });
        const plan = buildProxySigningPlan(ADDR_PURE, [delegateAcc()], '0x0400', [rel], false);
        expect(plan.kind).toBe(KIND.pure);
        if (plan.kind === KIND.pure) {
            expect(plan.feePayerAddress).toBe(ADDR_PURE);
            expect(plan.controllerAddress).toBe(ADDR_DELEGATE);
        }
    });

    it('returns pure_incomplete when pure account has no controller in vault', () => {
        const pure = makePureAccount();
        const plan = buildProxySigningPlan(ADDR_PURE, [pure], '0x0400', emptyRels, false);
        expect(plan.kind).toBe('pure_incomplete');
    });
});

describe('resolveSignPayloadExecution', () => {
    it('uses userProxyFor for pure when provided', () => {
        const rel = pureRel({ id: 'pure1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const userChoice = { realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 };
        const exec = resolveSignPayloadExecution(ADDR_PURE, [delegateAcc()], '0x0400', userChoice, [rel]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor?.proxyType).toBe('Staking');
    });

    it('falls back to plan.proxyFor for pure when userProxyFor is undefined', () => {
        const rel = pureRel({ id: 'pure1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const exec = resolveSignPayloadExecution(ADDR_PURE, [delegateAcc()], '0x0400', undefined, [rel]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor?.proxyType).toBe('Any');
    });

    it('signs for a pure proxy with the controller that was reviewed, or not at all', () => {
        const choice = { realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 };
        const resolve = (controller: string) =>
            resolveSignPayloadExecution(
                ADDR_PURE,
                [delegateAcc(), { ...delegateAcc(), id: 'd2', address: ADDR_REAL }],
                '0x0400',
                choice,
                [
                    pureRel({
                        id: 'pure1',
                        realAddress: ADDR_PURE,
                        delegateAddress: controller,
                        proxyType: 'Any',
                        delay: 0,
                    }),
                ],
                undefined,
                ADDR_DELEGATE,
            );
        expect(resolve(ADDR_DELEGATE).effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(() => resolve(ADDR_REAL)).toThrow(ROUTE_GONE);
    });

    it('throws for pure_incomplete', () => {
        const pure = makePureAccount();
        expect(() => resolveSignPayloadExecution(ADDR_PURE, [pure], '0x0400', undefined, emptyRels)).toThrow(
            SIGNER_MISSING_ERRORS.pureProxyControllerMissing,
        );
    });
});

describe('findPureProxyManager', () => {
    it('takes a delayed Any over an immediate narrower type, which could not manage the proxy', () => {
        const staking = pureRel({ id: 'staking', realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 });
        const any = pureRel({ id: 'any', realAddress: ADDR_PURE, proxyType: 'Any', delay: 100 });
        const manager = findPureProxyManager(ADDR_PURE, [delegateAcc()], [staking, any]);
        expect(manager?.proxyFor).toEqual({ realAddress: ADDR_PURE, proxyType: 'Any', delay: 100 });
        expect(findPureProxyManager(ADDR_PURE, [delegateAcc()], [staking])).toBeNull();
    });
});

it('prefers a relation that acts at once, then Any, then the shortest delay', () => {
    const relations = [
        { proxyType: 'Any', delay: 7_200 },
        { proxyType: 'Staking', delay: 10 },
        { proxyType: 'Any', delay: 100 },
    ];
    expect(preferredRelation(relations)).toBe(relations[2]);
    expect(preferredRelation([...relations, { proxyType: 'Staking', delay: 0 }])?.delay).toBe(0);
    expect(preferredRelation([])).toBeUndefined();
});

describe('findPureProxyController', () => {
    it('matches first controller in vault order', () => {
        const rel = pureRel({ id: 'pure1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const c1 = delegateAcc();
        const c2: VaultAccountPublicInfo = { ...delegateAcc(), address: ADDR_REAL, id: 'c2' };
        const rel2 = pureRel({
            id: 'pure2',
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            delegateAddress: ADDR_REAL,
        });
        const res = findPureProxyController(ADDR_PURE, [c1, c2], [rel, rel2]);
        expect(res?.controllerAddress).toBe(ADDR_DELEGATE);
        expect(res?.delay).toBe(0);
    });

    it('prioritizes Any type over other types', () => {
        const relStaking = pureRel({ id: 'staking1', realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 });
        const relAny = pureRel({ id: 'any1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const res = findPureProxyController(ADDR_PURE, [delegateAcc()], [relStaking, relAny]);
        expect(res?.proxyFor.proxyType).toBe('Any');
    });

    it('falls back to non-Any when no Any exists', () => {
        const relStaking = pureRel({ id: 'staking1', realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 });
        const res = findPureProxyController(ADDR_PURE, [delegateAcc()], [relStaking]);
        expect(res?.proxyFor.proxyType).toBe('Staking');
    });

    it('returns null when no pure proxy relationship exists', () => {
        expect(findPureProxyController(ADDR_PURE, [delegateAcc()], [])).toBeNull();
    });

    it('ignores non-pure-proxy relationships when resolving controller', () => {
        const relProxy: ProxyRelationship = proxyRel({
            id: 'proxy_other',
            realAddress: ADDR_REAL,
            proxyType: 'Staking',
            delay: 0,
        });
        const relPure = pureRel({ id: 'proxy_pure', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const res = findPureProxyController(ADDR_PURE, [delegateAcc()], [relProxy, relPure]);
        expect(res).not.toBeNull();
        expect(res!.proxyFor.realAddress).toBe(ADDR_PURE);
    });

    it('falls back to delay>0 + Any when no delay=0 exists', () => {
        const rels = [
            pureRel({ id: 'r_staking', realAddress: ADDR_PURE, proxyType: 'Staking', delay: 100 }),
            pureRel({ id: 'r_any', realAddress: ADDR_PURE, proxyType: 'Any', delay: 50 }),
        ];
        const res = findPureProxyController(ADDR_PURE, [delegateAcc()], rels);
        expect(res).not.toBeNull();
        expect(res!.proxyFor.proxyType).toBe('Any');
        expect(res!.proxyFor.delay).toBe(50);
        expect(res!.delay).toBe(50);
    });

    it('falls back to delay>0 + specific type as last resort', () => {
        const rels = [pureRel({ id: 'r_transfer', realAddress: ADDR_PURE, proxyType: 'Transfer', delay: 200 })];
        const res = findPureProxyController(ADDR_PURE, [delegateAcc()], rels);
        expect(res).not.toBeNull();
        expect(res!.proxyFor.proxyType).toBe('Transfer');
        expect(res!.proxyFor.delay).toBe(200);
    });

    it('includes delay on proxyFor matching the chosen relationship', () => {
        const rels = [pureRel({ id: 'r1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 7 })];
        const res = findPureProxyController(ADDR_PURE, [delegateAcc()], rels);
        expect(res?.proxyFor).toEqual({ realAddress: ADDR_PURE, proxyType: 'Any', delay: 7 });
        expect(res?.delay).toBe(7);
    });

    it('returns realPaysFee from relationship', () => {
        const rels = [pureRel({ id: 'pp1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0, realPaysFee: true })];
        const result = findPureProxyController(ADDR_PURE, [delegateAcc()], rels);
        expect(result?.realPaysFee).toBe(true);
    });
});

describe('findAllPureProxyControllers', () => {
    it('returns all pure relationships regardless of delay', () => {
        const relAny = pureRel({ id: 'r_any', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const relStaking = pureRel({ id: 'r_staking', realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 });
        const relDelayed = pureRel({ id: 'r_delayed', realAddress: ADDR_PURE, proxyType: 'Transfer', delay: 5 });
        const results = findAllPureProxyControllers(ADDR_PURE, [delegateAcc()], [relAny, relStaking, relDelayed]);
        expect(results).toHaveLength(3);
        expect(results.map((r) => r.proxyFor.proxyType).sort()).toEqual(['Any', 'Staking', 'Transfer']);
    });

    it('includes realPaysFee in returned entries', () => {
        const rels = [
            pureRel({ id: 'pp1', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0, realPaysFee: true }),
            pureRel({
                id: 'pp2',
                realAddress: ADDR_PURE,
                proxyType: 'Staking',
                delay: 0,
                realPaysFee: false,
                delegateAddress: ADDR_REAL,
            }),
        ];
        const accounts = [delegateAcc(), { ...delegateAcc(), id: 'r1', address: ADDR_REAL, label: 'Real' }];
        const results = findAllPureProxyControllers(ADDR_PURE, accounts, rels);
        expect(results[0].realPaysFee).toBe(true);
        expect(results[1].realPaysFee).toBe(false);
    });
});

describe('buildProxySigningPlan — eligiblePureProxies', () => {
    it('populates eligiblePureProxies with same-controller entries', () => {
        const relAny = pureRel({ id: 'r_any', realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 });
        const relStaking = pureRel({ id: 'r_staking', realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 });
        const plan = buildProxySigningPlan(ADDR_PURE, [delegateAcc()], '0x0400', [relAny, relStaking], false);
        expect(plan.kind).toBe(KIND.pure);
        if (plan.kind === KIND.pure) {
            expect(plan.eligiblePureProxies).toHaveLength(2);
            expect(plan.proxyFor.proxyType).toBe('Any');
        }
    });
});

const ADDR_MULTISIG = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYUM3aUFhA';
const ADDR_SIGNATORY_2 = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

function multisigAcc(signatories: string[] = [ADDR_DELEGATE, ADDR_SIGNATORY_2], threshold = 2): VaultAccountPublicInfo {
    return {
        id: 'ms1',
        label: 'Multisig',
        address: ADDR_MULTISIG,
        createdAt: CREATED,
        signer: { kind: KIND.multisig, signatories, threshold },
    };
}

function signatory2Acc(): VaultAccountPublicInfo {
    return {
        id: 's2',
        label: 'Signatory 2',
        address: ADDR_SIGNATORY_2,
        createdAt: CREATED,
        signer: { kind: KIND.software },
    };
}

describe('buildProxySigningPlan — multisig', () => {
    it('returns multisig when signing address is multisig with eligible signatories', () => {
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, '0x0400', [], false);
        expect(plan.kind).toBe(KIND.multisig);
        if (plan.kind === KIND.multisig) {
            expect(plan.multisigAddress).toBe(ADDR_MULTISIG);
            expect(plan.threshold).toBe(2);
            expect(plan.allSignatories).toEqual([ADDR_DELEGATE, ADDR_SIGNATORY_2]);
            expect(plan.eligibleSignatories).toHaveLength(2);
            expect(plan.feePayerAddress).toBe(ADDR_DELEGATE);
            expect(plan.ownDelegates).toHaveLength(0);
            expect(plan.bestOwnDelegate).toBeNull();
        }
    });

    it('populates pureProxies when multisig is delegate for a pure proxy', () => {
        const pureAddr = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
        const rel = pureRel({
            id: 'pp1',
            realAddress: pureAddr,
            proxyType: 'Any',
            delay: 0,
            delegateAddress: ADDR_MULTISIG,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, '0x0400', [rel], false);
        expect(plan.kind).toBe(KIND.multisig);
        if (plan.kind === KIND.multisig) {
            expect(plan.pureProxies).toHaveLength(1);
            expect(plan.pureProxies[0].proxyFor.realAddress).toBe(pureAddr);
            expect(plan.pureProxies[0].controllerAddress).toBe(ADDR_MULTISIG);
            expect(plan.pureProxies[0].relationshipId).toBe('pp1');
        }
    });

    it('populates ownDelegates when multisig has delegates that can sign', () => {
        const rel = proxyRel({
            id: 'od1',
            realAddress: ADDR_MULTISIG,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, '0x0400', [rel], false);
        expect(plan.kind).toBe(KIND.multisig);
        if (plan.kind === KIND.multisig) {
            expect(plan.ownDelegates).toHaveLength(1);
            expect(plan.ownDelegates[0].relationship.delegateAddress).toBe(ADDR_DELEGATE);
            expect(plan.bestOwnDelegate).not.toBeNull();
            expect(plan.bestOwnDelegate!.delegateAddress).toBe(ADDR_DELEGATE);
        }
    });

    it('excludes non-signable accounts from ownDelegates', () => {
        const pureAcc = makePureAccount();
        const rel = proxyRel({
            id: 'od2',
            realAddress: ADDR_MULTISIG,
            delegateAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc(), pureAcc];
        const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, '0x0400', [rel], false);
        expect(plan.kind).toBe(KIND.multisig);
        if (plan.kind === KIND.multisig) {
            expect(plan.ownDelegates).toHaveLength(0);
            expect(plan.bestOwnDelegate).toBeNull();
        }
    });

    it('returns multisig_incomplete when no signatory is in wallet', () => {
        const accounts = [multisigAcc()];
        const plan = buildProxySigningPlan(ADDR_MULTISIG, accounts, '0x0400', [], false);
        expect(plan.kind).toBe('multisig_incomplete');
        if (plan.kind === 'multisig_incomplete') {
            expect(plan.multisigAddress).toBe(ADDR_MULTISIG);
        }
    });

    it('returns pure_via_multisig when pure proxy controller is multisig', () => {
        const rel = pureRel({
            id: 'pm1',
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            delegateAddress: ADDR_MULTISIG,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const plan = buildProxySigningPlan(ADDR_PURE, accounts, '0x0400', [rel], false);
        expect(plan.kind).toBe('pure_via_multisig');
        if (plan.kind === 'pure_via_multisig') {
            expect(plan.pureProxyAddress).toBe(ADDR_PURE);
            expect(plan.multisigAddress).toBe(ADDR_MULTISIG);
            expect(plan.threshold).toBe(2);
            expect(plan.eligibleSignatories).toHaveLength(2);
        }
    });
});

describe('resolveSignPayloadExecution — multisig', () => {
    it('resolves signatory for multisig plan', () => {
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const exec = resolveSignPayloadExecution(ADDR_MULTISIG, accounts, '0x0400', undefined, []);
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveMultisigFor).toBeDefined();
        expect(exec.effectiveMultisigFor!.multisigAddress).toBe(ADDR_MULTISIG);
        expect(exec.effectiveMultisigFor!.threshold).toBe(2);
    });

    it('uses userSignatory when provided', () => {
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const exec = resolveSignPayloadExecution(ADDR_MULTISIG, accounts, '0x0400', undefined, [], ADDR_SIGNATORY_2);
        expect(exec.effectiveSignerAddress).toBe(ADDR_SIGNATORY_2);
        expect(exec.effectiveMultisigFor!.signatoryAddress).toBe(ADDR_SIGNATORY_2);
    });

    it('resolves pure_via_multisig with default proxyFor', () => {
        const rel = pureRel({
            id: 'pm1',
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            delegateAddress: ADDR_MULTISIG,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const exec = resolveSignPayloadExecution(ADDR_PURE, accounts, '0x0400', undefined, [rel]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor?.realAddress).toBe(ADDR_PURE);
        expect(exec.effectiveMultisigFor!.multisigAddress).toBe(ADDR_MULTISIG);
    });

    it('resolves pure_via_multisig with userProxyFor override', () => {
        const rel = pureRel({
            id: 'pm1',
            realAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
            delegateAddress: ADDR_MULTISIG,
        });
        const userProxy = { realAddress: ADDR_PURE, proxyType: 'Staking', delay: 0 };
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const exec = resolveSignPayloadExecution(ADDR_PURE, accounts, '0x0400', userProxy, [rel]);
        expect(exec.effectiveProxyFor?.proxyType).toBe('Staking');
    });

    it('resolves delegate bypass when userDelegateAddress and userProxyFor are provided for multisig', () => {
        const rel = proxyRel({
            id: 'od1',
            realAddress: ADDR_MULTISIG,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const userProxy = { realAddress: ADDR_MULTISIG, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(
            ADDR_MULTISIG,
            accounts,
            '0x0400',
            userProxy,
            [rel],
            undefined,
            ADDR_DELEGATE,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
        expect(exec.effectiveMultisigFor).toBeUndefined();
    });

    it('falls back to multisig wrapping when only userDelegateAddress provided without userProxyFor', () => {
        const rel = proxyRel({
            id: 'od1',
            realAddress: ADDR_MULTISIG,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [multisigAcc(), delegateAcc(), signatory2Acc()];
        const exec = resolveSignPayloadExecution(
            ADDR_MULTISIG,
            accounts,
            '0x0400',
            undefined,
            [rel],
            undefined,
            ADDR_DELEGATE,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toBeUndefined();
        expect(exec.effectiveMultisigFor).toBeDefined();
        expect(exec.effectiveMultisigFor!.multisigAddress).toBe(ADDR_MULTISIG);
    });

    it('throws for multisig_incomplete', () => {
        const accounts = [multisigAcc()];
        expect(() => resolveSignPayloadExecution(ADDR_MULTISIG, accounts, '0x0400', undefined, [])).toThrow(
            /signatory/i,
        );
    });
});

describe('findBestDelegateForReal', () => {
    it('returns null when no proxy relationships for real address', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        expect(findBestDelegateForReal(ADDR_REAL, [realAcc], [])).toBeNull();
    });

    it('returns null when delegate not in wallet', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const ADDR_EXT = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_EXT,
            proxyType: 'Any',
            delay: 0,
        });
        expect(findBestDelegateForReal(ADDR_REAL, [realAcc], [rel])).toBeNull();
    });

    it('skips delegates that cannot sign (pure_proxy)', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const pureAcc = makePureAccount();
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_PURE,
            proxyType: 'Any',
            delay: 0,
        });
        expect(findBestDelegateForReal(ADDR_REAL, [realAcc, pureAcc], [rel])).toBeNull();
    });

    it('picks delay=0 Any over delay=0 Staking', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relStaking = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
        const relAny = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const res = findBestDelegateForReal(ADDR_REAL, [realAcc, delegateAcc()], [relStaking, relAny]);
        expect(res?.proxyFor.proxyType).toBe('Any');
    });
});

describe('buildProxySigningPlan -- regular_proxy_options (execute via delegate)', () => {
    it('returns regular_proxy_options when signing address is real with delegate in wallet', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const plan = buildProxySigningPlan(ADDR_REAL, [realAcc, delegateAcc()], '0x0400', [rel], false);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.bestDelegate).not.toBeNull();
            expect(plan.executeViaDelegate.bestDelegate!.delegateAddress).toBe(ADDR_DELEGATE);
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(1);
            expect(plan.feePayerAddress).toBe(ADDR_REAL);
        }
    });

    it('returns KIND.direct when real has delegates but none are in wallet', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const ADDR_EXTERNAL = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_EXTERNAL,
            proxyType: 'Any',
            delay: 0,
        });
        const plan = buildProxySigningPlan(ADDR_REAL, [realAcc], '0x0400', [rel], false);
        expect(plan.kind).toBe(KIND.direct);
    });

    it('selects bestDelegate with delay=0 Any over delay>0', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relDelayed = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 10,
        });
        const relImmediate = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const plan = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relDelayed, relImmediate],
            false,
        );
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.bestDelegate).not.toBeNull();
            expect(plan.executeViaDelegate.bestDelegate!.proxyFor.proxyType).toBe('Any');
            expect(plan.executeViaDelegate.bestDelegate!.delay).toBe(0);
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(2);
        }
    });

    it('includes multisig delegate in regular_proxy_options plan', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relRegular = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const relMultisig = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_MULTISIG,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [realAcc, delegateAcc(), multisigAcc(), signatory2Acc()];
        const plan = buildProxySigningPlan(ADDR_REAL, accounts, '0x0400', [relRegular, relMultisig], false);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.multisigDelegates).toHaveLength(1);
            expect(plan.executeViaDelegate.multisigDelegates[0].multisigAddress).toBe(ADDR_MULTISIG);
            expect(plan.executeViaDelegate.multisigDelegates[0].threshold).toBe(2);
            expect(plan.executeViaDelegate.multisigDelegates[0].eligibleSignatories).toHaveLength(2);
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(2);
            expect(plan.executeViaDelegate.bestDelegate).not.toBeNull();
        }
    });

    it('returns regular_proxy_options with bestDelegate=null when only multisig delegates', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relMultisig = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_MULTISIG,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [realAcc, multisigAcc(), delegateAcc(), signatory2Acc()];
        const plan = buildProxySigningPlan(ADDR_REAL, accounts, '0x0400', [relMultisig], false);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.bestDelegate).toBeNull();
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(1);
            expect(plan.executeViaDelegate.multisigDelegates).toHaveLength(1);
        }
    });
});

describe('resolveSignPayloadExecution -- real_with_delegates', () => {
    it('signs directly when userProxyFor is undefined (checkbox off)', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const exec = resolveSignPayloadExecution(ADDR_REAL, [realAcc, delegateAcc()], '0x0400', undefined, [rel]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_REAL);
        expect(exec.effectiveProxyFor).toBeUndefined();
    });

    it('wraps via delegate when userProxyFor AND userDelegateAddress are provided', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const userProxy = { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            userProxy,
            [rel],
            undefined,
            ADDR_DELEGATE,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
    });

    it('falls back to direct when userProxyFor provided but no delegateAddress', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const userProxy = { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            userProxy,
            [rel],
            undefined,
            undefined,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_REAL);
        expect(exec.effectiveProxyFor).toBeUndefined();
    });

    it('wraps via multisig delegate when userProxyFor + userSignatory provided', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relMultisig = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_MULTISIG,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [realAcc, multisigAcc(), delegateAcc(), signatory2Acc()];
        const userProxy = { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(
            ADDR_REAL,
            accounts,
            '0x0400',
            userProxy,
            [relMultisig],
            ADDR_DELEGATE,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
        expect(exec.effectiveMultisigFor).toBeDefined();
        expect(exec.effectiveMultisigFor!.multisigAddress).toBe(ADDR_MULTISIG);
        expect(exec.effectiveMultisigFor!.threshold).toBe(2);
        expect(exec.effectiveMultisigFor!.allSignatories).toEqual([ADDR_DELEGATE, ADDR_SIGNATORY_2]);
        expect(exec.effectiveMultisigFor!.signatoryAddress).toBe(ADDR_DELEGATE);
    });

    it.each([false, true])(
        'signs for the multisig chosen among two that share a signatory (reversed: %s)',
        (reversed) => {
            const real = { ...delegateAcc(), id: 'real1', address: ADDR_REAL };
            const other = multisigAcc();
            const quick = {
                ...other,
                id: 'ms2',
                address: ADDR_PURE,
                signer: { ...other.signer, threshold: 1 },
            } as VaultAccountPublicInfo;
            const relationships = [ADDR_PURE, ADDR_MULTISIG].map((delegateAddress) =>
                proxyRel({ id: delegateAddress, realAddress: ADDR_REAL, delegateAddress, proxyType: 'Any', delay: 0 }),
            );
            if (reversed) relationships.reverse();
            const resolve = (delegate?: string, signatory = ADDR_DELEGATE) =>
                resolveSignPayloadExecution(
                    ADDR_REAL,
                    [real, multisigAcc(), quick, delegateAcc(), signatory2Acc()],
                    '0x0400',
                    { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 },
                    relationships,
                    signatory,
                    delegate,
                );
            for (const [address, threshold] of [
                [ADDR_MULTISIG, 2],
                [ADDR_PURE, 1],
            ] as const) {
                expect(resolve(address)).toMatchObject({
                    effectiveSignerAddress: ADDR_DELEGATE,
                    effectiveMultisigFor: { multisigAddress: address, threshold, signatoryAddress: ADDR_DELEGATE },
                });
            }
            // Nothing says which of the two: neither signs.
            expect(() => resolve()).toThrow();
            expect(() => resolve(ADDR_MULTISIG, ADDR_REAL)).toThrow();
        },
    );

    it('signs for a multisig that holds two grants, by the one chosen', () => {
        const real = { ...delegateAcc(), id: 'real1', address: ADDR_REAL };
        const grants = ['Any', 'Staking'].map((proxyType) =>
            proxyRel({ id: proxyType, realAddress: ADDR_REAL, delegateAddress: ADDR_MULTISIG, proxyType, delay: 0 }),
        );
        const chosen = { realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 };
        const resolve = (proxyFor: typeof chosen) =>
            resolveSignPayloadExecution(
                ADDR_REAL,
                [real, multisigAcc(), delegateAcc(), signatory2Acc()],
                '0x0400',
                proxyFor,
                grants,
                ADDR_DELEGATE,
                ADDR_MULTISIG,
            );
        expect(resolve(chosen)).toMatchObject({
            effectiveProxyFor: chosen,
            effectiveMultisigFor: { multisigAddress: ADDR_MULTISIG },
        });
        expect(() => resolve({ ...chosen, delay: 5 })).toThrow(ROUTE_GONE);
    });

    it.each([
        ['a multisig delegate', ADDR_REAL, ADDR_REAL, ADDR_DELEGATE, ADDR_MULTISIG],
        ['a delegate', ADDR_REAL, ADDR_REAL, undefined, ADDR_DELEGATE],
        ['an account it acts for', ADDR_DELEGATE, ADDR_REAL, undefined, undefined],
    ])('never signs in the place of %s that is gone', (_route, signing, realAddress, signatory, delegate) => {
        const real = { ...delegateAcc(), id: 'real1', address: ADDR_REAL };
        const other = proxyRel({
            id: 'other',
            realAddress: ADDR_SIGNATORY_2,
            delegateAddress: signing,
            proxyType: 'Any',
            delay: 0,
        });
        for (const relationships of [[], signing === ADDR_REAL ? [other] : []]) {
            expect(() =>
                resolveSignPayloadExecution(
                    signing,
                    [real, multisigAcc(), delegateAcc(), signatory2Acc()],
                    '0x0400',
                    { realAddress, proxyType: 'Any', delay: 0 },
                    relationships,
                    signatory,
                    delegate,
                ),
            ).toThrow(ROUTE_GONE);
        }
    });

    it('uses regular delegate path when userProxyFor + userDelegateAddress (no userSignatory)', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relRegular = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const relMultisig = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_MULTISIG,
            proxyType: 'Any',
            delay: 0,
        });
        const accounts = [realAcc, delegateAcc(), multisigAcc(), signatory2Acc()];
        const userProxy = { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(
            ADDR_REAL,
            accounts,
            '0x0400',
            userProxy,
            [relRegular, relMultisig],
            undefined,
            ADDR_DELEGATE,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
        expect(exec.effectiveMultisigFor).toBeUndefined();
    });
});

describe('findBestProxiedForDelegate', () => {
    it('returns null when no proxy relationships for delegate', () => {
        expect(findBestProxiedForDelegate(ADDR_DELEGATE, [])).toBeNull();
    });

    it('picks delay=0 Any over delay=0 Staking', () => {
        const relStaking = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
        const relAny = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const res = findBestProxiedForDelegate(ADDR_DELEGATE, [relStaking, relAny]);
        expect(res).not.toBeNull();
        expect(res!.proxyType).toBe('Any');
        expect(res!.delay).toBe(0);
    });

    it('picks delay=0 over delay>0', () => {
        const relDelayed = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 10,
        });
        const relImmediate = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
        const res = findBestProxiedForDelegate(ADDR_DELEGATE, [relDelayed, relImmediate]);
        expect(res).not.toBeNull();
        expect(res!.proxyType).toBe('Staking');
        expect(res!.delay).toBe(0);
    });

    it('works when real account is NOT in accounts array', () => {
        const ADDR_EXTERNAL = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_EXTERNAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const res = findBestProxiedForDelegate(ADDR_DELEGATE, [rel]);
        expect(res).not.toBeNull();
        expect(res!.realAddress).toBe(ADDR_EXTERNAL);
    });
});

describe('buildProxySigningPlan -- delegate_for_reals', () => {
    it('returns delegate_for_reals when signing address is delegate with proxy relationships', () => {
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [delegateAcc()], '0x0400', [rel], false);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.actOnBehalf.proxiedAccounts).toHaveLength(1);
            expect(plan.actOnBehalf.bestProxied!.realAddress).toBe(ADDR_REAL);
            expect(plan.actOnBehalf.bestProxied!.proxyType).toBe('Any');
            expect(plan.feePayerAddress).toBe(ADDR_DELEGATE);
        }
    });

    it('returns KIND.direct when no proxy relationships for delegate', () => {
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [delegateAcc()], '0x0400', [], false);
        expect(plan.kind).toBe(KIND.direct);
    });

    it('does not require real accounts to be in wallet', () => {
        const ADDR_EXTERNAL = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_EXTERNAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [delegateAcc()], '0x0400', [rel], false);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.actOnBehalf.bestProxied!.realAddress).toBe(ADDR_EXTERNAL);
        }
    });

    it('returns delegate_for_reals when delegate has reals even if capability rejects the call', () => {
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Transfer',
            delay: 0,
        });
        const rejectAll = () => false;
        const plan = buildProxySigningPlan(ADDR_DELEGATE, [delegateAcc()], '0x0400', [rel], false, rejectAll);
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.actOnBehalf.proxiedAccounts).toHaveLength(1);
            expect(plan.actOnBehalf.proxiedAccounts[0].canExecute).toBe(false);
        }
    });

    it('regular_proxy_options exposes both route groups when account is both real and delegate', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const relAsDelegate = proxyRel({
            id: 'r_del',
            realAddress: ADDR_PURE,
            delegateAddress: ADDR_REAL,
            proxyType: 'Any',
            delay: 0,
        });
        const relAsReal = proxyRel({
            id: 'r_real',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const plan = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relAsDelegate, relAsReal],
            false,
        );
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(1);
            expect(plan.actOnBehalf.proxiedAccounts).toHaveLength(1);
        }
    });
});

describe('buildProxySigningPlan — proxyCapabilityCheck', () => {
    it('filters out proxy type that fails capability check', () => {
        const relTransfer = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Transfer',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rejectTransfer = (pt: string) => pt !== 'Transfer';
        const plan = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relTransfer],
            false,
            rejectTransfer,
        );
        expect(plan.kind).toBe(KIND.direct);
    });

    it('behaves identically without proxyCapabilityCheck (backward compat)', () => {
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Transfer',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const withCheck = buildProxySigningPlan(ADDR_REAL, [realAcc, delegateAcc()], '0x0400', [rel], false, undefined);
        const withoutCheck = buildProxySigningPlan(ADDR_REAL, [realAcc, delegateAcc()], '0x0400', [rel], false);
        expect(withCheck).toEqual(withoutCheck);
        expect(withCheck.kind).toBe('regular_proxy_options');
    });

    it('returns direct when proxyCapabilityCheck filters out ALL proxies', () => {
        const relTransfer = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Transfer',
            delay: 0,
        });
        const relStaking = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rejectAll = () => false;
        const plan = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relTransfer, relStaking],
            false,
            rejectAll,
        );
        expect(plan.kind).toBe(KIND.direct);
    });

    it('keeps proxy types that pass the check', () => {
        const relAny = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const relTransfer = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Transfer',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const onlyAny = (pt: string) => pt === 'Any';
        const plan = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relAny, relTransfer],
            false,
            onlyAny,
        );
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(2);
            const capable = plan.executeViaDelegate.allDelegates.filter((r) => r.canExecute);
            expect(capable).toHaveLength(1);
            expect(capable[0].relationship.proxyType).toBe('Any');
            const incapable = plan.executeViaDelegate.allDelegates.find((r) => !r.canExecute);
            expect(incapable?.disabledReason).toEqual(PROXY_ELIGIBILITY_ERRORS.incompatibleProxyType('Transfer'));
        }
    });

    it('outputs full delegate arrays with eligibility flags when checker filters some types', () => {
        const relAny = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const relStaking = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const onlyAny = (pt: string) => pt === 'Any';
        const plan = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relAny, relStaking],
            false,
            onlyAny,
        );
        expect(plan.kind).toBe('regular_proxy_options');
        if (plan.kind === 'regular_proxy_options') {
            expect(plan.executeViaDelegate.allDelegates).toHaveLength(2);
            expect(plan.executeViaDelegate.allDelegates.filter((r) => r.canExecute)).toHaveLength(1);
            expect(plan.executeViaDelegate.allDelegates.find((r) => r.canExecute)!.relationship.proxyType).toBe('Any');
            const staking = plan.executeViaDelegate.allDelegates.find((r) => !r.canExecute);
            expect(staking?.relationship.proxyType).toBe('Staking');
            expect(staking?.disabledReason).toEqual(PROXY_ELIGIBILITY_ERRORS.incompatibleProxyType('Staking'));
            expect(plan.executeViaDelegate.bestDelegate!.proxyFor.proxyType).toBe('Any');
        }
    });

    it('filters pure proxy relationships by capability check', () => {
        const relStaking = pureRel({
            id: 'pure1',
            realAddress: ADDR_PURE,
            proxyType: 'Staking',
            delay: 0,
        });
        const rejectStaking = (pt: string) => pt !== 'Staking';
        const plan = buildProxySigningPlan(
            ADDR_PURE,
            [delegateAcc(), makePureAccount()],
            '0x0400',
            [relStaking],
            false,
            rejectStaking,
        );
        expect(plan.kind).toBe('pure_incomplete');
    });

    it('filters SmallTransfer delegate when transfer amount exceeds ParamLessThan limit', () => {
        const filters = [
            {
                proxyType: 'SmallTransfer',
                mode: 'Allow' as const,
                calls: [
                    {
                        palletName: 'balances',
                        callName: 'transferKeepAlive',
                        condition: {
                            kind: PROXY_CONDITION_KIND.paramLessThan,
                            paramName: 'value',
                            limitRao: SMALL_TRANSFER_LIMIT_RAO.toString(),
                        },
                    },
                ],
            },
        ];
        const relSmall = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'SmallTransfer',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const decoded = { palletName: 'balances', callName: 'transferKeepAlive' };
        const checkerBelow = createProxyCapabilityChecker(filters, decoded, { args: { value: '100000000' } });
        const checkerAbove = createProxyCapabilityChecker(filters, decoded, {
            args: { value: String(SMALL_TRANSFER_LIMIT_RAO) },
        });
        const planBelow = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relSmall],
            false,
            checkerBelow,
        );
        const planAbove = buildProxySigningPlan(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            [relSmall],
            false,
            checkerAbove,
        );
        expect(planBelow.kind).toBe('regular_proxy_options');
        expect(planAbove.kind).toBe(KIND.direct);
    });
});

describe('enrichRelationshipsWithEligibility', () => {
    it('returns empty array for empty input', () => {
        expect(enrichRelationshipsWithEligibility([])).toEqual([]);
    });

    it('marks all items capable when capabilityCheck is undefined', () => {
        const rel = proxyRel({ id: 'r1', realAddress: ADDR_REAL, proxyType: 'Transfer', delay: 0 });
        const result = enrichRelationshipsWithEligibility([rel]);
        expect(result).toHaveLength(1);
        expect(result[0].canExecute).toBe(true);
        expect(result[0].disabledReason).toBeUndefined();
    });

    it('marks capable items without disabledReason', () => {
        const rel = proxyRel({ id: 'r1', realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 });
        const result = enrichRelationshipsWithEligibility([rel], (pt) => pt === 'Any');
        expect(result[0].canExecute).toBe(true);
        expect(result[0].disabledReason).toBeUndefined();
    });

    it('marks incapable items with disabledReason containing proxy type', () => {
        const rel = proxyRel({ id: 'r1', realAddress: ADDR_REAL, proxyType: 'Staking', delay: 0 });
        const result = enrichRelationshipsWithEligibility([rel], (pt) => pt === 'Any');
        expect(result[0].canExecute).toBe(false);
        expect(result[0].disabledReason).toEqual(PROXY_ELIGIBILITY_ERRORS.incompatibleProxyType('Staking'));
    });
});

describe('resolveSignPayloadExecution -- regular_proxy_options', () => {
    it('act on behalf when proxyFor realAddress differs from signing address', () => {
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_PURE,
            delegateAddress: ADDR_REAL,
            proxyType: 'Any',
            delay: 0,
        });
        const relAsReal = proxyRel({
            id: 'r2',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const userProxy = { realAddress: ADDR_PURE, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(ADDR_REAL, [realAcc, delegateAcc()], '0x0400', userProxy, [
            rel,
            relAsReal,
        ]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_REAL);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
    });

    it('execute via delegate when proxyFor matches signing address and delegateAddress provided', () => {
        const realAcc: VaultAccountPublicInfo = {
            id: 'real1',
            label: 'Roman',
            address: ADDR_REAL,
            createdAt: CREATED,
            signer: { kind: KIND.software },
        };
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const userProxy = { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(
            ADDR_REAL,
            [realAcc, delegateAcc()],
            '0x0400',
            userProxy,
            [rel],
            undefined,
            ADDR_DELEGATE,
        );
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
    });
});

describe('resolveSignPayloadExecution -- delegate_for_reals', () => {
    it('signs directly when proxyFor is undefined (checkbox off)', () => {
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const exec = resolveSignPayloadExecution(ADDR_DELEGATE, [delegateAcc()], '0x0400', undefined, [rel]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toBeUndefined();
        expect(exec.effectiveMultisigFor).toBeUndefined();
    });

    it('wraps via proxy when proxyFor provided', () => {
        const rel = proxyRel({
            id: 'r1',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
        const userProxy = { realAddress: ADDR_REAL, proxyType: 'Any', delay: 0 };
        const exec = resolveSignPayloadExecution(ADDR_DELEGATE, [delegateAcc()], '0x0400', userProxy, [rel]);
        expect(exec.effectiveSignerAddress).toBe(ADDR_DELEGATE);
        expect(exec.effectiveProxyFor).toEqual(userProxy);
        expect(exec.effectiveMultisigFor).toBeUndefined();
    });
});
