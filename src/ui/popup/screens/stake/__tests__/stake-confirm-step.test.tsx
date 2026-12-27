// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, waitFor, act, fireEvent } from '@testing-library/preact';
import { truncateMiddle } from '../../../../lib/format';
import { initLanguage } from '../../../../../i18n';
import { KIND, type StakePositionEntry, type VaultAccountPublicInfo } from '../../../../../shared/types';
import { RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../../shared/constants';
import { buildStakeWizardState } from './stake-state-test-utils';
import type { StakingConfirmDetailsGroup } from '../stakingConfirmDetails';
import type { StakeWizardContextValue } from '../StakeWizardContext';
import type { FeeLineItem } from '../../../../components/FeeBreakdown';

const SOURCE_HOTKEY = '5SourceHotkey';
const ACCOUNT: VaultAccountPublicInfo = {
    id: 'roman',
    address: '5Roman',
    label: 'Roman',
    createdAt: '2026-08-04T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const sendMessageMock = vi.fn();
vi.mock('../../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));

let wizard: StakeWizardContextValue;
let detailGroups: StakingConfirmDetailsGroup[] = [];
let warningMessages: string[] = [];

vi.mock('../StakeWizardContext', () => ({
    useStakeWizard: () => wizard,
}));

let headerBack: (() => void) | undefined;
vi.mock('../../../../components/Header', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../components/Header')>();
    return {
        Header: (props: Parameters<typeof actual.Header>[0]) => {
            headerBack = props.onBack;
            return <actual.Header {...props} />;
        },
    };
});
const navigationMock = vi.hoisted(() => ({ canGoBack: { value: true }, pop: vi.fn() }));
vi.mock('../../../../lib/navigate', () => navigationMock);

vi.mock('../../../../components/ui', () => ({
    Badge: ({ children }: { children: preact.ComponentChildren }) => <span>{children}</span>,
    Button: ({ children, fullWidth: _fullWidth, variant: _variant, size: _size, ...props }: any) => (
        <button {...props}>{children}</button>
    ),
    Tooltip: ({ children }: { children: preact.ComponentChildren }) => <>{children}</>,
    OrbitSpinner: () => <span role="status" />,
}));

vi.mock('../../../../components/AuthConfirm', () => ({
    AuthConfirm: ({ disabled }: { disabled?: boolean }) => <input type="password" disabled={disabled} />,
}));
let deviceErrorSheetProps: Record<string, any>[] = [];
vi.mock('../../../../components/DeviceErrorSheet', () => ({
    DeviceErrorSheet: (props: Record<string, any>) => {
        deviceErrorSheetProps.push(props);
        return null;
    },
}));
let feeItems: FeeLineItem[] = [];
vi.mock('../../../../components/FeeBreakdown', () => ({
    InfoLabel: ({ text }: { text: string }) => <>{text}</>,
    FeeBreakdown: ({ items }: { items: FeeLineItem[] }) => {
        feeItems = items;
        return null;
    },
}));
vi.mock('../../../../components/TxProgressInline', () => ({ TxProgressInline: () => null }));
vi.mock('../../../../components/QrSigningFlow', () => ({
    QrSigningFlow: ({ onCancel, onBack }: { onCancel: () => void; onBack: () => void }) => (
        <>
            <button onClick={onCancel}>Cancel QR</button>
            <button onClick={onBack}>Back from QR</button>
        </>
    ),
}));
vi.mock('../../../../components/WarningIndicator', () => ({
    WarningIndicator: ({ messages }: { messages: string[] }) => {
        warningMessages = messages;
        return null;
    },
}));
vi.mock('../../../../components/WizardSteps', () => ({ WizardSteps: () => null }));
let sheetRows: { label: string; value: string }[] = [];
vi.mock('../../../../components/OperationDetailsSheet', () => ({
    OperationDetailsSheet: ({ rows }: { rows: typeof sheetRows }) => {
        sheetRows = rows;
        return null;
    },
}));
vi.mock('../../../../components/icons', () => ({
    ChevronLeftIcon: () => null,
    ArrowDownIcon: () => null,
    ChevronRightIcon: () => null,
    InfoCircleIcon: () => null,
    WarningTriangleIcon: () => null,
}));
vi.mock('../../../../lib/signer-ui', () => ({
    signerButtonVariant: () => 'primary',
    signerButtonIcon: () => null,
}));
vi.mock('../StakingConfirmDetailsSheet', () => ({
    StakingConfirmDetailsSheet: ({ groups }: { groups: StakingConfirmDetailsGroup[] }) => {
        detailGroups = groups;
        return null;
    },
}));

import { AmountInput } from '../AmountInput';
import { StakeConfirmStep } from '../StakeConfirmStep';
import { useStakingQuote } from '../useStakingQuote';
import { getLimitPriceDescriptor } from '../slippage';
import { buildConfirmQuote, orderKey, stakeReducer } from '../stakeReducer';

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    sendMessageMock.mockReset().mockResolvedValue({});
    navigationMock.canGoBack.value = true;
    headerBack = undefined;
    deviceErrorSheetProps = [];
});
afterEach(cleanup);

