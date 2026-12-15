import { describe, expect, it, vi } from 'vitest';
import { FEE_RESERVE_FALLBACK_RAO, MIN_RELAY_BALANCE_RAO } from '../../shared/constants';
const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));
import {
    buildStakingFeeLineDescriptors,
    computeFeeReserveAllocation,
    computeUserChargedFeeRao,
    evaluateStakeBuyFunding,
    resolveInnerNetworkFeePayerAddress,
    type StakingFeeContext,
} from '../staking-fee-lines';
import {
    computeRelayBalanceThresholdRao,
    resolveMevWrapperPaymentAddress,
    resolveStakingMevRelayFlags,
    resolveWrapperFeePayerAddress,
} from '../relay-policy';

const ROMAN = '5Roman';
const TESTNET = '5Testnet';
const RELAY = '5Relay';

function baseCtx(overrides: Partial<StakingFeeContext> = {}): StakingFeeContext {
    return {
        operation: 'stake',
        innerFeeRao: '100000',
        wrapperFeeRao: '50000',
        mevShield: false,
        relayEnabled: false,
        relayMode: 'personal',
        compensateRelayFee: false,
        viaProxy: false,
        proxyDelay: 0,
        realPaysFee: false,
        stakingAccountAddress: ROMAN,
        executionSignerAddress: ROMAN,
        personalRelayAddress: null,
        ...overrides,
    };
}

describe('resolveMevWrapperPaymentAddress', () => {
    const EXEC = '5Exec';

    it('uses relay when personal relay is active', () => {
        expect(resolveMevWrapperPaymentAddress(EXEC, true, RELAY)).toBe(RELAY);
    });

    it('uses execution signer when personal relay is inactive', () => {
        expect(resolveMevWrapperPaymentAddress(EXEC, false, RELAY)).toBe(EXEC);
        expect(resolveMevWrapperPaymentAddress(EXEC, true, undefined)).toBe(EXEC);
        expect(resolveMevWrapperPaymentAddress(EXEC, false, undefined)).toBe(EXEC);
    });
});

describe('resolveStakingMevRelayFlags', () => {
    it('matches submit: mev off', () => {
        expect(resolveStakingMevRelayFlags(baseCtx({ mevShield: false }))).toEqual({ useRelay: false });
    });

    it('matches submit: proxy blocks all relay modes', () => {
        expect(
            resolveStakingMevRelayFlags(
                baseCtx({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'external',
                    viaProxy: true,
                }),
            ),
        ).toEqual({ useRelay: false });
    });

    it('matches submit: proxy blocks personal relay', () => {
        expect(
            resolveStakingMevRelayFlags(
                baseCtx({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: RELAY,
                    compensateRelayFee: true,
                    viaProxy: true,
                }),
            ),
        ).toEqual({ useRelay: false });
    });

    it('matches submit: personal relay with compensate when not viaProxy', () => {
        expect(
            resolveStakingMevRelayFlags(
                baseCtx({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: RELAY,
                    compensateRelayFee: true,
                    viaProxy: false,
                }),
            ),
        ).toEqual({
            useRelay: true,
            relayAddress: RELAY,
            compensateRelayFee: true,
        });
    });
});

describe('computeFeeReserveAllocation', () => {
    it('ignores invalid inner fee strings', () => {
        const alloc = computeFeeReserveAllocation(baseCtx({ innerFeeRao: '12.5' }));
        expect(alloc).toEqual({});
    });

    it('allocates inner fee to execution signer on direct path', () => {
        const alloc = computeFeeReserveAllocation(baseCtx({ innerFeeRao: '100000' }));
        expect(alloc[ROMAN]).toBe(100000n);
    });

    it('allocates inner fee to delegate when proxy delegate pays', () => {
        const alloc = computeFeeReserveAllocation(
            baseCtx({
                viaProxy: true,
                executionSignerAddress: TESTNET,
                innerFeeRao: '80000',
            }),
        );
        expect(alloc[TESTNET]).toBe(80000n);
        expect(alloc[ROMAN]).toBeUndefined();
    });

    it('adds external MEV fee to execution signer', () => {
        const alloc = computeFeeReserveAllocation(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'external',
                innerFeeRao: '100000',
            }),
        );
        expect(alloc[ROMAN]).toBe(100000n + BigInt(TEST_RELAY.feeRao));
    });

    it('adds compensation wrapper fee to execution signer', () => {
        const alloc = computeFeeReserveAllocation(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                wrapperFeeRao: '50000',
                innerFeeRao: '100000',
            }),
        );
        expect(alloc[ROMAN]).toBe(150000n);
    });

    it('adds wrapper to execution signer on path 2 (mev no relay)', () => {
        const alloc = computeFeeReserveAllocation(
            baseCtx({
                mevShield: true,
                relayEnabled: false,
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
        );
        expect(alloc[ROMAN]).toBe(150000n);
    });

    it('does not allocate wrapper when personal relay pays without compensate', () => {
        const alloc = computeFeeReserveAllocation(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: false,
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
        );
        expect(alloc[ROMAN]).toBe(100000n);
        expect(alloc[RELAY]).toBeUndefined();
    });

    it('allocates wrapper to execution signer when relay is blocked by proxy', () => {
        const alloc = computeFeeReserveAllocation(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                viaProxy: true,
                executionSignerAddress: TESTNET,
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
        );
        expect(alloc[TESTNET]).toBe(150000n);
        expect(alloc[RELAY]).toBeUndefined();
    });
});

