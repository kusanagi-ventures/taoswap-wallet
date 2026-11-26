/**
 * Unit tests for the nested `do_proxy` filter rules.
 *
 * The runtime proxy-filter API only describes which calls a proxy type may dispatch.
 * `Pallet::do_proxy` adds two rules on top that the API never exposes
 * (`pallets/proxy/src/lib.rs`, the `origin.add_filter` closure):
 *   - `add_proxy` / `remove_proxy` need `def.proxy_type.is_superset(arg_proxy_type)`;
 *   - `remove_proxies` / `kill_pure` need `def.proxy_type == ProxyType::default()`, and
 *     `ProxyType::default()` is `Any` (`common/src/proxy.rs`).
 * Offering a route the chain will reject makes the user pay a fee for a failed dispatch.
 */
import { describe, expect, it } from 'vitest';
import {
    ANY_PROXY_TYPE,
    PROXY_CALL_CAPABILITY,
    createProxyCapabilityChecker,
    evaluateProxyCallCapability,
    isProxyTypeSuperset,
    type ProxyFilterCallContext,
    type ProxyFilterInfo,
} from '../proxy-filter';
import {
    NON_TRANSFER_PROXY_CALLS,
    NON_TRANSFER_PROXY_CALLS_RUNTIME_JSON,
} from './fixtures/proxy-filters-449-nontransfer';

/** The 18 ProxyType variants, in runtime index order (`common/src/proxy.rs`). */
const PROXY_TYPES = [
    'Any',
    'Owner',
    'NonCritical',
    'NonTransfer',
    'Senate',
    'NonFungible',
    'Triumvirate',
    'Governance',
    'Staking',
    'Registration',
    'Transfer',
    'SmallTransfer',
    'RootWeights',
    'ChildKeys',
    'SudoUncheckedSetCode',
    'SwapHotkey',
    'SubnetLeaseBeneficiary',
    'RootClaim',
] as const;

/** Exactly the arms of the runtime `is_superset` match, minus the `x == y` arm. */
const NON_TRANSFER_SUBSET = [
    'Owner',
    'Senate',
    'NonFungible',
    'Triumvirate',
    'Governance',
    'Staking',
    'Registration',
    'RootWeights',
    'ChildKeys',
    'SudoUncheckedSetCode',
    'SwapHotkey',
    'SubnetLeaseBeneficiary',
    'RootClaim',
];

/** Mirrors the runtime match arms independently of the implementation under test. */
function expectedSuperset(left: string, right: string): boolean {
    if (left === right) return true;
    if (left === 'Any') return true;
    if (right === 'Any') return false;
    if (left === 'NonTransfer') return NON_TRANSFER_SUBSET.includes(right);
    return left === 'Transfer' && right === 'SmallTransfer';
}

const PROXY_PALLET = 'proxy';

/** Filter data that allows the whole proxy pallet, so only the nested rules can deny. */
function allowAllProxyCalls(proxyType: string): ProxyFilterInfo[] {
    return [{ proxyType, mode: 'Allow', calls: [{ palletName: PROXY_PALLET, callName: '*' }] }];
}

function argContext(args: Record<string, string>): ProxyFilterCallContext {
    return { args };
}

describe('isProxyTypeSuperset mirrors the runtime is_superset', () => {
    it.each(PROXY_TYPES)('matches the runtime table for every right-hand type against %s', (left) => {
        for (const right of PROXY_TYPES) {
            expect([left, right, isProxyTypeSuperset(left, right, 'legacy')]).toEqual([
                left,
                right,
                expectedSuperset(left, right),
            ]);
        }
    });

    it('treats an unknown type name as no superset in either direction', () => {
        expect(isProxyTypeSuperset('Bogus', 'Staking')).toBe(false);
        expect(isProxyTypeSuperset('Staking', 'Bogus')).toBe(false);
    });

    it('resolves a proxy type from a newer runtime the way the chain does', () => {
        // A name the subset table predates can only come from a runtime upgrade, so it names a
        // real variant. `(x, y) if x == y => true` and `(ProxyType::Any, _) => true` are decided
        // without inspecting it; every later arm names both sides, so it stays denied there.
        expect(isProxyTypeSuperset(ANY_PROXY_TYPE, 'ProxyTypeFromANewerRuntime')).toBe(true);
        expect(isProxyTypeSuperset('ProxyTypeFromANewerRuntime', 'ProxyTypeFromANewerRuntime')).toBe(true);
        expect(isProxyTypeSuperset('ProxyTypeFromANewerRuntime', ANY_PROXY_TYPE)).toBe(false);
        expect(isProxyTypeSuperset('NonTransfer', 'ProxyTypeFromANewerRuntime')).toBe(false);
        expect(isProxyTypeSuperset('Transfer', 'ProxyTypeFromANewerRuntime')).toBe(false);
    });
});

