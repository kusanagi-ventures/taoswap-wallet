/**
 * Unit tests for shared/proxy-filter.ts (capability gates and condition evaluation).
 */
import { describe, expect, it } from 'vitest';
import {
    ANY_PROXY_TYPE,
    PROXY_CALL_CAPABILITY,
    PROXY_CONDITION_KIND,
    PROXY_CONDITION_RUNTIME_KEY,
    canProxyPerform,
    createProxyCapabilityChecker,
    evaluateProxyCallCapability,
    evaluateProxyCondition,
    assertApprovalProxyForAllowed,
    proxyCallContext,
    type ProxyFilterCallContext,
    type ProxyFilterInfo,
} from '../proxy-filter';
import { SUBTENSOR_MODULE_PALLET } from '../constants';
import type { DecodedCallInfo } from '../messages';
import { SMALL_TRANSFER_LIMIT_RAO } from './fixtures/proxy-filter-conditions';

describe('ProxyFilterCondition model', () => {
    it('exports runtime key constants matching chain JSON', () => {
        expect(PROXY_CONDITION_RUNTIME_KEY.paramLessThan).toBe('paramLessThan');
        expect(PROXY_CONDITION_RUNTIME_KEY.nestedCallMustBe).toBe('nestedCallMustBe');
    });

    it('uses discriminated kind literals', () => {
        expect(PROXY_CONDITION_KIND.paramLessThan).toBe('paramLessThan');
        expect(PROXY_CONDITION_KIND.nestedCallMustBe).toBe('nestedCallMustBe');
        expect(PROXY_CONDITION_KIND.unsupported).toBe('unsupported');
    });
});