describe('computeUserChargedFeeRao', () => {
    it('sums allocation values', () => {
        expect(
            computeUserChargedFeeRao(
                baseCtx({ mevShield: true, relayEnabled: false, innerFeeRao: '100000', wrapperFeeRao: '50000' }),
            ),
        ).toBe(150000n);
    });
});

describe('computeRelayBalanceThresholdRao', () => {
    it('returns 0 when personal relay inactive', () => {
        expect(computeRelayBalanceThresholdRao(baseCtx())).toBe(0n);
    });

    it('returns MIN_RELAY when compensate enabled', () => {
        expect(
            computeRelayBalanceThresholdRao(
                baseCtx({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: RELAY,
                    compensateRelayFee: true,
                }),
            ),
        ).toBe(BigInt(MIN_RELAY_BALANCE_RAO));
    });

    it('returns max(wrapper, MIN_RELAY) when relay pays wrapper without compensate', () => {
        expect(
            computeRelayBalanceThresholdRao(
                baseCtx({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: RELAY,
                    wrapperFeeRao: '200000',
                }),
            ),
        ).toBe(200000n);
    });
});

describe('buildStakingFeeLineDescriptors', () => {
    it('direct mev off: network fee only', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({ operation: 'stake', confirmAmountRao: '1000000000', innerFeeRao: '100000' }),
        );
        expect(lines.map((l) => l.kind)).toEqual(['amount', 'network_fee']);
        expect(lines[1].paidByAddress).toBe(ROMAN);
    });

    it('Roman case: proxy realPaysFee, personal relay no compensate', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                operation: 'stake',
                confirmAmountRao: '1000000000',
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                viaProxy: true,
                realPaysFee: true,
                executionSignerAddress: TESTNET,
            }),
        );
        const network = lines.find((l) => l.kind === 'network_fee');
        const shield = lines.find((l) => l.kind === 'mev_shield');
        expect(network?.paidByAddress).toBe(ROMAN);
        expect(shield?.paidByAddress).toBe(TESTNET);
        expect(shield?.excludeFromTotal).toBeFalsy();
        expect(lines.some((l) => l.kind === 'relay_compensation')).toBe(false);
    });

    it('personal compensate: compensation line replaces shield line', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                wrapperFeeRao: '50000',
                innerFeeRao: '100000',
            }),
        );
        expect(lines.some((l) => l.kind === 'mev_shield')).toBe(false);
        expect(lines.some((l) => l.kind === 'relay_compensation')).toBe(true);
    });

    it('external relay: external fee line, no mev shield wrapper', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'external',
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
        );
        expect(lines.map((l) => l.kind)).toContain('external_relay');
        expect(lines.some((l) => l.kind === 'mev_shield')).toBe(false);
    });

    it('path 2: mev no relay shows network and shield fees', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                mevShield: true,
                relayEnabled: false,
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
        );
        expect(lines.filter((l) => l.kind === 'network_fee' || l.kind === 'mev_shield')).toHaveLength(2);
        expect(lines.find((l) => l.kind === 'mev_shield')?.paidByAddress).toBe(ROMAN);
    });

    it('delay+realPaysFee: inner payer is delegate', () => {
        expect(
            resolveInnerNetworkFeePayerAddress(
                baseCtx({
                    viaProxy: true,
                    proxyDelay: 5,
                    realPaysFee: true,
                    executionSignerAddress: TESTNET,
                }),
            ),
        ).toBe(TESTNET);
    });

    it('includes price impact info lines', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                operation: 'swap',
                innerFeeRao: null,
                priceImpact: '-1.2%',
                destPriceImpact: '+0.5%',
                alphaFeeAvailable: true,
            }),
        );
        expect(lines.map((l) => l.kind)).toEqual(['price_impact', 'dest_price_impact', 'alpha_fee_note']);
    });

    it('unstake confirm no amount: network fee only', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({ operation: 'unstake', confirmAmountRao: '1', innerFeeRao: '100000' }),
        );
        expect(lines.map((l) => l.kind)).toEqual(['network_fee']);
    });

    it('stake no confirmAmountRao: no amount line', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({ operation: 'stake', confirmAmountRao: undefined, innerFeeRao: '100000' }),
        );
        expect(lines.some((l) => l.kind === 'amount')).toBe(false);
    });

    it('empty innerFeeRao: no network fee line', () => {
        const lines = buildStakingFeeLineDescriptors(baseCtx({ innerFeeRao: '' }));
        expect(lines.some((l) => l.kind === 'network_fee')).toBe(false);
    });

    it('compensate blocked viaProxy: no relay compensation line', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                viaProxy: true,
                wrapperFeeRao: '50000',
                innerFeeRao: '100000',
            }),
        );
        expect(lines.some((l) => l.kind === 'relay_compensation')).toBe(false);
    });

    it('shows wrapper fee line when relay is blocked by proxy', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                viaProxy: true,
                operation: 'stake',
                confirmAmountRao: '1000000000',
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
        );
        expect(lines.some((l) => l.kind === 'mev_shield')).toBe(true);
        const mevLine = lines.find((l) => l.kind === 'mev_shield')!;
        expect(mevLine.excludeFromTotal).toBeFalsy();
    });

    it('delay inner payer delegate: network fee paidByAddress is execution signer', () => {
        const lines = buildStakingFeeLineDescriptors(
            baseCtx({
                viaProxy: true,
                proxyDelay: 5,
                realPaysFee: true,
                executionSignerAddress: TESTNET,
                innerFeeRao: '100000',
            }),
        );
        const network = lines.find((l) => l.kind === 'network_fee');
        expect(network?.paidByAddress).toBe(TESTNET);
    });

    it('wrapper payer null for external HTTP path', () => {
        expect(
            resolveWrapperFeePayerAddress(baseCtx({ mevShield: true, relayEnabled: true, relayMode: 'external' })),
        ).toBeNull();
    });
});

