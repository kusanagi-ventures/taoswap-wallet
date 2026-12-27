// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { KIND, type PopupState, type RootClaim, type VaultAccountPublicInfo } from '../../../../shared/types';

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn(), pop: vi.fn(), push: vi.fn(), swap: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: mocks.sendMessage }));
vi.mock('../../../lib/navigate', () => ({ ...mocks, canGoBack: { value: true } }));

import { i18n, initLanguage } from '../../../../i18n';
import {
    activeAccount,
    newOperationCallData,
    newOperationPrefilledType,
    newOperationPureProxy,
    newOperationRegularProxy,
    selectAccount,
    updateState,
    walletState,
} from '../../../lib/store';
import { truncateMiddle } from '../../../lib/format';
import { ClaimRoot } from '../ClaimRoot';

const OWNER = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const LARGE = '5E2LP6EnZ54m3wS8s1yPvD5c3xo71kQroBw7aUVK32TKeZ5u';
const SMALL = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
const DUST = '5HK5tp6t2S59DywmHRWPBVJeJ86T61KjurYqeooqj8sREpeN';
const FEE = '7534512';

const account = (address: string, kind: string) =>
    ({
        id: address,
        label: `Label ${address.slice(0, 4)}`,
        address,
        createdAt: '',
        signer: { kind },
    }) as VaultAccountPublicInfo;
const claim = (
    hotkey: string,
    name: string,
    claimableRao: string,
    accruedRao = claimableRao,
    forfeitedRao = '0',
): RootClaim => ({
    hotkey,
    name,
    accruedRao,
    claimableRao,
    forfeitedRao,
    callDataHex: `0x0794${hotkey.slice(0, 4)}`,
});
const CLAIMS = [
    claim(LARGE, 'tao.bot', '163900000'),
    claim(SMALL, 'Datura', '6890997', '9819403', '2928406'),
    claim(DUST, '', '0', '2175764'),
];

const direct = {
    directExecution: { available: true, unavailableReason: null },
    proxyExecution: { routes: [] },
    accountCandidates: [],
};
const route = (delay: number) => ({
    id: `route-${delay}`,
    rank: delay,
    canExecute: true,
    stakingAccountAddress: OWNER,
    executionSignerAddress: DELEGATE,
    realPaysFee: false,
    proxyType: 'Staking',
    primaryAddress: DELEGATE,
    primaryLabel: `Delegate ${delay}`,
    badgeText: 'Staking',
    badgeVariant: 'proxy',
    tooltip: '',
    delay,
});

/** As `sendMessage` throws it: the sentence is the message, its key is beside it. */
const refusedFor = (i18nKey: string) => Object.assign(new Error(i18n.t(i18nKey)), { i18nKey });

let answers: Record<string, unknown>;
const askedOf = (action: string) =>
    mocks.sendMessage.mock.calls.filter(([name]) => name === action).map(([, sent]) => sent);

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    updateState({
        ...walletState.value,
        hasVault: true,
        isLocked: false,
        accounts: [account(OWNER, KIND.software)],
        proxyRelationships: [],
    } as PopupState);
    selectAccount(OWNER);
    answers = {
        get_root_claims: CLAIMS,
        get_staking_execution_model: direct,
        estimate_claim_root_fee: { estimatedFeeRao: FEE, callJson: {} },
        get_account_balances: { [OWNER]: '585800000', [DELEGATE]: '585800000' },
        start_claim_root: { operationId: 'op' },
        get_tx_operation_status: { operationId: 'op', phase: 'done', txHash: '0xabc', blockHash: '0xdef' },
        get_portfolio: null,
    };
    mocks.sendMessage.mockImplementation(async (action: string) => {
        const answer = answers[action];
        if (answer instanceof Error) throw answer;
        return answer;
    });
});

afterEach(cleanup);

const rowOf = (name: string) => screen.getByText(name).closest('.list-row, [data-surface="row"]')!;
const claimButton = () =>
    screen
        .getAllByRole('button', { name: 'Claim' })
        .find((button) => button.closest('.screen-footer')) as HTMLButtonElement;