function position(index: number): StakePositionEntry {
    return {
        netuid: 0,
        hotkey: index === 0 ? SOURCE_HOTKEY : `5SourceHotkey${index}`,
        alphaAmount: 90,
        alphaAmountRao: '90000000000',
        taoValue: 90,
    };
}

const SYMBOLS: Record<number, string> = { 0: 'τ', 7: 'γ', 9: 'δ' };

/** What the form types a limit in, which the review must repeat. */
function limitOf(operation: 'stake' | 'unstake' | 'swap', selectedNetuid: number, destNetuid: number | null) {
    return getLimitPriceDescriptor({
        operation,
        selectedNetuid,
        destNetuid,
        alphaPrices: {},
        selectedTokenSymbol: SYMBOLS[selectedNetuid],
        destTokenSymbol: SYMBOLS[destNetuid ?? 0],
    });
}

function createWizard(positionCount: number): StakeWizardContextValue {
    const positions = Array.from({ length: positionCount }, (_, index) => position(index));
    const allPositionsMode = positionCount > 1;
    const state = buildStakeWizardState({
        source: { kind: 'netuid', netuid: 0 },
        dest: { kind: 'netuid', netuid: 0 },
        entryIntent: 'swap',
        stage: 'confirm',
        senderAccount: ACCOUNT,
        hotkey: allPositionsMode ? '' : SOURCE_HOTKEY,
        amountStr: '90',
        allPositions: true,
        destHotkey: RECOMMENDED_VALIDATOR,
        destValidatorDisplayName: RECOMMENDED_VALIDATOR_LABEL,
        confirmQuote: {
            estimatedOutputRao: '90000000000',
            priceImpact: null,
            destPriceImpact: null,
            limitPriceRao: '0',
            genesisHash: '0x16',
            ...(allPositionsMode && {
                batchEntries: positions.map(({ hotkey, alphaAmountRao }) => ({ hotkey, amountRao: alphaAmountRao })),
            }),
        },
    });

    return {
        state,
        dispatch: vi.fn(),
        data: {
            positions,
            validatorNames: { [SOURCE_HOTKEY]: 'tao.bot' },
            executionSignerBalanceRao: null,
        },
        derived: {
            operation: 'swap',
            selectedNetuid: 0,
            destNetuid: 0,
            allPositionsMode,
            eligibleSourcePositions: positions,
            eligibleAllPositionsCount: positions.length,
            usingMoveStake: true,
            subnetDisplay: () => ({ name: 'Root subnet', tokenSymbol: 'τ', logoUrl: '' }),
            effectiveMevShield: false,
            effectiveRelayActive: false,
            isDeviceAccount: false,
            isLedgerAccount: false,
            usingDeviceRelay: false,
            proxyDelay: 0,
            stakingAccountAddress: null,
            executionSignerAccount: null,
            selectedExecutionRoute: undefined,
            viaProxy: false,
            alphaFeeAvailable: false,
            confirmLimitPrice: '0',
            limitPriceDescriptor: limitOf('swap', 0, 0),
            slippagePercent: 0.1,
            skipAuth: true,
            wizardSteps: [],
            wizardIndex: 0,
            effectiveIsDevice: false,
            effectiveIsLedger: false,
        },
        submit: { handleSubmit: vi.fn() },
        accounts: [ACCOUNT],
        deviceError: '',
        errorCode: null,
        clearDeviceError: vi.fn(),
        txOperation: null,
        showQrFlow: false,
        uosPayloadHex: '',
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
        walletState: { blockTimeSeconds: 12 },
        payloadFetchError: '',
        retryFetchPayload: vi.fn(),
    } as unknown as StakeWizardContextValue;
}

describe('StakeConfirmStep review route', () => {
    it.each([
        { positions: 1, sourceLabel: 'tao.bot' },
        { positions: 2, sourceLabel: 'All positions' },
    ])('renders $sourceLabel to Kusanagi for $positions source position(s)', ({ positions, sourceLabel }) => {
        wizard = createWizard(positions);
        const { container } = render(<StakeConfirmStep />);
        const route = container.querySelector('.stake-review-card__route');

        expect(
            Array.from(route?.querySelectorAll('.stake-review-card__endpoint-label') ?? []).map(
                (element) => element.textContent,
            ),
        ).toEqual([sourceLabel, RECOMMENDED_VALIDATOR_LABEL]);
        expect(
            Array.from(route?.querySelectorAll('.stake-review-card__endpoint-detail') ?? []).map(
                (element) => element.textContent,
            ),
        ).toEqual(['SN0', 'SN0']);
    });

    it.each([
        ['stake', 0],
        ['unstake', 1],
    ] as const)('names free TAO, not a stake on root: %s', (operation, side) => {
        wizard = createWizard(1);
        Object.assign(wizard.derived, { operation, selectedNetuid: 7, destNetuid: null });
        const { container } = render(<StakeConfirmStep />);
        const endpoint = container.querySelectorAll('.stake-review-card__endpoint')[side];
        expect(endpoint.textContent).toBe('Available TAO');
    });

    it('states the positions reviewed, not those the account holds since', () => {
        wizard = createWizard(2);
        wizard.derived.eligibleSourcePositions = [];
        wizard.derived.eligibleAllPositionsCount = 0;
        const { container } = render(<StakeConfirmStep />);
        expect(container.querySelector('.stake-review-card')?.textContent).toContain('180');
        expect(detailGroups.find(({ title }) => title === 'source')?.items[0].value).toBe(
            'All positions (2 positions)',
        );
    });
});

