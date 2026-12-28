// @vitest-environment node
import { filterDecimalInput } from '../../../../lib/input-filters';
import { TAO_DECIMALS } from '../../../../../shared/constants';
import type { SlippageSetting } from '../slippage';
import { orderKey, stakeReducer } from '../stakeReducer';
import { beforeAll, describe, expect, it, vi, beforeEach } from 'vitest';
import { i18n, initLanguage } from '../../../../../i18n';
import { EARLIER_MAY_BE_DONE_ERROR, WRAPPER_RETRY_SESSION_EXPIRED } from '../../../../../shared/tx-messages';
import { NOT_RESPONDING_ERROR } from '../../../../lib/error-message';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';

beforeAll(async () => {
    await initLanguage();
});

const sendMessageMock = vi.fn();
vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

const popMock = vi.fn();
vi.mock('../../../../lib/navigate', () => ({
    pop: () => popMock(),
    goBackOrHome: () => popMock(),
}));

const updateStateMock = vi.fn();
const requestPortfolioRefreshMock = vi.fn();
vi.mock('../../../../lib/store', () => ({
    updateState: (...args: unknown[]) => updateStateMock(...args),
    requestPortfolioRefresh: (...args: unknown[]) => requestPortfolioRefreshMock(...args),
}));

const debugMock = vi.fn();
const catchDebugMock = vi.fn();
vi.mock('../../../../../shared/logger', () => ({
    debug: (...args: unknown[]) => debugMock(...args),
    errDetail: (e: unknown) => String(e),
    catchDebug: (...args: unknown[]) => catchDebugMock(...args),
}));

import { DEFAULT_STAKING_PREFERENCES } from '../../../../../shared/staking-preferences';
import { type StakeWizardState, type StakeWizardAction } from '../stakeReducer';
import { buildStakeWizardState } from './stake-state-test-utils';
import type { StakeData } from '../useStakeData';
import type { StakingQuote } from '../useStakingQuote';
import { COPY } from '../stakeConstants';
import { STAKING_LIMIT_PRICE_NONE } from '../stakeLimitPrice';
import { FREE_TAO_SIDE, getSelectedNetuid, netuidSide } from '../stakeSides';
import type { StakingProxyRoute } from '../../../../../domain/staking-proxy-routes';
import { minimalProxyRoute } from './staking-action-proxy-fixtures';

let useStakeSubmit: typeof import('../useStakeSubmit').useStakeSubmit;

const MOCK_ACCOUNT = {
    id: 'mock-alice',
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    label: 'Alice',
    createdAt: '2024-01-01T00:00:00Z',
    signer: { kind: 'software' as const },
};
const GENESIS = `0x${'16'.repeat(32)}`;
const MOCK_DELEGATE = {
    id: 'mock-delegate',
    address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    label: 'Delegate',
    createdAt: '2024-01-01T00:00:00Z',
    signer: { kind: 'software' as const },
};
const MOCK_PROXY_ROUTE_ID = 'proxy-route-1';

function makeProxyRouteFixture() {
    return minimalProxyRoute({
        id: MOCK_PROXY_ROUTE_ID,
        stakingAccountAddress: MOCK_ACCOUNT.address,
        executionSignerAddress: MOCK_DELEGATE.address,
        delay: 0,
        realPaysFee: false,
        canExecute: true,
    });
}

function makeState(overrides: Parameters<typeof buildStakeWizardState>[0] = {}): StakeWizardState {
    return buildStakeWizardState({
        entryIntent: 'stake',
        source: FREE_TAO_SIDE,
        dest: netuidSide(1),
        senderAccount: MOCK_ACCOUNT,
        hotkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        amountStr: '1.0',
        ...overrides,
    });
}

function makeData(overrides: Partial<StakeData> = {}): StakeData {
    return {
        positions: [],
        positionsLoaded: true,
        positionsFailed: false,
        alphaPrices: { '1': 0.5, '5': 0.3 },
        setAlphaPrices: vi.fn(),
        subnets: [],
        validatorNames: {},
        destinationValidatorQuery: null,
        destinationValidatorResource: { status: 'idle' },
        retryDestinationValidators: vi.fn(),
        senderBalanceRao: '10000000000',
        pickerAccountBalanceRao: '10000000000',
        personalRelayBalanceRao: null,
        executionSignerBalanceRao: '10000000000',
        innerFeeEstimateRao: '100000',
        wrapperFeeEstimateRao: null,
        feeReserveAllocation: {},
        subtokenEnabled: false,
        ...overrides,
    };
}

function makeQuote(overrides: Partial<StakingQuote> = {}): StakingQuote {
    return {
        estimatedOutputRao: '500000000',
        estimatedInputRao: null,
        priceImpact: '0.05',
        destPriceImpact: null,
        limitPriceRao: '123456789',
        saleTaoRao: null,
        feeRate: 33,
        loading: false,
        isCurrent: true,
        ...overrides,
    };
}

