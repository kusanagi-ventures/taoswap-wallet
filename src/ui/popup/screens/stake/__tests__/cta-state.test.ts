// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../../../../i18n';
import { safeTaoStringToRao } from '../../../../lib/input-filters';
import { getCtaState, CTA_COPY } from '../getCtaState';

const BASE = {
    operation: 'stake' as const,
    loading: false,
    senderAccount: { address: '5xxx' },
    selectedNetuid: 1,
    hotkey: '5HotKey',
    destNetuid: null,
    unstakeAll: false,
    relayReady: true,
    hotkeyInvalid: false,
    insufficientBalance: false,
    effectiveAmountRao: safeTaoStringToRao('1'),
};

beforeAll(async () => {
    await initLanguage();
});

describe('getCtaState', () => {
    it('disables with select-account CTA when no sender', () => {
        const result = getCtaState({ ...BASE, senderAccount: null });
        expect(result).toEqual({ label: 'Select account', disabled: true });
        expect(result.label).toBe(CTA_COPY.selectAccount);
    });

    it('blocks a populated form while the current execution model is loading', () => {
        expect(getCtaState({ ...BASE, executionModelStatus: 'loading' })).toEqual({
            label: 'Estimating…',
            disabled: true,
        });
    });

    it('fails closed when the current execution model cannot be loaded', () => {
        expect(getCtaState({ ...BASE, executionModelStatus: 'error' })).toEqual({
            label: 'Failed to load execution options.',
            disabled: true,
            danger: true,
        });
    });

    it('reports the execution-model failure before asking for an account', () => {
        expect(getCtaState({ ...BASE, senderAccount: null, executionModelStatus: 'error' })).toEqual({
            label: 'Failed to load execution options.',
            disabled: true,
            danger: true,
        });
    });

    it('disables with enter-amount CTA when buy amount empty', () => {
        expect(getCtaState({ ...BASE, effectiveAmountRao: 0n })).toEqual({
            label: 'Enter amount',
            disabled: true,
        });
    });

    it.each(['0', '0.0', '000.000'])('disables when the input amount is zero (%s)', (amountStr) => {
        expect(
            getCtaState({
                ...BASE,
                effectiveAmountRao: safeTaoStringToRao(amountStr),
            }),
        ).toEqual({ label: 'Enter amount', disabled: true });
    });

    it('enables for the smallest positive TAO amount', () => {
        const amountStr = '0.000000001';
        expect(
            getCtaState({
                ...BASE,
                effectiveAmountRao: safeTaoStringToRao(amountStr),
            }),
        ).toEqual({ label: 'Review order', disabled: false });
    });

    it('disables with enter-amount CTA when sell amount empty and not unstakeAll', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'unstake',
                effectiveAmountRao: 0n,
                unstakeAll: false,
            }),
        ).toEqual({ label: 'Enter amount', disabled: true });
    });

    it('skips amount check for sell when unstakeAll is true', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'unstake',
                effectiveAmountRao: 0n,
                unstakeAll: true,
            }),
        ).toEqual({ label: 'Review order', disabled: false });
    });

    it('disables with select-subnet CTA when buy has no subnet', () => {
        expect(getCtaState({ ...BASE, operation: 'stake', selectedNetuid: null })).toEqual({
            label: 'Select subnet',
            disabled: true,
        });
    });

    it('disables manual Stake until a validator is selected', () => {
        expect(getCtaState({ ...BASE, operation: 'stake', hotkey: '' })).toEqual({
            label: 'Select validator',
            disabled: true,
        });
    });

    it('disables Review while a non-Finney Recommended validator is loading', () => {
        expect(getCtaState({ ...BASE, recommendedValidatorResolution: { status: 'loading' } })).toEqual({
            label: 'Loading validators…',
            disabled: true,
        });
    });

    it('disables Review with the validator load error for recovery', () => {
        expect(
            getCtaState({
                ...BASE,
                recommendedValidatorResolution: { status: 'unavailable', reason: 'load_failed' },
            }),
        ).toEqual({ label: 'Failed to load validators.', disabled: true, danger: true });
    });

    it('disables Review with the empty validator state for recovery', () => {
        expect(
            getCtaState({
                ...BASE,
                recommendedValidatorResolution: { status: 'unavailable', reason: 'no_candidates' },
            }),
        ).toEqual({ label: 'No validators found.', disabled: true, danger: true });
    });

    it('disables with select-position CTA when sell has no position', () => {
        expect(getCtaState({ ...BASE, operation: 'unstake', selectedNetuid: null })).toEqual({
            label: 'Select position',
            disabled: true,
        });
    });

    it('disables with select-position CTA when swap has no position', () => {
        expect(getCtaState({ ...BASE, operation: 'swap', selectedNetuid: null, destNetuid: 2 })).toEqual({
            label: 'Select position',
            disabled: true,
        });
    });

    it('requires a destination account for transfer', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'transfer',
                destNetuid: 1,
                destinationColdkey: '',
            }),
        ).toEqual({ label: 'Select destination account', disabled: true });
    });

    it('keeps the transfer mount sentinel blocked on source position selection', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'transfer',
                selectedNetuid: null,
                destNetuid: null,
                destinationColdkey: '5Destination',
            }),
        ).toEqual({ label: 'Select position', disabled: true });
    });

    it('allows transfer review when source, destination subnet and destination account are selected', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'transfer',
                destNetuid: 1,
                destinationColdkey: '5Destination',
            }),
        ).toEqual({ label: 'Review order', disabled: false });
    });

    it('does not apply the swap dust gate to transfer', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'transfer',
                destNetuid: 1,
                destinationColdkey: '5Destination',
                selectedPositionIsDust: true,
            }),
        ).toEqual({ label: 'Review order', disabled: false });
    });

    it('disables with select-position CTA when source picker mode has no hotkey', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'unstake',
                selectedNetuid: 1,
                hotkey: '',
                allPositions: false,
            }),
        ).toEqual({ label: 'Select position', disabled: true });
    });

    it('disables with select-destination CTA when swap has no dest', () => {
        expect(getCtaState({ ...BASE, operation: 'swap', destNetuid: null })).toEqual({
            label: 'Select destination',
            disabled: true,
        });
    });

    it('keeps review-order label but disabled when hotkeyInvalid', () => {
        expect(getCtaState({ ...BASE, hotkeyInvalid: true })).toEqual({
            label: 'Review order',
            disabled: true,
        });
    });

    it('disables with insufficient-balance CTA when insufficientBalance', () => {
        expect(getCtaState({ ...BASE, insufficientBalance: true })).toEqual({
            label: 'Insufficient balance',
            disabled: true,
            danger: true,
        });
    });

    it('disables with select-relay CTA when relay not ready', () => {
        expect(getCtaState({ ...BASE, relayReady: false })).toEqual({
            label: 'Select relay account',
            disabled: true,
        });
    });

    it('sends back to a tolerance or a limit price that the form refuses, once the order itself is complete', () => {
        const refused = { ...BASE, slippageRefused: true };
        const checks = { label: 'Check your slippage', disabled: true, danger: true };
        expect(getCtaState(refused)).toEqual(checks);
        expect(getCtaState({ ...refused, quoteLoading: true })).toEqual(checks);
        expect(getCtaState({ ...refused, effectiveAmountRao: 0n }).label).toBe('Enter amount');
        expect(getCtaState({ ...refused, relayReady: false }).label).toBe('Select relay account');
    });

    it('disables with estimating CTA when loading', () => {
        expect(getCtaState({ ...BASE, loading: true })).toEqual({
            label: 'Estimating…',
            disabled: true,
        });
    });

    it('enables review-order CTA when all OK (buy)', () => {
        expect(getCtaState(BASE)).toEqual({ label: 'Review order', disabled: false });
    });

    it('enables review-order CTA when all OK (sell)', () => {
        expect(getCtaState({ ...BASE, operation: 'unstake' })).toEqual({
            label: 'Review order',
            disabled: false,
        });
    });

    it('enables review-order CTA when all OK (swap)', () => {
        expect(getCtaState({ ...BASE, operation: 'swap', destNetuid: 2, destHotkey: '5Destination' })).toEqual({
            label: 'Review order',
            disabled: false,
        });
    });

    it('disables sell when all positions has no eligible positions', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'unstake',
                allPositions: true,
                eligibleAllPositionsCount: 0,
                noEligibleSellLabel: 'No eligible positions to sell',
            }),
        ).toEqual({ label: 'No eligible positions to sell', disabled: true, danger: true });
    });

    it('disables swap when all positions has no eligible positions', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'swap',
                destNetuid: 2,
                allPositions: true,
                eligibleAllPositionsCount: 0,
                noEligibleSwapLabel: 'No eligible positions to swap',
            }),
        ).toEqual({ label: 'No eligible positions to swap', disabled: true, danger: true });
    });

    it('falls back to dust CTA when noEligible label omitted', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'unstake',
                allPositions: true,
                eligibleAllPositionsCount: 0,
            }),
        ).toEqual({ label: 'Below minimum stake', disabled: true, danger: true });
    });

    it('allows same-subnet all positions swap when exclusions leave an eligible source batch', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'swap',
                selectedNetuid: 5,
                destNetuid: 5,
                destHotkey: '5Destination',
                allPositions: true,
                eligibleAllPositionsCount: 1,
            }),
        ).toEqual({ label: 'Review order', disabled: false });
    });

    it('first match wins: no account beats everything else', () => {
        expect(getCtaState({ ...BASE, senderAccount: null, loading: true, hotkeyInvalid: true }).label).toBe(
            'Select account',
        );
    });

    it('disables with estimating CTA when quoteLoading is true', () => {
        expect(getCtaState({ ...BASE, quoteLoading: true })).toEqual({
            label: 'Estimating…',
            disabled: true,
        });
    });

    it('disables with select-dest-validator CTA for same-subnet swap without destHotkey', () => {
        expect(getCtaState({ ...BASE, operation: 'swap', selectedNetuid: 5, destNetuid: 5, destHotkey: '' })).toEqual({
            label: 'Select dest. validator',
            disabled: true,
        });
    });

    it('disables with same-validator CTA when source and dest hotkeys match', () => {
        expect(
            getCtaState({ ...BASE, operation: 'swap', selectedNetuid: 5, destNetuid: 5, destHotkey: '5HotKey' }),
        ).toEqual({
            label: 'Same source & dest. validator',
            disabled: true,
            danger: true,
        });
    });

    it('enables review-order for same-subnet all-positions swap with destination hotkey', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'swap',
                selectedNetuid: 5,
                destNetuid: 5,
                hotkey: '',
                destHotkey: '5HotKey',
                allPositions: true,
                eligibleAllPositionsCount: 2,
            }),
        ).toEqual({ label: 'Review order', disabled: false });
    });

    it('requires a destination validator for cross-subnet swap', () => {
        expect(getCtaState({ ...BASE, operation: 'swap', selectedNetuid: 5, destNetuid: 7, destHotkey: '' })).toEqual({
            label: 'Select dest. validator',
            disabled: true,
        });
    });

    it('disables with relay-balance-low CTA when relayInsufficient', () => {
        expect(getCtaState({ ...BASE, relayInsufficient: true })).toEqual({
            label: 'Relay balance too low',
            disabled: true,
            danger: true,
        });
    });

    it('uses provided belowMinStakeLabel from chain min stake', () => {
        const label = CTA_COPY.belowMinStake('0.002');
        expect(label).toBe('Below min. stake (0.002 TAO)');
        expect(getCtaState({ ...BASE, belowMinStake: true, belowMinStakeLabel: label })).toEqual({
            label: 'Below min. stake (0.002 TAO)',
            disabled: true,
            danger: true,
        });
    });

    it('falls back to dust CTA when belowMinStake without label (no magic min amount)', () => {
        expect(getCtaState({ ...BASE, belowMinStake: true })).toEqual({
            label: 'Below minimum stake',
            disabled: true,
            danger: true,
        });
        expect(getCtaState({ ...BASE, belowMinStake: true }).label).not.toMatch(/0\.002/);
    });

    it('disables with fee-payer-balance-low CTA when feePayerInsufficient', () => {
        expect(getCtaState({ ...BASE, feePayerInsufficient: true })).toEqual({
            label: 'Fee payer balance too low',
            disabled: true,
            danger: true,
        });
    });

    it('fee payer insufficient takes priority over relay not ready', () => {
        expect(getCtaState({ ...BASE, feePayerInsufficient: true, relayReady: false }).label).toBe(
            'Fee payer balance too low',
        );
    });

    it('relay insufficient takes priority over fee payer insufficient', () => {
        expect(getCtaState({ ...BASE, relayInsufficient: true, feePayerInsufficient: true }).label).toBe(
            'Relay balance too low',
        );
    });

    describe('output amount', () => {
        it('enables when the resolved input amount is positive', () => {
            expect(getCtaState({ ...BASE, effectiveAmountRao: 1n })).toEqual({
                label: 'Review order',
                disabled: false,
            });
        });

        it('disables with enter-amount when the output is empty', () => {
            expect(getCtaState({ ...BASE, effectiveAmountRao: 0n })).toEqual({
                label: 'Enter amount',
                disabled: true,
            });
        });

        it.each(['0', '0.0', '000.000'])('disables when the output amount is zero (%s)', (outputAmountStr) => {
            expect(
                getCtaState({
                    ...BASE,
                    effectiveAmountRao: safeTaoStringToRao(outputAmountStr),
                }),
            ).toEqual({ label: 'Enter amount', disabled: true });
        });
    });
});