describe('the deposit of an announcement', () => {
    const deposits = () => feeItems.filter(({ type }) => type === 'deposit').map(({ amountRao }) => amountRao);
    const review = (announcementDepositRao?: string, executionSignerBalanceRao: string | null = null) => {
        wizard = createWizard(1);
        Object.assign(wizard.data, { executionSignerBalanceRao });
        Object.assign(wizard.derived, { stakingAccountAddress: '5Real', executionSignerAccount: ACCOUNT });
        const fees = { feeStr: '1000', wrapperFeeStr: '', announcementDepositRao };
        const { confirmQuote } = wizard.state;
        const form = { ...wizard.state, stage: 'form' as const };
        wizard.state = stakeReducer(form, {
            type: 'ENTER_CONFIRM',
            order: orderKey(form),
            confirmQuote: confirmQuote!,
            ...fees,
        });
        return render(<StakeConfirmStep />);
    };

    it('is listed with the fees of a proxy with a delay', () => {
        review('104000000');
        expect(deposits()).toEqual(['104000000']);
    });

    it.each([
        ['the proxy cannot pay it with the fee', '104000999', 'Fee payer balance too low', true],
        ['the proxy can', '104001000', 'Confirm & Send', false],
    ])('decides whether the stake can be signed: %s', (_, balanceRao, label, isRefused) => {
        const { container, rerender } = review('104000000', balanceRao);
        wizard.derived.skipAuth = false;
        wizard.state = { ...wizard.state, password: 'secret' };
        rerender(<StakeConfirmStep />);
        const button = container.querySelector<HTMLButtonElement>('.screen-footer button')!;
        const password = container.querySelector<HTMLInputElement>('input[type=password]')!;
        expect([button.textContent, button.disabled, password.disabled]).toEqual([label, isRefused, isRefused]);
    });

    it('is not listed for an account that signs for itself', () => {
        review();
        expect(feeItems.length).toBeGreaterThan(0);
        expect(deposits()).toEqual([]);
    });
});

describe('StakeConfirmStep units', () => {
    it.each([
        ['stake', 7, null, '90 τ', '0.5 τ/γ'],
        ['unstake', 7, null, '90 γ', '0.5 τ/γ'],
        ['swap', 7, 9, '90 γ', '0.5 δ/γ'],
        ['swap', 7, 0, '90 γ', '0.5 τ/γ'],
        ['swap', 0, 9, '90 τ', '0.5 τ/δ'],
    ] as const)('%s from SN%s to SN%s sells %s at %s', (operation, netuid, destNetuid, sold, limit) => {
        wizard = createWizard(1);
        wizard.state.confirmQuote = { ...wizard.state.confirmQuote!, limitPriceRao: '500000000' };
        wizard.derived = {
            ...wizard.derived,
            operation,
            usingMoveStake: false,
            selectedNetuid: netuid,
            destNetuid,
            confirmLimitPrice: '500000000',
            limitPriceDescriptor: limitOf(operation, netuid, destNetuid),
            subnetDisplay: (id: number | null) => ({ name: '', tokenSymbol: SYMBOLS[id ?? 0], logoUrl: '' }),
        } as typeof wizard.derived;
        render(<StakeConfirmStep />);
        const row = (label: string) => sheetRows.find((r) => r.label === label)?.value;
        expect([row('Amount'), row('Limit Price')]).toEqual([sold, limit]);
        const pricing = detailGroups.find(({ title }) => title === 'pricing')?.items ?? [];
        expect(pricing.find(({ label }) => label === 'Limit Price')?.value).toBe(limit);
    });

    it('shows no tolerance for a limit whose market cannot be read', () => {
        wizard = createWizard(1);
        wizard.derived = {
            ...wizard.derived,
            operation: 'stake',
            usingMoveStake: false,
            selectedNetuid: 7,
            destNetuid: null,
            confirmLimitPrice: '500000000',
            slippagePercent: null,
        } as typeof wizard.derived;
        render(<StakeConfirmStep />);
        const pricing = detailGroups.find(({ title }) => title === 'pricing')?.items ?? [];
        for (const rows of [sheetRows, pricing]) {
            expect(rows.find(({ label }) => label === 'Slippage')?.value).toBe('Not available');
            expect(rows.find(({ label }) => label === 'Limit Price')?.value).toMatch(/^0\.5 /);
        }
    });

    it.each([
        ['another subnet', 9, '0.5 δ/γ'],
        ['its subnet', 7, undefined],
    ])('shows the limit of a move to a validator of %s, where it has one', (_, destNetuid, limit) => {
        wizard = createWizard(1);
        wizard.derived = {
            ...wizard.derived,
            selectedNetuid: 7,
            destNetuid,
            confirmLimitPrice: '500000000',
            limitPriceDescriptor: limitOf('swap', 7, destNetuid),
        } as typeof wizard.derived;
        render(<StakeConfirmStep />);
        expect(sheetRows.find(({ label }) => label === 'Limit Price')?.value).toBe(limit);
        expect(warningMessages).toEqual([]);
    });
});