function makeDerived() {
    return {
        allPositionsMode: false,
        isQrSignerAccount: false,
        isDeviceAccount: false,
        isLedgerAccount: false,
        isDevAccount: false,
        skipAuth: false,
        stakingAccountAddress: MOCK_ACCOUNT.address,
        executionSignerAccount: MOCK_ACCOUNT,
        selectedExecutionRouteId: undefined as string | undefined,
        selectedExecutionRoute: undefined as StakingProxyRoute | undefined,
        viaProxy: false,
        proxyDelay: 0,
        proxyExecutionMode: 'direct' as 'direct' | 'optional_proxy' | 'forced_proxy' | 'unavailable',
        relayAccount: null,
        isRelayDevice: false,
        isRelayLedger: false,
        isRelayQr: false,
        usingDeviceRelay: false,
        effectiveIsDevice: false,
        effectiveIsLedger: false,
        effectiveIsQr: false,
        needsWrapperSign: false,
        isWrapperRelay: false,
        isWrapperLedger: false,
        isWrapperQr: false,
        wrapperAccount: null,
        wrapperSignLabel: '',
        wrapperTitle: '',
        eligibleSenders: [MOCK_ACCOUNT],
        selectedProxyRoute: undefined,
        availableProxyRoutes: [],
        proxyExecutionAvailable: false,
        proxyExecutionDelegate: null,
        swapExcludeHotkey: undefined as string | undefined,
        wizardSteps: ['Staking', 'Review', 'Done'],
        wizardIndex: 0,
        hotkeyInvalid: false,
        relayReady: true,
        singlePos: null,
        selectedPositionIsDust: false,
        usingMoveStake: false,
        effectiveInputValue: '1.0',
        effectiveInputRao: 1000000000n,
        insufficientBalance: false,
        feePayerInsufficient: false,
        relayBalanceThresholdRao: null,
        belowMinStake: false,
        operationInsufficient: false,
        isFinney: true,
        recommendedValidatorResolution: {
            status: 'resolved' as const,
            hotkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            label: '',
        },
        subnetDisplay: () => ({ name: 'SN1', tokenSymbol: 'A1', logoUrl: '' }),
        slippagePercent: 0.1,
        limitPriceRaoOverride: null as string | null,
    };
}

function makeConfirmSubmitState(overrides: Partial<StakeWizardState> = {}): StakeWizardState {
    return makeState({
        stage: 'confirm',
        password: 'pw',
        confirmQuote: {
            estimatedOutputRao: '500000000',
            priceImpact: '0.05',
            destPriceImpact: null,
            limitPriceRao: '123456789',
            genesisHash: GENESIS,
        },
        ...overrides,
    });
}

function makeSubmitParams(overrides: Record<string, unknown> = {}) {
    return {
        state: makeState(),
        dispatch: vi.fn() as (action: StakeWizardAction) => void,
        data: makeData(),
        quote: makeQuote(),
        derived: makeDerived(),
        minStakeRao: '2000000' as string | null,
        genesisHash: GENESIS,
        setDeviceError: vi.fn().mockReturnValue(null),
        clearDeviceError: vi.fn(),
        showQrFlow: false,
        dismissQrFlow: vi.fn(),
        resetForRetry: vi.fn(),
        ...overrides,
    };
}

beforeEach(async () => {
    sendMessageMock.mockReset();
    popMock.mockReset();
    updateStateMock.mockReset();
    requestPortfolioRefreshMock.mockReset();
    debugMock.mockReset();

    sendMessageMock.mockImplementation((msg: string) => {
        if (msg === 'get_alpha_prices') return Promise.resolve({ prices: { '1': 0.5 } });
        if (msg === 'estimate_stake_fee')
            return Promise.resolve({ estimatedFeeRao: '100000', estimatedWrapperFeeRao: '50000' });
        if (msg === 'estimate_swap_stake_fee')
            return Promise.resolve({ estimatedFeeRao: '100000', estimatedWrapperFeeRao: '50000' });
        if (msg === 'estimate_transfer_stake_fee')
            return Promise.resolve({ estimatedFeeRao: '100000', estimatedWrapperFeeRao: '50000' });
        if (msg === 'start_stake') return Promise.resolve({ operationId: 'op-1' });
        if (msg === 'start_unstake') return Promise.resolve({ operationId: 'op-2' });
        if (msg === 'start_swap_stake') return Promise.resolve({ operationId: 'op-3' });
        if (msg === 'start_transfer_stake') return Promise.resolve({ operationId: 'op-4' });
        if (msg === 'relay_sign_ready') return Promise.resolve({});
        if (msg === 'retry_wrapper_signing') return Promise.resolve({ fallbackToConfirm: false });
        if (msg === 'cancel_relay_signing') return Promise.resolve({});
        if (msg === 'save_staking_preferences') return Promise.resolve({});
        return Promise.resolve({});
    });

    ({ useStakeSubmit } = await import('../useStakeSubmit'));
});

