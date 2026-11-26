import { describe, expect, it } from 'vitest';
import { resolveStakingExecutionSelectionError } from '../staking-execution-validation';

const DELEGATE = 'Select a delegate';
const PROXIED = 'Select a proxied account';
const MODEL = 'No supported proxy route found for this staking call.';

describe('resolveStakingExecutionSelectionError', () => {
    it('returns model reason when present', () => {
        expect(
            resolveStakingExecutionSelectionError({
                modelUnavailableReason: MODEL,
                executionKind: 'proxy',
                hasProxyRoute: false,
                hasActOnBehalfRoute: false,
                selectDelegateRequired: DELEGATE,
                selectProxiedAccountRequired: PROXIED,
            }),
        ).toBe(MODEL);
    });

    it('returns delegate required for proxy without route', () => {
        expect(
            resolveStakingExecutionSelectionError({
                modelUnavailableReason: null,
                executionKind: 'proxy',
                hasProxyRoute: false,
                hasActOnBehalfRoute: true,
                selectDelegateRequired: DELEGATE,
                selectProxiedAccountRequired: PROXIED,
            }),
        ).toBe(DELEGATE);
    });

    it('returns delegate required for forced proxy before reducer selection is synchronized', () => {
        expect(
            resolveStakingExecutionSelectionError({
                modelUnavailableReason: null,
                executionKind: 'direct',
                proxyRequired: true,
                hasProxyRoute: false,
                hasActOnBehalfRoute: false,
                selectDelegateRequired: DELEGATE,
                selectProxiedAccountRequired: PROXIED,
            }),
        ).toBe(DELEGATE);
    });

    it('returns proxied account required for act_on_behalf without route', () => {
        expect(
            resolveStakingExecutionSelectionError({
                modelUnavailableReason: null,
                executionKind: 'act_on_behalf',
                hasProxyRoute: true,
                hasActOnBehalfRoute: false,
                selectDelegateRequired: DELEGATE,
                selectProxiedAccountRequired: PROXIED,
            }),
        ).toBe(PROXIED);
    });

    it('returns null for direct execution', () => {
        expect(
            resolveStakingExecutionSelectionError({
                modelUnavailableReason: null,
                executionKind: 'direct',
                hasProxyRoute: false,
                hasActOnBehalfRoute: false,
                selectDelegateRequired: DELEGATE,
                selectProxiedAccountRequired: PROXIED,
            }),
        ).toBeNull();
    });
});