const OWNER = '5C62Ck4UrFPiBtoCmeSrgF7x9yv9mn38446dhCpsi2mLHiFT';
const DESTINATION = '5C7LYpP2ZH3tpKbvVvwiVe54AapxErdPBbvkYhe6y9ZBkqWt';
const DELEGATE = '5C8etthaGJi5SkQeEDSaK32ABBjkhwDeK9ksQCTLEGM3EH14';
const HOTKEY = '5C9yEy27yLNG5BDMxVwS8RyGBneZB1ouShazFhGZVP8thK5z';

function transferWizard() {
    const value = createWizard(1);
    value.state = { ...value.state, entryIntent: 'transfer', hotkey: HOTKEY, destinationColdkey: DESTINATION };
    value.derived = { ...value.derived, operation: 'transfer', stakingAccountAddress: OWNER, usingMoveStake: false };
    value.accounts = [];
    value.data.validatorNames = { [HOTKEY]: 'Unrelated validator' };
    value.walletState = {
        ...value.walletState,
        network: { rpcEndpoint: 'wss://test', genesisHash: '0xtest' },
    } as typeof value.walletState;
    return value;
}

function endpointLabels(container: Element) {
    return Array.from(container.querySelectorAll('.stake-review-card__endpoint-label')).map((e) => e.textContent);
}

describe('What the network unstakes with a partial sale', () => {
    const REST = 'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.';

    function sale(state: Partial<StakeWizardContextValue['state']> = {}, operation = 'unstake') {
        const value = createWizard(1);
        value.state = { ...value.state, entryIntent: 'unstake', hotkey: HOTKEY, amountStr: '4.7', ...state };
        value.derived = {
            ...value.derived,
            operation,
            usingMoveStake: false,
            stakingAccountAddress: OWNER,
            selectedNetuid: 64,
            confirmLimitPrice: '50000000',
        } as typeof value.derived;
        return value;
    }
    const asked = () => sendMessageMock.mock.calls.filter(([action]) => action === 'get_swept_rests');

    beforeEach(() => {
        sendMessageMock.mockImplementation(async (action: string) =>
            action === 'get_swept_rests' ? [{ netuid: 64, amountRao: '300000000', minimumRao: '20000000' }] : {},
        );
    });

    it('is said in the review, for the account and the sale reviewed', async () => {
        wizard = sale();
        const { container } = render(<StakeConfirmStep />);
        await waitFor(() => expect(container.querySelector('.inline-warning')?.textContent).toBe(REST));
        expect(asked().map(([, payload]) => payload)).toEqual([
            { address: OWNER, hotkey: HOTKEY, netuid: 64, amountRao: '4700000000', limitPriceRao: '50000000' },
        ]);
    });

    it.each<[string, StakeWizardContextValue]>([
        ['a whole stake sold', sale({ unstakeAll: true })],
        [
            'every stake sold',
            sale({
                confirmQuote: {
                    ...createWizard(1).state.confirmQuote!,
                    batchEntries: [{ hotkey: HOTKEY, amountRao: '4700000000' }],
                },
            }),
        ],
        ['a purchase', sale({}, 'stake')],
        ['a swap', sale({}, 'swap')],
        ['a transfer', sale({}, 'transfer')],
    ])('is not asked for %s', async (_, value) => {
        wizard = value;
        const { container } = render(<StakeConfirmStep />);
        await act(async () => {});
        expect(asked()).toEqual([]);
        expect(container.querySelector('.inline-warning')).toBeNull();
    });
});