describe('nested add_proxy / remove_proxy rule', () => {
    it('fails closed when the argument type is missing', () => {
        const check = createProxyCapabilityChecker(
            allowAllProxyCalls('NonTransfer'),
            { palletName: PROXY_PALLET, callName: 'addProxy' },
            argContext({ delegate: '5Delegate', delay: '0' }),
        );

        expect(check('NonTransfer')).toBe(false);
    });

    it('fails closed when there is no condition context at all', () => {
        const check = createProxyCapabilityChecker(allowAllProxyCalls('NonTransfer'), {
            palletName: PROXY_PALLET,
            callName: 'addProxy',
        });

        expect(check('NonTransfer')).toBe(false);
    });

    it('fails closed when the argument type is not a known proxy type', () => {
        const check = createProxyCapabilityChecker(
            allowAllProxyCalls('NonTransfer'),
            { palletName: PROXY_PALLET, callName: 'addProxy' },
            argContext({ proxyType: 'Bogus' }),
        );

        expect(check('NonTransfer')).toBe(false);
    });
});

describe('nested rules are evaluated before the unverified fail-open branch', () => {
    it('denies removeProxies under NonTransfer even with no filter data', () => {
        expect(
            evaluateProxyCallCapability([], 'NonTransfer', { palletName: PROXY_PALLET, callName: 'removeProxies' }),
        ).toBe(PROXY_CALL_CAPABILITY.denied);
    });

    it('denies addProxy of a wider type under NonTransfer even with no filter data', () => {
        expect(
            evaluateProxyCallCapability(
                [],
                'NonTransfer',
                { palletName: PROXY_PALLET, callName: 'addProxy' },
                argContext({ proxyType: ANY_PROXY_TYPE }),
            ),
        ).toBe(PROXY_CALL_CAPABILITY.denied);
    });

    it('keeps a non-proxy call unverified with no filter data', () => {
        expect(
            evaluateProxyCallCapability([], 'NonTransfer', { palletName: 'balances', callName: 'transferAll' }),
        ).toBe(PROXY_CALL_CAPABILITY.unverified);
    });
});

describe('Any delegate keeps every proxy pallet call', () => {
    const ALL_PROXY_CALLS = [
        'proxy',
        'addProxy',
        'removeProxy',
        'removeProxies',
        'createPure',
        'killPure',
        'announce',
        'removeAnnouncement',
        'rejectAnnouncement',
        'proxyAnnounced',
        'pokeDeposit',
        'setRealPaysFee',
    ];

    it.each(ALL_PROXY_CALLS)('allows proxy.%s', (callName) => {
        const check = createProxyCapabilityChecker(
            allowAllProxyCalls(ANY_PROXY_TYPE),
            { palletName: PROXY_PALLET, callName },
            argContext({ proxyType: ANY_PROXY_TYPE }),
        );

        expect(check(ANY_PROXY_TYPE)).toBe(true);
    });
});