async function openReview(name = 'tao.bot') {
    render(<ClaimRoot />);
    await waitFor(() => expect(screen.getByText(name)).toBeTruthy());
    fireEvent.click(screen.getByText(name));
    await waitFor(() => expect(screen.getByText('Added to your root stake')).toBeTruthy());
}

async function signWith(password: string) {
    fireEvent.input(document.querySelector('input[type="password"]')!, { target: { value: password } });
    await waitFor(() => expect(claimButton().disabled).toBe(false));
    fireEvent.click(claimButton());
}

describe('ClaimRoot', () => {
    it('lists what each validator would pay, and says which claims are not worth it', async () => {
        render(<ClaimRoot />);
        await waitFor(() => expect(rowOf('Datura').textContent).toContain('Costs more than it pays for now'));
        expect(rowOf('tao.bot').textContent).toBe('tao.bot0.1639 τ');
        expect(rowOf('Datura').textContent).toContain('0.0069 τ');
        // Under the chain's minimum: its worth is shown, and nothing to press.
        const dust = rowOf(truncateMiddle(DUST, 8, 6));
        expect(dust.textContent).toContain('Too little to claim yet0.0022 τ');
        expect(dust.tagName).not.toBe('BUTTON');
    });

    it('claims with the password of an account that signs by itself', async () => {
        await openReview();
        expect(
            screen.getByText(/A claim uses up all your shares in this validator's basket, those you bought included/),
        ).toBeTruthy();
        await waitFor(() => expect(screen.getByText(/0\.007534512/)).toBeTruthy());
        expect(claimButton().disabled).toBe(true);
        await signWith('secret');
        await waitFor(() => expect(screen.getByText('Dividends claimed')).toBeTruthy());
        expect(askedOf('start_claim_root')).toEqual([
            {
                fromAddress: OWNER,
                selectedExecutionRouteId: undefined,
                hotkey: LARGE,
                reviewedRao: '163900000',
                genesisHash: walletState.value.network.genesisHash,
                password: 'secret',
                passkeyPrfOutput: undefined,
            },
        ]);

        // Another validator still pays: the list is read again.
        fireEvent.click(screen.getByText('Done'));
        await waitFor(() => expect(askedOf('get_root_claims')).toHaveLength(2));
        expect(mocks.pop).not.toHaveBeenCalled();
    });

    it('leaves once the only claim is made', async () => {
        answers.get_root_claims = [CLAIMS[0], CLAIMS[2]];
        await openReview();
        await signWith('secret');
        await waitFor(() => expect(screen.getByText('Dividends claimed')).toBeTruthy());
        fireEvent.click(screen.getByText('Done'));
        expect(mocks.pop).toHaveBeenCalledOnce();
    });

    it('does not sign without the free TAO of the fee', async () => {
        answers.get_account_balances = { [OWNER]: '7534511' };
        await openReview();
        await waitFor(() => expect(screen.getByText('The fee needs 0.007534512 TAO free.')).toBeTruthy());
        fireEvent.input(document.querySelector('input[type="password"]')!, { target: { value: 'secret' } });
        expect(claimButton().disabled).toBe(true);
    });

    it('does not sign while its fee is unknown', async () => {
        answers.estimate_claim_root_fee = new Error('timeout');
        await openReview();
        await waitFor(() => expect(screen.getByText('Fee estimation failed.')).toBeTruthy());
        fireEvent.input(document.querySelector('input[type="password"]')!, { target: { value: 'secret' } });
        expect(claimButton().disabled).toBe(true);
    });

    it('warns of a claim that costs more than it pays, and lets it through', async () => {
        await openReview('Datura');
        await waitFor(() => expect(screen.getByText('Costs more than it pays for now')).toBeTruthy());
        expect(screen.getByText(/About 0\.0029 TAO stays with the basket's other holders/)).toBeTruthy();
        await signWith('secret');
        await waitFor(() => expect(askedOf('start_claim_root')).toHaveLength(1));
    });

    it('says why the chain refused it, and can be tried again', async () => {
        answers.get_tx_operation_status = { operationId: 'op', phase: 'error', error: 'staking:claim.settling' };
        await openReview();
        await signWith('secret');
        await waitFor(() => expect(screen.getByText('Claim failed')).toBeTruthy());
        expect(screen.getByText(/still settling this validator's dividends/)).toBeTruthy();
        fireEvent.click(screen.getByText('Try Again'));
        await waitFor(() => expect(claimButton().disabled).toBe(false));
    });

    it('leaves the review of an account that is no longer the active one', async () => {
        await openReview();
        updateState({ ...walletState.value, accounts: [account(DELEGATE, KIND.software)] });
        await waitFor(() => expect(askedOf('get_root_claims').at(-1)).toEqual({ address: DELEGATE }));
        await waitFor(() => expect(rowOf('tao.bot')).toBeTruthy());
        expect(screen.queryByText('Added to your root stake')).toBeNull();
    });

    it('reads the list again once back from a claim whose amount fell', async () => {
        answers.start_claim_root = refusedFor('staking:claim.fell');
        await openReview();
        await signWith('secret');
        await waitFor(() => expect(screen.getByText(/pays less than the amount you reviewed/)).toBeTruthy());
        expect(screen.queryByText('Try Again')).toBeNull();
        answers.get_root_claims = [claim(LARGE, 'tao.bot', '100000000')];
        fireEvent.click(screen.getAllByText('Back').at(-1)!);
        await waitFor(() => expect(rowOf('tao.bot').textContent).toBe('tao.bot0.1000 τ'));
    });

    const watchedThrough = (...routes: object[]) => {
        updateState({
            ...walletState.value,
            accounts: [account(OWNER, KIND.watch_only), account(DELEGATE, KIND.software)],
        } as PopupState);
        answers.get_staking_execution_model = {
            ...direct,
            directExecution: { available: false },
            proxyExecution: { routes },
        };
    };

    it('signs with a proxy, whose fee payer and delay are said, and lets one pick another', async () => {
        watchedThrough(route(100), route(0));
        await openReview();
        expect(askedOf('estimate_claim_root_fee').at(-1)).toMatchObject({
            fromAddress: DELEGATE,
            selectedExecutionRouteId: 'route-0',
        });
        expect(askedOf('get_account_balances').at(-1)).toEqual({ addresses: [DELEGATE] });

        fireEvent.click(screen.getByText(`Label ${DELEGATE.slice(0, 4)}`));
        await waitFor(() => expect(screen.getByText('Delegate 100')).toBeTruthy());
        fireEvent.click(screen.getByText('Delegate 100'));
        await waitFor(() => expect(screen.getByText(/100-block delay/)).toBeTruthy());
        await signWith('secret');
        await waitFor(() => expect(screen.getByText('Claim announced')).toBeTruthy());
        expect(askedOf('start_claim_root')[0]).toMatchObject({
            fromAddress: DELEGATE,
            selectedExecutionRouteId: 'route-100',
        });
    });

    it('weighs a claim that a proxy announces against both of its fees', async () => {
        watchedThrough(route(100));
        answers.get_root_claims = [claim(LARGE, 'tao.bot', '7650000')];
        answers.estimate_claim_root_fee = { estimatedFeeRao: '100000', executionFeeRao: '7600000', callJson: {} };
        render(<ClaimRoot />);
        await waitFor(() => expect(rowOf('tao.bot').textContent).toContain('Costs more than it pays for now'));
        fireEvent.click(screen.getByText('tao.bot'));
        await waitFor(() => expect(screen.getByText('Fee to execute it later')).toBeTruthy());
        expect(screen.getByText(/Costs more than it pays for now/)).toBeTruthy();
        expect(screen.getByText('0.0077 TAO')).toBeTruthy();
    });

    it('keeps the proxy it is signed with until it ends', async () => {
        watchedThrough(route(100), route(0));
        answers.get_tx_operation_status = { operationId: 'op', phase: 'signing' };
        await openReview();
        fireEvent.click(screen.getByText(`Label ${DELEGATE.slice(0, 4)}`));
        await waitFor(() => expect(screen.getByText('Delegate 100')).toBeTruthy());
        const arrows = screen.queryAllByLabelText('Go back').length;
        await signWith('secret');
        await waitFor(() => expect(askedOf('start_claim_root')).toHaveLength(1));
        await waitFor(() => expect(screen.queryByText('Delegate 100')).toBeNull());
        expect(screen.queryAllByLabelText('Go back')).toHaveLength(arrows - 1);
        fireEvent.click(screen.getByText(`Label ${DELEGATE.slice(0, 4)}`));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(screen.queryByText('Delegate 100')).toBeNull();

        // Gone from the wallet meanwhile, it is still the one that the claim went through.
        answers.get_staking_execution_model = {
            ...(answers.get_staking_execution_model as object),
            proxyExecution: { routes: [route(100)] },
        };
        answers.get_tx_operation_status = { operationId: 'op', phase: 'done', txHash: '0xabc', blockHash: '0xdef' };
        updateState({ ...walletState.value, proxyRelationships: [{ id: 'route-100' }] } as PopupState);
        await waitFor(() => expect(screen.getByText('Dividends claimed')).toBeTruthy());
    });

    it('follows who pays the fee of a proxy while its claim is under review', async () => {
        watchedThrough(route(0));
        await openReview();
        expect(askedOf('get_account_balances').at(-1)).toEqual({ addresses: [DELEGATE] });
        watchedThrough({ ...route(0), realPaysFee: true });
        updateState({ ...walletState.value, proxyRelationships: [{ id: 'route-0', realPaysFee: true }] } as PopupState);
        await waitFor(() => expect(askedOf('get_account_balances').at(-1)).toEqual({ addresses: [OWNER] }));
    });

    it.each([
        ['direct_multisig', null, null],
        ['pure_proxy_owned_by_multisig', OWNER, null],
        ['proxy_owned_by_multisig', null, OWNER],
    ])('hands the call to the multisig: %s', async (redirectKind, pureProxy, regularProxy) => {
        const multisig = redirectKind === 'direct_multisig' ? OWNER : DELEGATE;
        updateState({
            ...walletState.value,
            accounts: [account(OWNER, KIND.pure_proxy), account(DELEGATE, KIND.multisig)],
        } as PopupState);
        answers.get_staking_execution_model = {
            selectedAccountAddress: OWNER,
            directExecution: { available: false },
            proxyExecution: { routes: [] },
            accountCandidates: [
                {
                    account: account(OWNER, KIND.multisig),
                    status: 'multisig_redirect',
                    multisigAddress: multisig,
                    redirectKind,
                },
            ],
        };
        render(<ClaimRoot />);
        await waitFor(() => expect(screen.getByText('Datura')).toBeTruthy());
        fireEvent.click(screen.getByText('Datura'));
        await waitFor(() => expect(screen.getByText('Create operation')).toBeTruthy());
        expect(screen.getByText(/uses up all your shares .* About 0\.0029 TAO stays with/)).toBeTruthy();
        fireEvent.click(screen.getByText('Create operation'));
        expect(newOperationPrefilledType.value).toBe('raw');
        expect(newOperationCallData.value).toBe(CLAIMS[1].callDataHex);
        expect(newOperationPureProxy.value).toBe(pureProxy);
        expect(newOperationRegularProxy.value).toBe(regularProxy);
        expect(activeAccount.value?.address).toBe(multisig);
        expect(mocks.swap).toHaveBeenCalledWith('multisig-details');
        expect(mocks.push).toHaveBeenCalledWith('multisig-initiate');
        expect(askedOf('estimate_claim_root_fee')).toEqual([]);
    });

    it('shows a watched account what it has, and no claim', async () => {
        answers.get_staking_execution_model = {
            selectedAccountAddress: OWNER,
            directExecution: { available: false },
            proxyExecution: { routes: [] },
            accountCandidates: [{ account: account(OWNER, KIND.watch_only), status: 'disabled' }],
        };
        render(<ClaimRoot />);
        await waitFor(() => expect(screen.getByText('Watch-only accounts cannot sign transactions.')).toBeTruthy());
        expect(rowOf('tao.bot').tagName).not.toBe('BUTTON');
    });

    it('says a failed reading, which is not an empty list, and reads again', async () => {
        answers.get_root_claims = new Error('timeout');
        render(<ClaimRoot />);
        await waitFor(() => expect(screen.getByText('Failed to load your dividends')).toBeTruthy());
        answers.get_root_claims = [];
        fireEvent.click(screen.getByText('Retry'));
        await waitFor(() => expect(screen.getByText('No root dividends yet')).toBeTruthy());
    });
});