describe('Transfer coldkey review identities', () => {
    it.each([false, true])('shows owner and recipient SS58, never the validator, while loading=%s', async (loading) => {
        wizard = transferWizard();
        wizard.state.loading = loading;
        const { container } = render(<StakeConfirmStep />);
        expect(endpointLabels(container)).toEqual([truncateMiddle(OWNER, 8, 6), truncateMiddle(DESTINATION, 8, 6)]);
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('get_coldkey_names', { coldkeys: [OWNER, DESTINATION] }),
        );
        expect(container.textContent).not.toContain('Unrelated validator');
    });

    it.each(['proxy', 'act_on_behalf'] as const)('uses resolved coldkey identity, not the %s signer', async (kind) => {
        wizard = transferWizard();
        wizard.state.senderAccount = { ...ACCOUNT, address: DELEGATE, label: 'Delegate' };
        wizard.derived.executionKind = kind;
        wizard.derived.executionSignerAccount = wizard.state.senderAccount;
        wizard.accounts = [wizard.state.senderAccount];
        sendMessageMock.mockResolvedValue({ [OWNER]: 'Owner identity', [DESTINATION]: 'Recipient identity' });
        const { container } = render(<StakeConfirmStep />);
        await waitFor(() => expect(endpointLabels(container)).toEqual(['Owner identity', 'Recipient identity']));
        const endpoints = container.querySelectorAll('.stake-review-card__endpoint');
        expect(endpoints[0].textContent).toContain(truncateMiddle(OWNER, 8, 6));
        expect(endpoints[1].textContent).toContain(truncateMiddle(DESTINATION, 8, 6));
        expect(endpoints[0].textContent).toContain('SN0');
        expect(endpoints[0].textContent).not.toContain('Delegate');
        const items = detailGroups.flatMap((group) => group.items);
        expect(items).toContainEqual(expect.objectContaining({ value: 'Owner identity', copyValue: OWNER }));
        expect(items).toContainEqual(expect.objectContaining({ value: 'Recipient identity', copyValue: DESTINATION }));
    });

    it('prefers local labels by AccountId over chain identities and avoids unnecessary lookups', async () => {
        wizard = transferWizard();
        wizard.accounts = [
            { ...ACCOUNT, address: '12KM5KYi2fBdRoijHVrpPx71buoU5bG8Yq7rVpEG7nrUG6f', label: 'Local owner' },
            { ...ACCOUNT, address: DESTINATION, label: 'Local recipient' },
        ];
        const { container } = render(<StakeConfirmStep />);
        expect(endpointLabels(container)).toEqual(['Local owner', 'Local recipient']);
        await act(async () => {});
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(container.querySelector('.stake-review-card__endpoint')?.textContent).toContain(
            truncateMiddle(OWNER, 8, 6),
        );
    });

    it('falls back to SS58 when identity loading fails', async () => {
        wizard = transferWizard();
        sendMessageMock.mockRejectedValue(new Error('offline'));
        const { container } = render(<StakeConfirmStep />);
        await act(async () => {});
        expect(endpointLabels(container)).toEqual([truncateMiddle(OWNER, 8, 6), truncateMiddle(DESTINATION, 8, 6)]);
    });

    it.each([
        [0, 0],
        [1, 1],
        [1, 2],
        [0, 1],
        [1, 0],
    ])('preserves subnet and amount presentation for SN%i to SN%i', async (source, destination) => {
        wizard = transferWizard();
        wizard.derived.selectedNetuid = source;
        wizard.derived.destNetuid = destination;
        wizard.derived.subnetDisplay = (netuid) => ({
            name: `Subnet ${netuid}`,
            tokenSymbol: netuid === 0 ? 'τ' : 'α',
            logoUrl: '',
        });
        sendMessageMock.mockResolvedValue({ [OWNER]: 'Owner', [DESTINATION]: 'Recipient' });
        const { container } = render(<StakeConfirmStep />);
        await waitFor(() => expect(endpointLabels(container)).toEqual(['Owner', 'Recipient']));
        const endpoints = container.querySelectorAll('.stake-review-card__endpoint');
        expect(endpoints[0].textContent).toContain(`SN${source}`);
        expect(endpoints[1].textContent).toContain(`SN${destination}`);
        const amounts = container.querySelectorAll('.stake-review-card__route-amount-value');
        expect(amounts[0].textContent).toBe(`90 ${source === 0 ? 'τ' : 'α'}`);
        expect(amounts[1].textContent).toBe(`90 ${destination === 0 ? 'τ' : 'α'}`);
    });

    it('uses identities for blank local labels and SS58 for blank identities', async () => {
        wizard = transferWizard();
        wizard.accounts = [{ ...ACCOUNT, address: OWNER, label: '  ' }];
        sendMessageMock.mockResolvedValue({ [OWNER]: ' Owner identity ', [DESTINATION]: '  ' });
        const { container } = render(<StakeConfirmStep />);
        await waitFor(() =>
            expect(endpointLabels(container)).toEqual(['Owner identity', truncateMiddle(DESTINATION, 8, 6)]),
        );
    });

    it('ignores the previous recipient identity after the destination changes', async () => {
        wizard = transferWizard();
        sendMessageMock.mockResolvedValueOnce({ [DESTINATION]: 'Previous recipient' });
        const { container, rerender } = render(<StakeConfirmStep />);
        await waitFor(() => expect(endpointLabels(container)[1]).toBe('Previous recipient'));
        wizard.state.destinationColdkey = DELEGATE;
        sendMessageMock.mockResolvedValue({ [DELEGATE]: 'New recipient' });
        rerender(<StakeConfirmStep />);
        expect(endpointLabels(container)[1]).toBe(truncateMiddle(DELEGATE, 8, 6));
        await waitFor(() => expect(endpointLabels(container)[1]).toBe('New recipient'));
    });

    it('discards identities from an obsolete network request', async () => {
        wizard = transferWizard();
        let resolveOld!: (names: Record<string, string>) => void;
        sendMessageMock.mockReturnValueOnce(
            new Promise((resolve) => {
                resolveOld = resolve;
            }),
        );
        const { container, rerender } = render(<StakeConfirmStep />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(1));
        wizard.walletState.network = { ...wizard.walletState.network, rpcEndpoint: 'wss://other' };
        sendMessageMock.mockResolvedValue({ [OWNER]: 'Current owner' });
        rerender(<StakeConfirmStep />);
        await waitFor(() => expect(endpointLabels(container)[0]).toBe('Current owner'));
        await act(async () => resolveOld({ [OWNER]: 'Old owner' }));
        expect(endpointLabels(container)[0]).toBe('Current owner');
    });
    it('survives 64 owner, recipient and network changes with reversed responses and failures', async () => {
        wizard = transferWizard();
        const pending: {
            resolve: (names: Record<string, string>) => void;
            reject: (error: Error) => void;
            coldkeys: string[];
        }[] = [];
        sendMessageMock.mockImplementation(
            (_action, { coldkeys }) =>
                new Promise((resolve, reject) => {
                    pending.push({ resolve, reject, coldkeys });
                }),
        );
        const { container, rerender } = render(<StakeConfirmStep />);
        await act(async () => {});
        for (let i = 1; i < 64; i++) {
            wizard.derived.stakingAccountAddress = i % 2 ? DELEGATE : OWNER;
            wizard.state.destinationColdkey = i % 2 ? HOTKEY : DESTINATION;
            wizard.walletState.network = { ...wizard.walletState.network, rpcEndpoint: `wss://stress-${i}` };
            rerender(<StakeConfirmStep />);
            await act(async () => {});
        }
        expect(pending).toHaveLength(64);
        for (let i = pending.length - 1; i >= 0; i--) {
            await act(async () => {
                if (i % 3 === 0 && i !== 63) pending[i].reject(new Error('obsolete request failed'));
                else
                    pending[i].resolve(
                        Object.fromEntries(
                            pending[i].coldkeys.map((address, endpoint) => [address, `${i}:${endpoint}`]),
                        ),
                    );
            });
            expect(endpointLabels(container)).toEqual(['63:0', '63:1']);
        }
        expect(wizard.dispatch).not.toHaveBeenCalled();
    });

    it('keeps a newly added local name over an in-flight identity and ignores completion after unmount', async () => {
        wizard = transferWizard();
        let resolveOld!: (names: Record<string, string>) => void;
        sendMessageMock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveOld = resolve;
                }),
        );
        const { container, rerender, unmount } = render(<StakeConfirmStep />);
        await act(async () => {});
        wizard.accounts = [
            { ...ACCOUNT, address: OWNER, label: 'Local owner' },
            { ...ACCOUNT, address: DESTINATION, label: 'Local recipient' },
        ];
        rerender(<StakeConfirmStep />);
        await act(async () => resolveOld({ [OWNER]: 'Chain owner', [DESTINATION]: 'Chain recipient' }));
        expect(endpointLabels(container)).toEqual(['Local owner', 'Local recipient']);
        wizard.accounts = [];
        rerender(<StakeConfirmStep />);
        await act(async () => {});
        unmount();
        await act(async () => resolveOld({ [OWNER]: 'Late identity' }));
        expect(wizard.dispatch).not.toHaveBeenCalled();
    });

    it('renders hostile identity text literally and leaves the transfer state and submit callback intact', async () => {
        wizard = transferWizard();
        const originalState = structuredClone(wizard.state);
        const name = '<img src=x onerror=alert(1)>';
        sendMessageMock.mockResolvedValue({ [OWNER]: name, [DESTINATION]: 'X'.repeat(4096) });
        const { container } = render(<StakeConfirmStep />);
        await waitFor(() => expect(endpointLabels(container)[0]).toBe(name));
        expect(container.querySelector('.stake-review-card__endpoint img')).toBeNull();
        expect(wizard.state).toEqual(originalState);
        fireEvent.click(
            Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Confirm & Send')!,
        );
        expect(wizard.submit.handleSubmit).toHaveBeenCalledExactlyOnceWith();
        expect(wizard.dispatch).not.toHaveBeenCalled();
    });
});