describe('transfer quote failure CTA', () => {
    it('blocks review with an error instead of an indefinite estimating label', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'transfer',
                destNetuid: 2,
                destinationColdkey: '5Recipient',
                effectiveAmountRao: 0n,
                quoteLoading: true,
                quoteError: true,
            }),
        ).toEqual({
            label: 'Unable to estimate stake transfer.',
            disabled: true,
            danger: true,
        });
    });
    it('does not change other operations when the transfer error flag is present', () => {
        for (const operation of ['stake', 'unstake', 'swap'] as const) {
            const params = { ...BASE, operation, destNetuid: 2, destHotkey: '5Dest' };
            expect(getCtaState({ ...params, quoteError: true })).toEqual(getCtaState(params));
        }
    });
});

describe('incomplete transfer route CTA', () => {
    it.each([
        [null, 2, CTA_COPY.selectPosition],
        [1, null, CTA_COPY.selectDestination],
        [null, null, CTA_COPY.selectPosition],
        [0, null, CTA_COPY.selectDestination],
    ])(
        'requests the missing route for %s -> %s before a calculated input amount',
        (selectedNetuid, destNetuid, label) => {
            expect(
                getCtaState({
                    ...BASE,
                    operation: 'transfer',
                    selectedNetuid: selectedNetuid as number | null,
                    destNetuid: destNetuid as number | null,
                    effectiveAmountRao: 0n,
                }),
            ).toEqual({ label, disabled: true });
        },
    );

    it('still requests an amount for a complete transfer route', () => {
        expect(
            getCtaState({
                ...BASE,
                operation: 'transfer',
                destNetuid: 2,
                destinationColdkey: '5Recipient',
                effectiveAmountRao: 0n,
            }),
        ).toEqual({ label: CTA_COPY.enterAmount, disabled: true });
    });

    it.each(['stake', 'unstake', 'swap'] as const)('preserves amount priority for %s', (operation) => {
        expect(
            getCtaState({
                ...BASE,
                operation,
                selectedNetuid: null,
                destNetuid: null,
                effectiveAmountRao: 0n,
            }),
        ).toEqual({ label: CTA_COPY.enterAmount, disabled: true });
    });
});