describe('useStakeSubmit', () => {
    describe('handleContinue', () => {
        it('does not estimate or enter Confirm while the quote belongs to an older form state', async () => {
            const params = makeSubmitParams({ quote: makeQuote({ isCurrent: false }) });

            await useStakeSubmit(params).handleContinue();

            expect(sendMessageMock).not.toHaveBeenCalled();
            expect(params.dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.limitPriceNotReady,
            });
            expect(params.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ENTER_CONFIRM' }));
        });

        it('refreshes alpha prices before fee estimation', async () => {
            const params = makeSubmitParams();
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith('get_alpha_prices', {});
            expect(params.data.setAlphaPrices).toHaveBeenCalledWith({ '1': 0.5 });
        });

        it('validates no account selected', async () => {
            const params = makeSubmitParams({
                state: makeState({ senderAccount: null }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(params.dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.errorNoAccount,
            });
        });

        it('blocks continue when act_on_behalf has no selected route', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ executionKind: 'act_on_behalf' }),
                derived: {
                    ...makeDerived(),
                    stakingUnavailableReason: 'common:execution.selectProxiedAccountRequired',
                },
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: i18n.t('common:execution.selectProxiedAccountRequired'),
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_stake_fee', expect.anything());
        });

        it('blocks before refreshing prices when the Recommended validator is unresolved', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'loading' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.loadingValidators,
            });
            expect(sendMessageMock).not.toHaveBeenCalled();
        });

        it.each([
            [{ status: 'unavailable' as const, reason: 'load_failed' as const }, COPY.loadValidatorsFailed],
            [{ status: 'unavailable' as const, reason: 'no_candidates' as const }, COPY.noValidators],
        ])('blocks continue when the Recommended validator is unavailable', async (resolution, expectedError) => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: resolution,
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_FORM_ERROR', error: expectedError });
            expect(sendMessageMock).not.toHaveBeenCalled();
        });

        it('stake: calls estimate_stake_fee and transitions to confirm', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({ dispatch });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({
                    operation: 'stake',
                    fromAddress: MOCK_ACCOUNT.address,
                }),
            );
            const estimatePayload = sendMessageMock.mock.calls.find(([msg]) => msg === 'estimate_stake_fee')?.[1] as
                Record<string, unknown> | undefined;
            const enterConfirmCall = dispatch.mock.calls.find(
                ([action]) => (action as { type: string }).type === 'ENTER_CONFIRM',
            )?.[0] as { confirmQuote: { limitPriceRao: string } };
            expect(estimatePayload?.limitPrice).toBe('123456789');
            expect(enterConfirmCall.confirmQuote.limitPriceRao).toBe(estimatePayload?.limitPrice);
        });

        it('stake via proxy: estimates with staking account, execution signer, and proxy wrapper fields', async () => {
            const params = makeSubmitParams({
                derived: {
                    ...makeDerived(),
                    selectedExecutionRoute: makeProxyRouteFixture(),
                    executionSignerAccount: MOCK_DELEGATE,
                    selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
                    viaProxy: true,
                    proxyDelay: 0,
                    proxyExecutionMode: 'optional_proxy',
                },
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({
                    fromAddress: MOCK_DELEGATE.address,
                    selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
                }),
            );
            const estimatePayload = sendMessageMock.mock.calls.find(([msg]) => msg === 'estimate_stake_fee')?.[1] as
                Record<string, unknown> | undefined;
            expect(estimatePayload).not.toHaveProperty('stakingAccountAddress');
            expect(estimatePayload).not.toHaveProperty('executionSignerAddress');
        });

        it('stake: sends allowPartial=false for root route', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ source: FREE_TAO_SIDE, dest: netuidSide(0), allowPartial: true }),
                quote: makeQuote({ limitPriceRao: '123456789' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({
                    netuid: 0,
                    limitPrice: STAKING_LIMIT_PRICE_NONE,
                    allowPartial: false,
                }),
            );
            const enterConfirmCall = dispatch.mock.calls.find(
                ([action]) => (action as { type: string }).type === 'ENTER_CONFIRM',
            )?.[0] as { confirmQuote: { limitPriceRao: string } };
            expect(enterConfirmCall.confirmQuote.limitPriceRao).toBe(STAKING_LIMIT_PRICE_NONE);
        });

        it('stake: default Available TAO → Root has concrete subnet (no select-subnet error)', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ source: FREE_TAO_SIDE, dest: netuidSide(0) }),
            });
            expect(getSelectedNetuid(params.state.source, params.state.dest)).toBe(0);
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({ operation: 'stake', netuid: 0 }),
            );
            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'ENTER_CONFIRM' }));
        });

        it('stake: validates invalid amount', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ amountStr: '' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.errorInvalidAmount,
            });
        });

        it.each<[string, SlippageSetting, number, string | RegExp]>([
            [
                'a price under the market',
                { mode: 'price', price: '0.4', accepted: false },
                0.5,
                /^The market is at 0\.5, /,
            ],
            [
                'a price the market just crossed',
                { mode: 'price', price: '0.51', accepted: true },
                0.52,
                /^The market is at 0\.52, /,
            ],
            [
                'a price that is not one',
                { mode: 'price', price: '0.', accepted: false },
                0.5,
                /^From 0\.5005 to 0\.55: /,
            ],
            ['a tolerance out of range', { mode: 'percent', percent: 0.05 }, 0.5, 'From 0.1 to 10%.'],
        ])('stake: asks for nothing with %s, and says why', async (_, slippage, price, why) => {
            const dispatch = vi.fn();
            const answers = sendMessageMock.getMockImplementation()!;
            sendMessageMock.mockImplementation((msg: string, payload: unknown) =>
                msg === 'get_alpha_prices' ? Promise.resolve({ prices: { '1': price } }) : answers(msg, payload),
            );
            await useStakeSubmit(makeSubmitParams({ dispatch, state: makeState({ slippage }) })).handleContinue();

            expect(sendMessageMock.mock.calls.map(([msg]) => msg)).toEqual(['get_alpha_prices']);
            expect(dispatch).toHaveBeenLastCalledWith({
                type: 'SET_FORM_ERROR',
                error: typeof why === 'string' ? why : expect.stringMatching(why),
            });
        });

        it('stake: a tolerance out of range holds back nothing where there is no limit', async () => {
            const state = makeState({ dest: netuidSide(0), slippage: { mode: 'percent', percent: 0.05 } });
            await useStakeSubmit(makeSubmitParams({ state })).handleContinue();
            expect(sendMessageMock).toHaveBeenCalledWith('estimate_stake_fee', expect.objectContaining({ netuid: 0 }));
        });

        it('unstake: calls estimate_stake_fee with operation=unstake', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'unstake',
                    source: netuidSide(1),
                    dest: FREE_TAO_SIDE,
                    allPositions: false,
                }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({ operation: 'unstake' }),
            );
        });

        it('stake: sticky allPositions preference must not take batch fee path', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'stake',
                    source: FREE_TAO_SIDE,
                    dest: netuidSide(1),
                    allPositions: true,
                }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            const estimatePayload = sendMessageMock.mock.calls.find(([msg]) => msg === 'estimate_stake_fee')?.[1] as
                Record<string, unknown> | undefined;
            expect(estimatePayload).toEqual(
                expect.objectContaining({
                    operation: 'stake',
                    hotkey: MOCK_ACCOUNT.address,
                    amountRao: '1000000000',
                }),
            );
            expect(estimatePayload).not.toHaveProperty('batchEntries');
        });

        it('unstake: allPositions preference uses batch fee path', async () => {
            const positions = [
                {
                    netuid: 1,
                    hotkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
                {
                    netuid: 1,
                    hotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
            ];
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'unstake',
                    source: netuidSide(1),
                    dest: FREE_TAO_SIDE,
                    allPositions: true,
                    hotkey: '',
                }),
                data: makeData({ positions }),
                derived: { ...makeDerived(), allPositionsMode: true },
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({
                    operation: 'unstake',
                    amountRao: '0',
                    batchEntries: [
                        { hotkey: positions[0].hotkey, amountRao: positions[0].alphaAmountRao },
                        { hotkey: positions[1].hotkey, amountRao: positions[1].alphaAmountRao },
                    ],
                }),
            );
        });

        it('swap: allPositions preference uses batch fee path', async () => {
            const positions = [
                {
                    netuid: 1,
                    hotkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
                {
                    netuid: 1,
                    hotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                    alphaAmount: 10,
                    taoValue: 10,
                    alphaAmountRao: '10000000000',
                },
            ];
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'swap',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    allPositions: true,
                    hotkey: '',
                    destHotkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                }),
                data: makeData({ positions }),
                derived: { ...makeDerived(), allPositionsMode: true },
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_swap_stake_fee',
                expect.objectContaining({
                    amountRao: '0',
                    batchEntries: [
                        { hotkey: positions[0].hotkey, amountRao: positions[0].alphaAmountRao },
                        { hotkey: positions[1].hotkey, amountRao: positions[1].alphaAmountRao },
                    ],
                }),
            );
        });

        it('swap: one eligible position uses the entered amount even when the allPositions preference is on', async () => {
            const position = {
                netuid: 1,
                hotkey: MOCK_ACCOUNT.address,
                alphaAmount: 10,
                taoValue: 10,
                alphaAmountRao: '10000000000',
            };
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'swap',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    allPositions: true,
                    hotkey: position.hotkey,
                    destHotkey: MOCK_DELEGATE.address,
                    amountStr: '4.25',
                }),
                data: makeData({ positions: [position] }),
                derived: { ...makeDerived(), allPositionsMode: false },
            });

            await useStakeSubmit(params).handleContinue();

            const payload = sendMessageMock.mock.calls.find(([msg]) => msg === 'estimate_swap_stake_fee')?.[1] as
                Record<string, unknown> | undefined;
            expect(payload).toMatchObject({
                hotkey: position.hotkey,
                amountRao: '4250000000',
            });
            expect(payload).not.toHaveProperty('batchEntries');
        });

        it('unstake: sends allowPartial=false for full unstake route', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'unstake',
                    source: netuidSide(1),
                    dest: FREE_TAO_SIDE,
                    allPositions: false,
                    unstakeAll: true,
                    allowPartial: true,
                }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_stake_fee',
                expect.objectContaining({
                    operation: 'unstake',
                    unstakeAll: true,
                    allowPartial: false,
                }),
            );
        });

        it('swap: calls estimate_swap_stake_fee', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'swap',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    allPositions: false,
                    destHotkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_swap_stake_fee',
                expect.objectContaining({
                    originNetuid: 1,
                    destinationNetuid: 5,
                }),
            );
        });

        it('swap: refuses to estimate without a selected destination validator', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'swap',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    allPositions: false,
                    destHotkey: '',
                    useRecommendedValidator: false,
                }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(params.dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.selectDestValidator,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_swap_stake_fee', expect.anything());
            expect(params.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ENTER_CONFIRM' }));
        });

        it('transfer: estimates transfer_stake with the retained hotkey and destination coldkey', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'transfer',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    destinationColdkey: MOCK_DELEGATE.address,
                    allPositions: false,
                }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_transfer_stake_fee',
                expect.objectContaining({
                    destinationColdkey: MOCK_DELEGATE.address,
                    hotkey: MOCK_ACCOUNT.address,
                    originNetuid: 1,
                    destinationNetuid: 5,
                    amountRao: '1000000000',
                }),
            );
        });

        it('transfer: does not estimate or build a payload before a source position is selected', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'transfer',
                    source: FREE_TAO_SIDE,
                    dest: netuidSide(7),
                    destinationColdkey: MOCK_DELEGATE.address,
                    allPositions: false,
                }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(params.dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.errorSelectPosition,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_transfer_stake_fee', expect.anything());
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_transfer_stake', expect.anything());
            expect(params.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ENTER_CONFIRM' }));
        });

        it('transfer: freezes the reverse-quoted source amount before review', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({
                    entryIntent: 'transfer',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    destinationColdkey: MOCK_DELEGATE.address,
                    amountStr: '9',
                    outputAmountStr: '1',
                    lastEditedField: 'output',
                    allPositions: false,
                }),
                quote: makeQuote({ estimatedInputRao: '750000000', estimatedOutputRao: '610000000' }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'ENTER_CONFIRM',
                    amountStr: '0.75',
                    confirmQuote: expect.objectContaining({ estimatedOutputRao: '610000000', limitPriceRao: '0' }),
                }),
            );
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_transfer_stake_fee',
                expect.objectContaining({ amountRao: '750000000' }),
            );
        });

        it('transfer: rejects the staking account as its own destination', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'transfer',
                    source: netuidSide(1),
                    dest: netuidSide(1),
                    destinationColdkey: MOCK_ACCOUNT.address,
                    allPositions: false,
                }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(params.dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.errorSameDestinationColdkey,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_transfer_stake_fee', expect.anything());
        });

        it('transfer: rejects an address of another network, the staking account included', async () => {
            const params = makeSubmitParams({
                state: makeState({
                    entryIntent: 'transfer',
                    source: netuidSide(1),
                    dest: netuidSide(1),
                    destinationColdkey: encodeAddress(decodeAddress(MOCK_ACCOUNT.address), 43),
                    allPositions: false,
                }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleContinue();

            expect(params.dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.errorInvalidDestinationColdkey,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_transfer_stake_fee', expect.anything());
        });

        it('swap: sends the limit and the partial fill of a move to another validator', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({
                    entryIntent: 'swap',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    allPositions: false,
                    destHotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                    allowPartial: true,
                }),
                quote: makeQuote({ limitPriceRao: '999999' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_swap_stake_fee',
                expect.objectContaining({
                    destinationHotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                    limitPrice: '999999',
                    allowPartial: true,
                }),
            );
            const enterConfirmCall = dispatch.mock.calls.find(
                ([action]) => (action as { type: string }).type === 'ENTER_CONFIRM',
            )?.[0] as { confirmQuote: { limitPriceRao: string } };
            expect(enterConfirmCall.confirmQuote.limitPriceRao).toBe('999999');
        });

        it('protected route: blocks fee estimation when limit price is not ready', async () => {
            sendMessageMock.mockImplementation((msg: string) => {
                if (msg === 'get_alpha_prices') return Promise.resolve({ prices: { '1': 0 } });
                return Promise.resolve({});
            });
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                quote: makeQuote({ limitPriceRao: null }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.limitPriceNotReady,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('estimate_stake_fee', expect.anything());
        });

        it('handles fee estimation error', async () => {
            sendMessageMock.mockImplementation((msg: string) => {
                if (msg === 'get_alpha_prices') return Promise.resolve({ prices: {} });
                if (msg === 'estimate_stake_fee') return Promise.reject(new Error('network'));
                return Promise.resolve({});
            });
            const dispatch = vi.fn();
            const params = makeSubmitParams({ dispatch });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_FORM_ERROR' }));
            expect(debugMock).toHaveBeenCalled();
        });

        it('bidirectional output mode: normalizes input before confirm', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({
                    lastEditedField: 'output',
                    outputAmountStr: '100',
                    amountStr: '',
                }),
                quote: makeQuote({ estimatedInputRao: '500000000' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(dispatch).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'ENTER_CONFIRM', order: orderKey(params.state), amountStr: '0.5' }),
            );
        });

        it.each([
            ['every position', { allPositions: true, hotkey: '' }, '0'],
            ['a position under the minimum', { allPositions: false, unstakeAll: true }, '12000000000'],
        ])('bidirectional output mode: sells %s whole, whatever was to be received', async (_, sale, amountRao) => {
            const held = (hotkey: string, alpha: number) => ({
                netuid: 1,
                hotkey,
                alphaAmount: alpha,
                taoValue: alpha,
                alphaAmountRao: String(alpha * 1e9),
            });
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({
                    entryIntent: 'unstake',
                    source: netuidSide(1),
                    dest: FREE_TAO_SIDE,
                    amountStr: '12',
                    outputAmountStr: '1',
                    lastEditedField: 'output',
                    ...sale,
                }),
                data: makeData({ positions: [held(MOCK_ACCOUNT.address, 7), held(MOCK_DELEGATE.address, 5)] }),
                derived: { ...makeDerived(), allPositionsMode: sale.allPositions },
                quote: makeQuote({ estimatedInputRao: null }),
            });
            await useStakeSubmit(params).handleContinue();

            expect(sendMessageMock).toHaveBeenCalledWith('estimate_stake_fee', expect.objectContaining({ amountRao }));
            expect(dispatch).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'ENTER_CONFIRM', amountStr: undefined }),
            );
        });

        it('bidirectional output mode: errors when estimatedInputRao is null', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({
                    lastEditedField: 'output',
                    outputAmountStr: '100',
                    amountStr: '',
                }),
                quote: makeQuote({ estimatedInputRao: null }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.errorUnableToCalcInput,
            });
        });
    });

    describe('handleSubmit', () => {
        it('transfer: starts the reviewed transfer_stake payload', async () => {
            const params = makeSubmitParams({
                state: makeConfirmSubmitState({
                    entryIntent: 'transfer',
                    source: netuidSide(1),
                    dest: netuidSide(1),
                    destinationColdkey: MOCK_DELEGATE.address,
                    amountStr: '1.25',
                    allPositions: false,
                }),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: { status: 'not_required' as const },
                },
            });

            await useStakeSubmit(params).handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_transfer_stake',
                expect.objectContaining({
                    destinationColdkey: MOCK_DELEGATE.address,
                    hotkey: MOCK_ACCOUNT.address,
                    originNetuid: 1,
                    destinationNetuid: 1,
                    amountRao: '1250000000',
                }),
            );
        });

        it.each([
            ['unstake', 'start_unstake', FREE_TAO_SIDE],
            ['swap', 'start_swap_stake', netuidSide(5)],
        ] as const)(
            '%s: signs the positions and the network reviewed, whatever changed since',
            async (intent, action, dest) => {
                const held = (hotkey: string, alphaAmountRao: string) => ({
                    netuid: 1,
                    hotkey,
                    alphaAmount: 1,
                    taoValue: 1,
                    alphaAmountRao,
                });
                const batchEntries = [
                    { hotkey: MOCK_ACCOUNT.address, amountRao: '10000000000' },
                    { hotkey: MOCK_DELEGATE.address, amountRao: '3000000000' },
                ];
                const reviewed = makeConfirmSubmitState().confirmQuote!;
                const params = makeSubmitParams({
                    genesisHash: '0xanother',
                    state: makeConfirmSubmitState({
                        entryIntent: intent,
                        source: netuidSide(1),
                        dest,
                        allPositions: true,
                        hotkey: '',
                        destHotkey: MOCK_DELEGATE.address,
                        confirmQuote: { ...reviewed, batchEntries },
                    }),
                    data: makeData({
                        positions: [
                            held(MOCK_ACCOUNT.address, '90000000000'),
                            held(MOCK_DELEGATE.address, '3000000000'),
                        ],
                    }),
                });
                await useStakeSubmit(params).handleSubmit();
                expect(sendMessageMock).toHaveBeenCalledWith(
                    action,
                    expect.objectContaining({ batchEntries, genesisHash: GENESIS }),
                );
            },
        );

        it('swap: one eligible position submits the entered amount instead of a batch', async () => {
            const position = {
                netuid: 1,
                hotkey: MOCK_ACCOUNT.address,
                alphaAmount: 10,
                taoValue: 10,
                alphaAmountRao: '10000000000',
            };
            const params = makeSubmitParams({
                state: makeConfirmSubmitState({
                    entryIntent: 'swap',
                    source: netuidSide(1),
                    dest: netuidSide(5),
                    allPositions: true,
                    hotkey: position.hotkey,
                    destHotkey: MOCK_DELEGATE.address,
                    amountStr: '4.25',
                }),
                data: makeData({ positions: [position] }),
                derived: { ...makeDerived(), allPositionsMode: false },
            });

            await useStakeSubmit(params).handleSubmit();

            const payload = sendMessageMock.mock.calls.find(([msg]) => msg === 'start_swap_stake')?.[1] as
                Record<string, unknown> | undefined;
            expect(payload).toMatchObject({
                hotkey: position.hotkey,
                amountRao: '4250000000',
            });
            expect(payload).not.toHaveProperty('batchEntries');
        });

        it('returns to the form without starting a transaction when the recommendation becomes unavailable', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeConfirmSubmitState(),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: {
                        status: 'unavailable' as const,
                        reason: 'load_failed' as const,
                    },
                },
            });

            await useStakeSubmit(params).handleSubmit();

            expect(dispatch).toHaveBeenCalledWith({ type: 'GO_BACK_TO_FORM' });
            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.loadValidatorsFailed,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_stake', expect.anything());
        });

        it.each([
            [{ status: 'loading' as const }, COPY.loadingValidators],
            [{ status: 'unavailable' as const, reason: 'no_candidates' as const }, COPY.noValidators],
        ])('returns to the form when the recommendation is not submit-ready', async (resolution, expectedError) => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeConfirmSubmitState(),
                derived: {
                    ...makeDerived(),
                    recommendedValidatorResolution: resolution,
                },
            });

            await useStakeSubmit(params).handleSubmit();

            expect(dispatch).toHaveBeenCalledWith({ type: 'GO_BACK_TO_FORM' });
            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_FORM_ERROR', error: expectedError });
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_stake', expect.anything());
        });
        it('rejects submit without confirm snapshot on form stage', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({
                    password: 'pw',
                    stage: 'form',
                    confirmQuote: {
                        estimatedOutputRao: '1',
                        priceImpact: '0',
                        destPriceImpact: null,
                        limitPriceRao: '123456789',
                        genesisHash: GENESIS,
                    },
                }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.confirmSnapshotMissing,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_stake', expect.anything());
            expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_LOADING', loading: true });
        });

        it('rejects submit on confirm stage without confirmQuote', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ password: 'pw', stage: 'confirm', confirmQuote: null }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_FORM_ERROR',
                error: COPY.confirmSnapshotMissing,
            });
            expect(sendMessageMock).not.toHaveBeenCalledWith('start_stake', expect.anything());
        });

        it('stake: calls start_stake and sets operation id', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeConfirmSubmitState(),
            });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_stake',
                expect.objectContaining({
                    fromAddress: MOCK_ACCOUNT.address,
                }),
            );
            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_OPERATION_ID', id: 'op-1' });
        });

        it('stake: uses frozen confirmQuote limitPrice at submit, not live quote', async () => {
            const params = makeSubmitParams({
                state: makeConfirmSubmitState({
                    confirmQuote: {
                        estimatedOutputRao: '500000000',
                        priceImpact: '-0.1%',
                        destPriceImpact: null,
                        limitPriceRao: '999999999',
                        genesisHash: GENESIS,
                    },
                }),
                quote: makeQuote({ limitPriceRao: '111111111' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_stake',
                expect.objectContaining({ limitPrice: '999999999' }),
            );
        });

        it('stake direct personal relay: sends compensateRelayFee when enabled', async () => {
            const params = makeSubmitParams({
                state: makeConfirmSubmitState({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: '5Relay',
                    compensateRelayFee: true,
                }),
                derived: makeDerived(),
            });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_stake',
                expect.objectContaining({
                    useRelay: true,
                    relayAddress: '5Relay',
                    compensateRelayFee: true,
                }),
            );
        });

        it('stake via proxy: relay blocked, starts with proxy wrapper fields only', async () => {
            const state = makeConfirmSubmitState({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
                compensateRelayFee: true,
            });
            const derived = {
                ...makeDerived(),
                selectedExecutionRoute: makeProxyRouteFixture(),
                executionSignerAccount: MOCK_DELEGATE,
                selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
                viaProxy: true,
                proxyDelay: 0,
                proxyExecutionMode: 'optional_proxy' as const,
            };
            const params = makeSubmitParams({ state, derived });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_stake',
                expect.objectContaining({
                    fromAddress: MOCK_DELEGATE.address,
                    selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
                    useRelay: false,
                    relayAddress: undefined,
                    compensateRelayFee: undefined,
                }),
            );
            const startPayload = sendMessageMock.mock.calls.find(([msg]) => msg === 'start_stake')?.[1] as
                Record<string, unknown> | undefined;
            expect(startPayload).not.toHaveProperty('stakingAccountAddress');
            expect(startPayload).not.toHaveProperty('executionSignerAddress');
        });

        it('personal relay handleContinue sends the expected relay fields', async () => {
            const state = makeState({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
                compensateRelayFee: true,
            });
            const params = makeSubmitParams({ state, derived: makeDerived() });
            const submit = useStakeSubmit(params);
            await submit.handleContinue();

            const estimatePayload = sendMessageMock.mock.calls.find(([msg]) => msg === 'estimate_stake_fee')?.[1] as
                Record<string, unknown> | undefined;
            expect(estimatePayload).toMatchObject({
                useRelay: true,
                relayAddress: '5Relay',
                compensateRelayFee: true,
            });
        });

        it('direct personal relay submit sends the expected compensation fields', async () => {
            const state = makeConfirmSubmitState({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
                compensateRelayFee: true,
            });
            const params = makeSubmitParams({ state, derived: makeDerived() });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_stake',
                expect.objectContaining({
                    useRelay: true,
                    relayAddress: '5Relay',
                    compensateRelayFee: true,
                }),
            );
        });

        it('proxy submit explicitly disables all relay fields', async () => {
            const state = makeConfirmSubmitState({
                mevShield: true,
                relayEnabled: true,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
                compensateRelayFee: true,
            });
            const derived = {
                ...makeDerived(),
                selectedExecutionRoute: makeProxyRouteFixture(),
                executionSignerAccount: MOCK_DELEGATE,
                selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
                viaProxy: true,
                proxyDelay: 0,
                proxyExecutionMode: 'optional_proxy' as const,
            };
            const params = makeSubmitParams({ state, derived });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(sendMessageMock).toHaveBeenCalledWith(
                'start_stake',
                expect.objectContaining({
                    useRelay: false,
                    relayAddress: undefined,
                    compensateRelayFee: undefined,
                }),
            );
        });

        it('handles submit error with setDeviceError', async () => {
            sendMessageMock.mockImplementation((msg: string) => {
                if (msg === 'start_stake') return Promise.reject(new Error('tx failed'));
                return Promise.resolve({});
            });
            const params = makeSubmitParams({
                state: makeConfirmSubmitState(),
            });
            const submit = useStakeSubmit(params);
            await submit.handleSubmit();

            expect(params.setDeviceError).toHaveBeenCalled();
            expect(debugMock).toHaveBeenCalled();
        });
    });

    describe('handleRelaySign', () => {
        it('calls relay_sign_ready', async () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ activeOperationId: 'op-1' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleRelaySign();

            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_RELAY_SIGN_STARTED',
                started: true,
            });
            expect(sendMessageMock).toHaveBeenCalledWith('relay_sign_ready', {
                operationId: 'op-1',
            });
        });
    });

    describe('handleRelaySignBack', () => {
        it('resets to confirm stage', () => {
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ activeOperationId: 'op-1' }),
            });
            const submit = useStakeSubmit(params);
            submit.handleRelaySignBack();

            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_OPERATION_ID', id: null });
            expect(dispatch).toHaveBeenCalledWith({
                type: 'SET_RELAY_SIGN_STARTED',
                started: false,
            });
            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'confirm' });
            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_LOADING', loading: false });
        });

        it('dismisses QR flow if active', () => {
            const params = makeSubmitParams({ showQrFlow: true });
            const submit = useStakeSubmit(params);
            submit.handleRelaySignBack();

            expect(params.dismissQrFlow).toHaveBeenCalled();
        });
    });

    describe('handleRelaySignRetry', () => {
        it('handles fallbackToConfirm', async () => {
            sendMessageMock.mockImplementation((msg: string) => {
                if (msg === 'retry_wrapper_signing') return Promise.resolve({ fallbackToConfirm: true });
                return Promise.resolve({});
            });
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ activeOperationId: 'op-1' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleRelaySignRetry();

            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_OPERATION_ID', id: null });
            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'confirm' });
        });

        it('handles WRAPPER_RETRY_SESSION_EXPIRED error', async () => {
            sendMessageMock.mockImplementation((msg: string) => {
                if (msg === 'retry_wrapper_signing') {
                    const expired = { i18nKey: WRAPPER_RETRY_SESSION_EXPIRED };
                    return Promise.reject(Object.assign(new Error('The signing session has expired.'), expired));
                }
                return Promise.resolve({});
            });
            const dispatch = vi.fn();
            const params = makeSubmitParams({
                dispatch,
                state: makeState({ activeOperationId: 'op-1' }),
            });
            const submit = useStakeSubmit(params);
            await submit.handleRelaySignRetry();

            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_OPERATION_ID', id: null });
            expect(dispatch).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'confirm' });
        });
    });

    it('says why a wrapper is not signed again, and nothing of one that outlasts the wait of the window', async () => {
        const refused = Object.assign(new Error('Check your balance first.'), { i18nKey: EARLIER_MAY_BE_DONE_ERROR });
        const dispatch = vi.fn();
        const params = makeSubmitParams({ dispatch, state: makeState({ activeOperationId: 'op-1' }) });
        for (const error of [refused, new Error(NOT_RESPONDING_ERROR)]) {
            sendMessageMock.mockRejectedValue(error);
            await useStakeSubmit(params).handleRelaySignRetry();
            expect(params.setDeviceError).toHaveBeenCalledExactlyOnceWith(refused, params.derived.isWrapperLedger);
        }
        expect(dispatch).not.toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'confirm' });
    });

    describe('handleRelaySignDismiss', () => {
        it('clears errors and calls pop', () => {
            const params = makeSubmitParams({
                state: makeState({ activeOperationId: 'op-1' }),
            });
            const submit = useStakeSubmit(params);
            submit.handleRelaySignDismiss();

            expect(params.clearDeviceError).toHaveBeenCalled();
            expect(popMock).toHaveBeenCalled();
        });
    });

    describe('savePreferences', () => {
        it('calls save_staking_preferences and updateState', async () => {
            sendMessageMock.mockImplementation((msg: string) => {
                if (msg === 'save_staking_preferences') return Promise.resolve({ ok: true });
                return Promise.resolve({});
            });
            const params = makeSubmitParams();
            const submit = useStakeSubmit(params);
            submit.savePreferences();

            await vi.waitFor(() => {
                expect(sendMessageMock).toHaveBeenCalledWith(
                    'save_staking_preferences',
                    expect.objectContaining({
                        preferences: expect.objectContaining({
                            mevShield: DEFAULT_STAKING_PREFERENCES.mevShield,
                            relayEnabled: DEFAULT_STAKING_PREFERENCES.relayEnabled,
                        }),
                    }),
                );
            });
        });
    });
});