describe('evaluateStakeBuyFunding', () => {
    it('returns fundingOk when amount is zero', () => {
        const result = evaluateStakeBuyFunding({
            ctx: baseCtx({ innerFeeRao: '100000' }),
            stakeAmountRao: 0n,
            balances: { [ROMAN]: 1000000n },
        });
        expect(result.fundingOk).toBe(true);
        expect(result.feePayerInsufficient).toBe(false);
    });

    it('uses fallback reserve when inner estimate missing', () => {
        const underfunded = evaluateStakeBuyFunding({
            ctx: baseCtx({ innerFeeRao: null }),
            stakeAmountRao: 1000000n,
            balances: { [ROMAN]: 1n },
        });
        expect(underfunded.fundingOk).toBe(false);
        expect(underfunded.stakingAccountUnderfunded).toBe(true);
        expect(underfunded.feePayerInsufficient).toBe(false);

        const ok = evaluateStakeBuyFunding({
            ctx: baseCtx({ innerFeeRao: null }),
            stakeAmountRao: 1000000n,
            balances: { [ROMAN]: 1000000n + BigInt(FEE_RESERVE_FALLBACK_RAO) },
        });
        expect(ok.fundingOk).toBe(true);
        expect(ok.stakingAccountUnderfunded).toBe(false);
    });

    it('missing inner fee: delegate payer needs fallback reserve when proxy delegate pays', () => {
        const result = evaluateStakeBuyFunding({
            ctx: baseCtx({
                innerFeeRao: null,
                viaProxy: true,
                executionSignerAddress: TESTNET,
            }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 10_000_000n, [TESTNET]: 1n },
        });
        expect(result.fundingOk).toBe(false);
        expect(result.stakingAccountUnderfunded).toBe(false);
        expect(result.feePayerInsufficient).toBe(true);
    });

    it('direct: amount+inner fee on same account covers / not covers', () => {
        const ok = evaluateStakeBuyFunding({
            ctx: baseCtx({ innerFeeRao: '100000' }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 600000n },
        });
        expect(ok.fundingOk).toBe(true);

        const fail = evaluateStakeBuyFunding({
            ctx: baseCtx({ innerFeeRao: '100000' }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 500000n },
        });
        expect(fail.stakingAccountUnderfunded).toBe(true);
        expect(fail.feePayerInsufficient).toBe(false);
    });

    it('delegate pays inner: amount on real OK, delegate fee fails → feePayer path', () => {
        const result = evaluateStakeBuyFunding({
            ctx: baseCtx({
                viaProxy: true,
                executionSignerAddress: TESTNET,
                innerFeeRao: '100000',
            }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 1000000n, [TESTNET]: 50000n },
        });
        expect(result.fundingOk).toBe(false);
        expect(result.stakingAccountUnderfunded).toBe(false);
        expect(result.feePayerInsufficient).toBe(true);
    });

    it('realPaysFee+viaProxy: staking account covers amount and inner fee', () => {
        const result = evaluateStakeBuyFunding({
            ctx: baseCtx({
                viaProxy: true,
                realPaysFee: true,
                executionSignerAddress: TESTNET,
                innerFeeRao: '100000',
            }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 600000n, [TESTNET]: 1000000n },
        });
        expect(result.fundingOk).toBe(true);
    });

    it('compensation on executionSigner + amount on same account', () => {
        const ok = evaluateStakeBuyFunding({
            ctx: baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 700000n },
        });
        expect(ok.fundingOk).toBe(true);

        const fail = evaluateStakeBuyFunding({
            ctx: baseCtx({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: RELAY,
                compensateRelayFee: true,
                innerFeeRao: '100000',
                wrapperFeeRao: '50000',
            }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 649999n },
        });
        expect(fail.stakingAccountUnderfunded).toBe(true);
    });

    it('both underfunded staking wins: stakingAccountUnderfunded true, feePayerInsufficient false', () => {
        const result = evaluateStakeBuyFunding({
            ctx: baseCtx({
                viaProxy: true,
                executionSignerAddress: TESTNET,
                innerFeeRao: '100000',
            }),
            stakeAmountRao: 500000n,
            balances: { [ROMAN]: 400000n, [TESTNET]: 50000n },
        });
        expect(result.stakingAccountUnderfunded).toBe(true);
        expect(result.feePayerInsufficient).toBe(false);
    });
});