describe('evaluateProxyCallCapability', () => {
    const stakingFilter: ProxyFilterInfo[] = [
        {
            proxyType: 'Staking',
            mode: 'Allow',
            calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStake' }],
        },
    ];
    const stakingCall = { palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStake' };

    it('allows Any regardless of filter data', () => {
        expect(
            evaluateProxyCallCapability([], ANY_PROXY_TYPE, { palletName: 'balances', callName: 'transferKeepAlive' }),
        ).toBe(PROXY_CALL_CAPABILITY.allowed);
    });

    it('reports unverified for a non-Any type with no filter data', () => {
        expect(evaluateProxyCallCapability([], 'Staking', stakingCall)).toBe(PROXY_CALL_CAPABILITY.unverified);
    });

    it('reports unverified when the proxy type is absent from populated filters', () => {
        expect(evaluateProxyCallCapability(stakingFilter, 'Transfer', stakingCall)).toBe(
            PROXY_CALL_CAPABILITY.unverified,
        );
    });

    it('reports unverified when the call cannot be resolved', () => {
        expect(evaluateProxyCallCapability(stakingFilter, 'Staking', null)).toBe(PROXY_CALL_CAPABILITY.unverified);
    });

    it('allows a permitted call and denies a call outside the allow list', () => {
        expect(evaluateProxyCallCapability(stakingFilter, 'Staking', stakingCall)).toBe(PROXY_CALL_CAPABILITY.allowed);
        expect(
            evaluateProxyCallCapability(stakingFilter, 'Staking', {
                palletName: 'balances',
                callName: 'transferKeepAlive',
            }),
        ).toBe(PROXY_CALL_CAPABILITY.denied);
    });
});

describe('the calls a batch carries', () => {
    const filters: ProxyFilterInfo[] = [
        {
            proxyType: 'NonTransfer',
            mode: 'Allow',
            calls: ['utility', SUBTENSOR_MODULE_PALLET].map((palletName) => ({ palletName, callName: '*' })),
        },
    ];
    const batch = (...innerCalls: DecodedCallInfo[]): DecodedCallInfo => ({
        section: 'utility',
        method: 'batchAll',
        args: [],
        innerCalls,
    });
    const stake = { section: SUBTENSOR_MODULE_PALLET, method: 'addStake', args: [] };
    const transfer = { section: 'balances', method: 'transferKeepAlive', args: [] };
    const allows = (call: DecodedCallInfo, proxyType = 'NonTransfer') =>
        createProxyCapabilityChecker(
            filters,
            { palletName: call.section, callName: call.method },
            proxyCallContext(call),
        )(proxyType);

    it('are filtered with it, at every depth', () => {
        expect(allows(batch(stake, batch(stake)))).toBe(true);
        expect(allows(batch(stake, transfer))).toBe(false);
        expect(allows(batch(stake, batch(stake, transfer)))).toBe(false);
        expect(allows(batch(transfer), ANY_PROXY_TYPE)).toBe(true);
    });

    it('take the nested rules of the proxy pallet too', () => {
        const drop = { section: 'proxy', method: 'removeProxies', args: [] };
        const open: ProxyFilterInfo[] = [{ proxyType: 'NonTransfer', mode: 'AllowAll', calls: [] }];
        const call = batch(drop);
        const context = proxyCallContext(call);
        expect(
            evaluateProxyCallCapability(open, 'NonTransfer', { palletName: 'utility', callName: 'batchAll' }, context),
        ).toBe(PROXY_CALL_CAPABILITY.denied);
    });
});

describe('createProxyCapabilityChecker (fail-open)', () => {
    const stakingFilter: ProxyFilterInfo[] = [
        {
            proxyType: 'Staking',
            mode: 'Allow',
            calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStake' }],
        },
    ];

    it('allows any type when callName is missing (unverified is fail-open)', () => {
        const checker = createProxyCapabilityChecker([], { palletName: 'balances', callName: null });
        expect(checker(ANY_PROXY_TYPE)).toBe(true);
        expect(checker('Staking')).toBe(true);
    });

    it('allows any type when decodedCall is null (unverified is fail-open)', () => {
        const checker = createProxyCapabilityChecker([], null);
        expect(checker(ANY_PROXY_TYPE)).toBe(true);
        expect(checker('Transfer')).toBe(true);
    });

    it('blocks only when the call is explicitly denied', () => {
        const checker = createProxyCapabilityChecker(stakingFilter, {
            palletName: 'balances',
            callName: 'transferKeepAlive',
        });
        expect(checker('Staking')).toBe(false);
        expect(checker(ANY_PROXY_TYPE)).toBe(true);
        expect(checker('Transfer')).toBe(true);
    });
});

describe('assertApprovalProxyForAllowed', () => {
    it('throws when proxyFor type fails checker', () => {
        const checker = () => false;
        expect(() => assertApprovalProxyForAllowed(checker, { proxyType: 'SmallTransfer' })).toThrow(
            'Proxy type "SmallTransfer" is not allowed for this call.',
        );
    });

    it('no-ops when proxyFor is undefined', () => {
        expect(() => assertApprovalProxyForAllowed(() => false, undefined)).not.toThrow();
    });
});

describe('evaluateProxyCondition', () => {
    const paramCondition = {
        kind: PROXY_CONDITION_KIND.paramLessThan,
        paramName: 'value',
        limitRao: SMALL_TRANSFER_LIMIT_RAO.toString(),
    } as const;

    const nestedCondition = {
        kind: PROXY_CONDITION_KIND.nestedCallMustBe,
        palletName: 'system',
        callName: 'setCode',
    } as const;

    it('ParamLessThan passes when amount is below limit', () => {
        const ctx: ProxyFilterCallContext = { args: { value: '100000000' } };
        expect(evaluateProxyCondition(paramCondition, ctx)).toBe(true);
    });

    it('ParamLessThan fails when amount is at or above limit', () => {
        const ctx: ProxyFilterCallContext = { args: { value: String(SMALL_TRANSFER_LIMIT_RAO) } };
        expect(evaluateProxyCondition(paramCondition, ctx)).toBe(false);
    });

    it('ParamLessThan fails without call context', () => {
        expect(evaluateProxyCondition(paramCondition, undefined)).toBe(false);
    });

    it('NestedCallMustBe matches nested call section/method', () => {
        const ctx: ProxyFilterCallContext = {
            args: {},
            nestedCall: { palletName: 'system', callName: 'setCode' },
        };
        expect(evaluateProxyCondition(nestedCondition, ctx)).toBe(true);
    });

    it('NestedCallMustBe fails on mismatch', () => {
        const ctx: ProxyFilterCallContext = {
            args: {},
            nestedCall: { palletName: 'system', callName: 'remark' },
        };
        expect(evaluateProxyCondition(nestedCondition, ctx)).toBe(false);
    });

    it('Unsupported always denies', () => {
        expect(evaluateProxyCondition({ kind: PROXY_CONDITION_KIND.unsupported, raw: {} }, { args: {} })).toBe(false);
    });
});

describe('canProxyPerform with callContext', () => {
    const smallTransferFilter: ProxyFilterInfo[] = [
        {
            proxyType: 'SmallTransfer',
            mode: 'Allow',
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

    it('preserves contract: unknown proxy type with no filter entry returns true', () => {
        expect(canProxyPerform([], 'UnknownType', 'balances', 'transferKeepAlive')).toBe(true);
    });

    it('allows conditioned call when context satisfies ParamLessThan', () => {
        const ctx: ProxyFilterCallContext = { args: { value: '100000000' } };
        expect(canProxyPerform(smallTransferFilter, 'SmallTransfer', 'balances', 'transferKeepAlive', ctx)).toBe(true);
    });

    it('denies conditioned call when amount exceeds limit', () => {
        const ctx: ProxyFilterCallContext = { args: { value: String(SMALL_TRANSFER_LIMIT_RAO) } };
        expect(canProxyPerform(smallTransferFilter, 'SmallTransfer', 'balances', 'transferKeepAlive', ctx)).toBe(false);
    });

    it('denies conditioned call when context is missing (conservative)', () => {
        expect(canProxyPerform(smallTransferFilter, 'SmallTransfer', 'balances', 'transferKeepAlive')).toBe(false);
    });

    it('allows unconditioned calls without context as before', () => {
        const filters: ProxyFilterInfo[] = [
            {
                proxyType: 'Staking',
                mode: 'Allow',
                calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'addStake' }],
            },
        ];
        expect(canProxyPerform(filters, 'Staking', SUBTENSOR_MODULE_PALLET, 'addStake')).toBe(true);
    });
});