describe('Transfer announcement signing presentation', () => {
    it.each(
        [false, true].flatMap((ledger) =>
            [0, 5].flatMap((delay) => [false, true].map((mevShield) => ({ ledger, delay, mevShield }))),
        ),
    )(
        'keeps P12 label and warnings aligned for ledger=$ledger, delay=$delay, MEV=$mevShield',
        ({ ledger, delay, mevShield }) => {
            wizard = transferWizard();
            wizard.derived = {
                ...wizard.derived,
                selectedNetuid: 1,
                destNetuid: 2,
                isDeviceAccount: true,
                isLedgerAccount: ledger,
                proxyDelay: delay,
                effectiveMevShield: mevShield,
                needsWrapperSign: delay === 0 && mevShield,
            };
            const before = structuredClone(wizard.state);
            const view = render(<StakeConfirmStep />);
            const label =
                delay === 0 && mevShield ? `Sign with ${ledger ? 'Ledger' : 'Vault'} (2 steps)` : 'Confirm & Sign';
            fireEvent.click(view.getByRole('button', { name: label }));
            expect(wizard.submit.handleSubmit).toHaveBeenCalledExactlyOnceWith();
            expect(warningMessages.some((message) => message.includes('MEV Shield requires 2'))).toBe(
                delay === 0 && mevShield,
            );
            expect(
                warningMessages.some((message) => message.includes('will be announced, not executed immediately')),
            ).toBe(delay > 0);
            expect(wizard.state).toEqual(before);
        },
    );

    it('retains the device relay warning without a same-signer two-step hint', () => {
        wizard = transferWizard();
        wizard.derived = {
            ...wizard.derived,
            effectiveMevShield: true,
            effectiveRelayActive: true,
            isDeviceAccount: true,
            usingDeviceRelay: true,
            needsWrapperSign: true,
        };
        const view = render(<StakeConfirmStep />);
        expect(view.getByRole('button', { name: 'Confirm & Sign' })).toBeTruthy();
        expect(warningMessages.join(' ')).toContain('Relay account requires device confirmation after main signing');
        expect(warningMessages.join(' ')).not.toContain('MEV Shield requires 2');
    });
});