describe('Transfer Stake proxy personal relay fees', () => {
    it.each([false, true])('keeps relay separate from inner fee payer with realPaysFee=%s', (realPaysFee) => {
        const ctx = baseCtx({
            operation: 'transfer',
            mevShield: true,
            relayEnabled: true,
            viaProxy: true,
            proxyDelay: 0,
            realPaysFee,
            executionSignerAddress: TESTNET,
            personalRelayAddress: ROMAN,
            compensateRelayFee: true,
            wrapperFeeRao: '200000',
        });
        expect(resolveStakingMevRelayFlags(ctx)).toEqual({
            useRelay: true,
            relayAddress: ROMAN,
            compensateRelayFee: false,
        });
        expect(resolveWrapperFeePayerAddress(ctx)).toBe(ROMAN);
        expect(resolveInnerNetworkFeePayerAddress(ctx)).toBe(realPaysFee ? ROMAN : TESTNET);
        expect(computeFeeReserveAllocation(ctx)).toEqual({ [realPaysFee ? ROMAN : TESTNET]: 100000n });
        expect(computeRelayBalanceThresholdRao(ctx)).toBe(200000n);
        const lines = buildStakingFeeLineDescriptors(ctx);
        expect(lines).toContainEqual(
            expect.objectContaining({ kind: 'mev_shield', paidByAddress: ROMAN, excludeFromTotal: true }),
        );
        expect(lines.some((line) => line.kind === 'relay_compensation' || line.kind === 'external_relay')).toBe(false);
        expect(ctx.compensateRelayFee).toBe(true);
        expect(computeRelayBalanceThresholdRao({ ...ctx, wrapperFeeRao: null })).toBe(BigInt(MIN_RELAY_BALANCE_RAO));
    });
});