describe('transfer bounded amount', () => {
    it('estimates and submits exactly the amount retained by the input filter', async () => {
        let amount = '';
        const input = { value: '1.1234567891' };
        filterDecimalInput(
            { target: input } as unknown as Event,
            (value) => {
                amount = value;
            },
            TAO_DECIMALS,
        );
        let state = makeState({
            entryIntent: 'transfer',
            source: netuidSide(1),
            dest: netuidSide(2),
            destinationColdkey: MOCK_DELEGATE.address,
            amountStr: amount,
            password: 'pw',
        });
        const params = makeSubmitParams({ state });
        await useStakeSubmit(params).handleContinue();
        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_transfer_stake_fee',
            expect.objectContaining({ amountRao: '1123456789' }),
        );
        for (const [action] of vi.mocked(params.dispatch).mock.calls) state = stakeReducer(state, action);
        expect(state.stage).toBe('confirm');
        expect(state.amountStr).toBe(input.value);
        await useStakeSubmit({ ...params, state }).handleSubmit();
        expect(sendMessageMock).toHaveBeenCalledWith(
            'start_transfer_stake',
            expect.objectContaining({
                amountRao: '1123456789',
                hotkey: MOCK_ACCOUNT.address,
                destinationColdkey: MOCK_DELEGATE.address,
            }),
        );
        expect(params.setDeviceError).not.toHaveBeenCalled();
    });
});