describe('Transfer review amount precision', () => {
    it('renders the amount accepted by the real input after a ten-digit paste', () => {
        wizard = transferWizard();
        const form = render(
            <AmountInput
                value=""
                inputLabel="Source amount"
                tokenSymbol="TAO"
                onInput={(amount) => {
                    wizard.state.amountStr = amount;
                }}
            />,
        );
        const input = form.getByRole('textbox') as HTMLInputElement;
        fireEvent.input(input, { target: { value: '1.1234567891' } });
        expect(input.value).toBe('1.123456789');
        expect(wizard.state.amountStr).toBe(input.value);
        form.unmount();
        const { container } = render(<StakeConfirmStep />);
        expect(container.querySelector('.stake-review-card__route-amount-value')?.textContent).toContain('1.123456789');
    });
});

describe('Transfer reverse quote review snapshot', () => {
    const POOL = { price: 1, priceAfter: 1, feeRate: 33, taoReserveRao: '1000', alphaReserveRao: '1000' };

    it.each([
        [1, 2, '1.44', '8000000000'],
        [0, 2, '1.44', '8000000000'],
        [1, 0, '1.8', '9000000000'],
    ] as const)(
        'retains the simulated %s -> %s output after the live quote changes',
        async (source, dest, output, refreshedOutput) => {
            vi.useFakeTimers();
            try {
                sendMessageMock.mockImplementation((type, payload) => {
                    if (type === 'get_coldkey_names') return Promise.resolve({ names: {} });
                    if (type === 'simulate_swap')
                        return Promise.resolve(
                            payload.direction === 'alpha_to_tao'
                                ? { ...POOL, taoAmountRao: '1800000000', alphaAmountRao: '2000000000' }
                                : { ...POOL, taoAmountRao: '1800000000', alphaAmountRao: '1440000000' },
                        );
                    return Promise.resolve({});
                });
                const initialProps = {
                    operation: 'transfer' as const,
                    selectedNetuid: source,
                    destNetuid: dest,
                    amountStr: '',
                    outputAmountStr: '2',
                    lastEditedField: 'output' as const,
                    alphaPrices: { '1': 1, '2': 1 },
                    slippagePercent: 0.1,
                };
                const hook = renderHook((props) => useStakingQuote(props), { initialProps });
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(400);
                });
                expect(hook.result.current.isCurrent).toBe(true);
                wizard = transferWizard();
                wizard.state.source = { kind: 'netuid', netuid: source };
                wizard.state.dest = { kind: 'netuid', netuid: dest };
                wizard.derived.selectedNetuid = source;
                wizard.derived.destNetuid = dest;
                wizard.state.amountStr = '2';
                wizard.state.confirmQuote = buildConfirmQuote(hook.result.current, '0', '0x16');
                const snapshot = wizard.state.confirmQuote;
                const view = render(<StakeConfirmStep />);
                const amounts = () =>
                    Array.from(view.container.querySelectorAll('.stake-review-card__route-amount-value')).map(
                        (el) => el.textContent,
                    );
                expect(amounts()).toEqual(['2 τ', `${output} τ`]);
                sendMessageMock.mockImplementation((type) =>
                    Promise.resolve(
                        type === 'simulate_swap'
                            ? { taoAmountRao: '9000000000', alphaAmountRao: '8000000000' }
                            : { names: {} },
                    ),
                );
                hook.rerender({ ...initialProps, outputAmountStr: '10' });
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(400);
                });
                expect(hook.result.current.estimatedOutputRao).toBe(refreshedOutput);
                view.rerender(<StakeConfirmStep />);
                expect(wizard.state.confirmQuote).toBe(snapshot);
                expect(amounts()).toEqual(['2 τ', `${output} τ`]);
            } finally {
                cleanup();
                vi.useRealTimers();
            }
        },
    );
});