describe('against the live runtime API response for NonTransfer', () => {
    // Not a restatement of the runtime: this is what a node actually answered when asked
    // "what may NonTransfer dispatch". Every proxy-pallet call is listed with no constraint,
    // so the allow-list alone would offer routes the chain rejects.
    const liveFilters: ProxyFilterInfo[] = [
        { proxyType: 'NonTransfer', nestedProxyRules: 'legacy', mode: 'Allow', calls: [...NON_TRANSFER_PROXY_CALLS] },
    ];

    it('lists every gated call as permitted, with no constraint to express the nested rules', () => {
        const listed = NON_TRANSFER_PROXY_CALLS.map((call) => call.callName);
        expect(listed).toEqual(expect.arrayContaining(['addProxy', 'removeProxy', 'removeProxies', 'killPure']));
        // The premise of this whole block: the allow-list cannot be doing the gating, because the
        // runtime API has no constraint that could express the nested rules.
        expect(NON_TRANSFER_PROXY_CALLS_RUNTIME_JSON.map((entry) => entry.constraint)).toEqual(
            NON_TRANSFER_PROXY_CALLS_RUNTIME_JSON.map(() => null),
        );
    });

    it.each(['removeProxies', 'killPure'])('denies %s that the allow-list permits', (callName) => {
        expect(evaluateProxyCallCapability(liveFilters, 'NonTransfer', { palletName: PROXY_PALLET, callName })).toBe(
            PROXY_CALL_CAPABILITY.denied,
        );
    });

    it.each(['addProxy', 'removeProxy'])('denies %s of a wider type that the allow-list permits', (callName) => {
        expect(
            evaluateProxyCallCapability(
                liveFilters,
                'NonTransfer',
                { palletName: PROXY_PALLET, callName },
                argContext({ delegate: '5Delegate', proxyType: ANY_PROXY_TYPE, delay: '0' }),
            ),
        ).toBe(PROXY_CALL_CAPABILITY.denied);
    });

    it.each(['addProxy', 'removeProxy'])('keeps %s of a narrower type, which the chain accepts', (callName) => {
        expect(
            evaluateProxyCallCapability(
                liveFilters,
                'NonTransfer',
                { palletName: PROXY_PALLET, callName },
                argContext({ delegate: '5Delegate', proxyType: 'Staking', delay: '0' }),
            ),
        ).toBe(PROXY_CALL_CAPABILITY.allowed);
    });

    it('leaves the ungated proxy-pallet calls permitted', () => {
        for (const callName of ['proxy', 'announce', 'createPure', 'proxyAnnounced', 'setRealPaysFee']) {
            expect(
                evaluateProxyCallCapability(liveFilters, 'NonTransfer', { palletName: PROXY_PALLET, callName }),
            ).toBe(PROXY_CALL_CAPABILITY.allowed);
        }
    });
});

describe('release487 nested proxy restrictions', () => {
    const current = (proxyType: string): ProxyFilterInfo[] => [
        { ...allowAllProxyCalls(proxyType)[0], nestedProxyRules: 'release487' } as ProxyFilterInfo,
    ];
    it.each(['SudoUncheckedSetCode', 'SubnetLeaseBeneficiary'])(
        'denies NonTransfer granting %s in release487',
        (child) => {
            expect(
                createProxyCapabilityChecker(
                    current('NonTransfer'),
                    { palletName: 'proxy', callName: 'addProxy' },
                    argContext({ proxyType: child }),
                )('NonTransfer'),
            ).toBe(false);
        },
    );
    it.each([
        ['NonTransfer', 'Validate'],
        ['NonTransfer', 'Weights'],
        ['NonTransfer', 'Lock'],
        ['Staking', 'RootClaim'],
        ['Validate', 'Weights'],
    ])('allows release487 %s granting %s', (parent, child) => {
        expect(
            createProxyCapabilityChecker(
                current(parent),
                { palletName: 'proxy', callName: 'addProxy' },
                argContext({ proxyType: child }),
            )(parent),
        ).toBe(true);
    });
    it.each(['NonTransfer', 'Staking', 'Validate'])(
        'denies restricted nested announce for %s without filter data',
        (parent) => {
            expect(evaluateProxyCallCapability([], parent, { palletName: 'proxy', callName: 'announce' })).toBe(
                PROXY_CALL_CAPABILITY.denied,
            );
        },
    );
    it('preserves explicitly identified legacy announce behavior', () => {
        const filters = [{ ...allowAllProxyCalls('NonTransfer')[0], nestedProxyRules: 'legacy' } as ProxyFilterInfo];
        expect(evaluateProxyCallCapability(filters, 'NonTransfer', { palletName: 'proxy', callName: 'announce' })).toBe(
            PROXY_CALL_CAPABILITY.allowed,
        );
    });
});