describe('transfer quote failure guard', () => {
    it('does not fetch fees or freeze a failed quote', async () => {
        const params = makeSubmitParams({
            state: makeState({
                entryIntent: 'transfer',
                source: netuidSide(1),
                dest: netuidSide(5),
                destinationColdkey: MOCK_DELEGATE.address,
            }),
            quote: makeQuote({ isCurrent: false, error: 'simulation' }),
        });
        await useStakeSubmit(params).handleContinue();
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(params.dispatch).toHaveBeenCalledWith({ type: 'SET_FORM_ERROR', error: COPY.quoteFailed });
        expect(params.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ENTER_CONFIRM' }));
    });
});

describe('Transfer Stake proxy relay submission', () => {
    it('sends identical effective relay and route fields for estimate and reviewed submit', async () => {
        const state = makeState({
            entryIntent: 'transfer',
            source: netuidSide(1),
            dest: netuidSide(5),
            destinationColdkey: MOCK_DELEGATE.address,
            allPositions: false,
            mevShield: true,
            relayEnabled: true,
            relayMode: 'personal',
            personalRelayAddress: MOCK_ACCOUNT.address,
            compensateRelayFee: true,
        });
        const derived = {
            ...makeDerived(),
            viaProxy: true,
            executionSignerAccount: MOCK_DELEGATE,
            selectedExecutionRoute: makeProxyRouteFixture(),
            selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
            recommendedValidatorResolution: { status: 'not_required' as const },
        };
        const params = makeSubmitParams({ state, derived });
        await useStakeSubmit(params).handleContinue();
        const enter = vi.mocked(params.dispatch).mock.calls.find(([action]) => action.type === 'ENTER_CONFIRM')?.[0];
        expect(enter).toBeTruthy();
        const reviewed = stakeReducer(state, enter!);
        await useStakeSubmit({ ...params, state: { ...reviewed, password: 'pw' } }).handleSubmit();
        const expected = {
            fromAddress: MOCK_DELEGATE.address,
            selectedExecutionRouteId: MOCK_PROXY_ROUTE_ID,
            destinationColdkey: MOCK_DELEGATE.address,
            hotkey: MOCK_ACCOUNT.address,
            originNetuid: 1,
            destinationNetuid: 5,
            amountRao: '1000000000',
            mevShield: true,
            useRelay: true,
            relayAddress: MOCK_ACCOUNT.address,
            compensateRelayFee: false,
        };
        expect(sendMessageMock).toHaveBeenCalledWith('estimate_transfer_stake_fee', expect.objectContaining(expected));
        expect(sendMessageMock).toHaveBeenCalledWith('start_transfer_stake', expect.objectContaining(expected));
        useStakeSubmit(params).savePreferences();
        expect(sendMessageMock).toHaveBeenCalledWith('save_staking_preferences', {
            preferences: expect.objectContaining({ compensateRelayFee: true }),
        });
    });

    it('rejects an invalid current relay before both estimate and submit', async () => {
        const params = makeSubmitParams({
            state: makeConfirmSubmitState({ entryIntent: 'transfer', source: netuidSide(1), dest: netuidSide(5) }),
            derived: { ...makeDerived(), relayReady: false },
        });
        await useStakeSubmit(params).handleContinue();
        await useStakeSubmit(params).handleSubmit();
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(params.dispatch).toHaveBeenCalledWith({ type: 'GO_BACK_TO_FORM' });
        expect(params.dispatch).toHaveBeenCalledWith({
            type: 'SET_FORM_ERROR',
            error: i18n.t('staking:picker.selectRelayAccount'),
        });
    });
});