describe('Stake confirmation Back lock', () => {
    function mountTransfer(loading: boolean, operationId: string | null = null) {
        wizard = transferWizard();
        wizard.state = { ...wizard.state, loading, activeOperationId: operationId, password: 'pw' };
        wizard.dispatch = vi.fn((action) => {
            wizard.state = stakeReducer(wizard.state, action);
        });
        return render(<StakeConfirmStep />);
    }

    it.each([null, 'pending-transfer'])('blocks Header Back before and after operation creation: %s', (operationId) => {
        const { container } = mountTransfer(true, operationId);
        const before = wizard.state;
        expect(container.querySelector('button[aria-label="Go back"]')).toBeNull();
        const footer = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Back')!;
        expect(footer.disabled).toBe(true);
        expect(headerBack).toBeTypeOf('function');
        act(() => headerBack!());
        act(() => footer.click());
        expect(wizard.dispatch).not.toHaveBeenCalled();
        expect(wizard.state).toBe(before);
        expect(wizard.submit.handleSubmit).not.toHaveBeenCalled();
    });

    it.each([null, 'failed-transfer'])('preserves idle Back with retained operation ID %s', (operationId) => {
        const { container } = mountTransfer(false, operationId);
        fireEvent.click(container.querySelector('button[aria-label="Go back"]')!);
        expect(wizard.state).toMatchObject({
            stage: 'form',
            loading: false,
            activeOperationId: operationId,
            confirmQuote: null,
            password: '',
        });
        expect(wizard.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'GO_BACK_TO_FORM' });
    });

    it.each([false, true])('keeps Header Back absent without navigation history, loading=%s', (loading) => {
        navigationMock.canGoBack.value = false;
        const { container } = mountTransfer(loading);
        expect(container.querySelector('button[aria-label="Go back"]')).toBeNull();
    });

    it('restores idle Back after a failed signing attempt across repeated attempts', () => {
        const { container, rerender } = mountTransfer(false);
        for (let i = 0; i < 16; i++) {
            act(() => wizard.dispatch({ type: 'SET_LOADING', loading: true }));
            rerender(<StakeConfirmStep />);
            expect(container.querySelector('button[aria-label="Go back"]')).toBeNull();
            act(() => headerBack!());
            expect(wizard.state.stage).toBe('confirm');
            act(() => wizard.dispatch({ type: 'SET_LOADING', loading: false }));
            rerender(<StakeConfirmStep />);
            expect(container.querySelector('button[aria-label="Go back"]')).not.toBeNull();
        }
        fireEvent.click(container.querySelector('button[aria-label="Go back"]')!);
        expect(wizard.state.stage).toBe('form');
    });

    it.each(['Cancel QR', 'Back from QR'])(
        'preserves the dedicated %s action while Header Back is locked',
        (button) => {
            const { container, rerender, getByRole } = mountTransfer(true, 'qr-transfer');
            wizard.showQrFlow = true;
            wizard.uosPayloadHex = '0x1234';
            rerender(<StakeConfirmStep />);
            expect(container.querySelector('button[aria-label="Go back"]')).toBeNull();
            fireEvent.click(getByRole('button', { name: button }));
            expect(wizard.dismissQrFlow).toHaveBeenCalledOnce();
            expect(wizard.state).toMatchObject({
                activeOperationId: null,
                loading: false,
                stage: button === 'Cancel QR' ? 'confirm' : 'form',
            });
        },
    );

    it.each(['stake', 'unstake', 'swap'] as const)('keeps the review of a %s up while it runs', (operation) => {
        wizard = createWizard(1);
        wizard.state = { ...wizard.state, entryIntent: operation, loading: true };
        wizard.derived = { ...wizard.derived, operation };
        const { container, rerender } = render(<StakeConfirmStep />);
        const back = () => container.querySelector('button[aria-label="Go back"]');
        expect(back()).toBeNull();
        act(() => headerBack!());
        expect(wizard.dispatch).not.toHaveBeenCalled();
        wizard.state = { ...wizard.state, loading: false };
        rerender(<StakeConfirmStep />);
        fireEvent.click(back()!);
        expect(wizard.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'GO_BACK_TO_FORM' });
    });
});

describe('the outcome of an order', () => {
    it.each(['transfer', 'stake', 'unstake', 'swap'] as const)(
        'hands the record of a %s to the sheet that says whether it can be tried again',
        (operation) => {
            wizard = createWizard(1);
            wizard.derived.operation = operation;
            wizard.deviceError = 'The transaction outcome is unknown.';
            wizard.txOperation = {
                phase: 'error',
                dispatchOutcome: 'unknown',
            } as StakeWizardContextValue['txOperation'];
            render(<StakeConfirmStep />);
            const sheet = deviceErrorSheetProps.find((props) => props.error === wizard.deviceError)!;
            expect(sheet.txOperation).toBe(wizard.txOperation);
            sheet.onDismiss();
            expect(wizard.clearDeviceError).toHaveBeenCalledTimes(1);
            expect(wizard.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'GO_BACK_TO_FORM' });
            expect(wizard.submit.handleSubmit).not.toHaveBeenCalled();
        },
    );

    it.each(['transfer', 'stake', 'unstake', 'swap'] as const)(
        'retains the existing retry sheet for ordinary %s failures',
        (operation) => {
            wizard = createWizard(1);
            wizard.derived.operation = operation;
            wizard.deviceError = 'staking:error.transferAmountTooLow';
            render(<StakeConfirmStep />);
            const sheet = deviceErrorSheetProps.find((props) => props.error === wizard.deviceError)!;
            expect(sheet.dismissOnly).toBeFalsy();
            expect(sheet.fallbackTitle).toBe('Staking failed');
            sheet.onRetry();
            expect(wizard.clearDeviceError).toHaveBeenCalledTimes(1);
            expect(wizard.dispatch).not.toHaveBeenCalled();
            expect(wizard.submit.handleSubmit).not.toHaveBeenCalled();
        },
    );
});
