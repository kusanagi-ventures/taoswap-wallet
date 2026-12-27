/**
 * Adding a proxy type to a pure proxy: who pays, and what they must hold for it.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { options } from 'preact';
import { signal } from '@preact/signals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { initLanguage } from '../../../../i18n';
import { push, replaceStack, screenStack } from '../../../lib/navigate';
import { selectedProxyDetailId, walletState } from '../../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: sendMessageMock }));
const DONE = { phase: 'done', txHash: '0xdead', blockHash: '0xbeef' };
const isOver = signal(true);
vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: ({ operationId }: { operationId?: string }) => ({
        status: operationId && isOver.value ? DONE : null,
    }),
}));

import { PureProxyAddType } from '../PureProxyAddType';

const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const CONTROLLER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const SIGNATORY = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const OTHER_SIGNATORY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const account = (address: string, label: string, signer: VaultAccountPublicInfo['signer']): VaultAccountPublicInfo => ({
    id: address,
    label,
    address,
    createdAt: '2026-01-01T00:00:00.000Z',
    signer,
});

async function chooseType(
    controller: VaultAccountPublicInfo['signer'],
    {
        delay = 0,
        balances,
        estimate,
    }: { delay?: number; balances: Record<string, string | null>; estimate: object | null },
): Promise<void> {
    const relation: ProxyRelationship = {
        id: 'rel',
        kind: KIND.pure_proxy,
        realAddress: PURE,
        delegateAddress: CONTROLLER,
        proxyType: 'Any',
        delay,
        createdAt: '2026-01-01T00:00:00.000Z',
        realPaysFee: false,
        verified: true,
    };
    walletState.value = {
        ...makePopupState(),
        accounts: [
            account(PURE, 'Pure', { kind: KIND.pure_proxy }),
            account(CONTROLLER, 'Controller', controller),
            account(SIGNATORY, 'Alice', { kind: KIND.software }),
        ],
        proxyRelationships: [relation],
    };
    selectedProxyDetailId.value = PURE;
    sendMessageMock.mockImplementation(async (action: string, payload?: { addresses?: string[] }) => {
        if (action === 'get_proxy_types')
            return ['Staking', 'Transfer'].map((name, index) => ({ name, index, deprecated: false }));
        if (action === 'get_account_balances')
            return Object.fromEntries(
                payload!.addresses!.map((address) => [address, address in balances ? balances[address] : '10000']),
            );
        if (action === 'estimate_proxy_fee' || action === 'estimate_multisig_fee') {
            if (!estimate) throw new Error('no answer');
            return { estimatedFeeRao: '100', depositRao: '33', ...estimate };
        }
        if (/^(start_multisig_operation|add_proxy_type_to_pure_proxy)$/.test(action)) return { operationId: 'op' };
        return walletState.value;
    });
    render(<PureProxyAddType />);
    await vi.waitFor(() => expect(sendMessageMock.mock.calls.some(([action]) => /estimate/.test(action))).toBe(true));
}

beforeAll(async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await initLanguage();
});
beforeEach(() => sendMessageMock.mockReset());
afterEach(cleanup);

describe('PureProxyAddType payer', () => {
    const TOO_LITTLE = 'Controller has insufficient balance for transaction fees.';

    it.each([
        ['1099', true],
        ['1100', false],
    ])('a controller that waits a delay holds the deposit of its announcement too: %s', async (balance, isShort) => {
        await chooseType(
            { kind: KIND.software },
            { delay: 5, balances: { [CONTROLLER]: balance }, estimate: { announcementDepositRao: '1000' } },
        );
        if (isShort) expect(await screen.findByText(TOO_LITTLE)).toBeDefined();
        else {
            await screen.findByText('Deposit (announcement)');
            expect(screen.queryByText(TOO_LITTLE)).toBeNull();
        }
    });

    it('a signatory pays for a multisig, whatever the multisig holds', async () => {
        const signer = { kind: KIND.multisig, threshold: 2, signatories: [SIGNATORY, OTHER_SIGNATORY] };
        await chooseType(signer, { balances: { [CONTROLLER]: '0' }, estimate: { multisigDepositRao: '1500' } });
        await screen.findByText('Deposit (multisig)');
        expect(screen.queryByText(/insufficient/i)).toBeNull();
        cleanup();

        await chooseType(signer, { balances: { [SIGNATORY]: '1599' }, estimate: { multisigDepositRao: '1500' } });
        expect(await screen.findByText(/^Signatory has .* TAO/)).toBeDefined();
    });

    it('calls no balance insufficient that could not be read', async () => {
        await chooseType({ kind: KIND.software }, { balances: { [CONTROLLER]: null, [PURE]: null }, estimate: {} });
        await screen.findByText('Transaction fee');
        expect(screen.queryByText(/insufficient/i)).toBeNull();
        expect(screen.queryByText('0 TAO')).toBeNull();
    });
});

describe('PureProxyAddType signature', () => {
    const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Sign & Submit' });
    const LEDGER = { kind: KIND.ledger } as VaultAccountPublicInfo['signer'];

    it('waits for the fee', async () => {
        await chooseType(LEDGER, { balances: {}, estimate: null });
        await Promise.resolve();
        expect(submit().disabled).toBe(true);
        cleanup();
        sendMessageMock.mockClear();

        await chooseType(LEDGER, { balances: {}, estimate: {} });
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
    });

    it('drops the fee of the former call as soon as the call changes', async () => {
        await chooseType(LEDGER, { balances: {}, estimate: {} });
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
        sendMessageMock.mockImplementation((action?: string) =>
            action?.startsWith('estimate') ? new Promise(() => {}) : Promise.resolve({}),
        );
        fireEvent.input(screen.getByDisplayValue('0'), { target: { value: '7' } });
        await vi.waitFor(() => expect(submit().disabled).toBe(true));
        expect(screen.queryByText('Transaction fee')).toBeNull();
    });

    it('rests while the delay is empty', async () => {
        await chooseType(LEDGER, { balances: {}, estimate: {} });
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
        const renders = vi.fn();
        const { diffed } = options;
        options.diffed = (vnode) => {
            renders();
            diffed?.(vnode);
        };
        fireEvent.input(screen.getByDisplayValue('0'), { target: { value: '' } });
        await new Promise((resolve) => setTimeout(resolve, 50));
        renders.mockClear();
        await new Promise((resolve) => setTimeout(resolve, 100));
        options.diffed = diffed;
        expect(renders).not.toHaveBeenCalled();
        expect(submit().disabled).toBe(true);
    });

    it('tells of an estimate that failed, and asks again', async () => {
        await chooseType(LEDGER, { balances: {}, estimate: null });
        expect(await screen.findByText("Couldn't estimate fee")).toBeDefined();
        sendMessageMock.mockImplementation(async () => ({ estimatedFeeRao: '100', depositRao: '33' }));
        fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
        expect(screen.queryByText("Couldn't estimate fee")).toBeNull();
    });

    it('takes no key for a type that the proxy already has', async () => {
        await chooseType({ kind: KIND.software }, { balances: {}, estimate: {} });
        const password = await screen.findByPlaceholderText<HTMLInputElement>(/password/i);
        const [relation] = walletState.value.proxyRelationships;
        const same = { ...relation, id: 'same', proxyType: 'Staking' };
        await act(
            async () => void (walletState.value = { ...walletState.value, proxyRelationships: [relation, same] }),
        );
        fireEvent.input(password, { target: { value: 'pw' } });
        fireEvent.keyDown(password, { key: 'Enter' });
        expect(submit().disabled).toBe(true);
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'add_proxy_type_to_pure_proxy')).toBe(false);
    });

    it('keeps its screen, and ends on the type that was sent though another is picked', async () => {
        isOver.value = false;
        replaceStack(['home', 'pure-proxy-details', 'pure-proxy-add-type']);
        await chooseType(LEDGER, { balances: {}, estimate: {} });
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
        expect(screen.getByLabelText('Go back')).toBeDefined();
        fireEvent.click(submit());
        await vi.waitFor(() => expect(screen.queryByLabelText('Go back')).toBeNull());
        fireEvent.click(screen.getByText('Staking').closest('button')!);
        fireEvent.click(screen.getByText('Transfer').closest('button')!);
        await act(async () => void (isOver.value = true));
        expect(screen.getByText('Staking proxy for Pure')).toBeDefined();
    });

    it.each([
        ['back to the details', false],
        ['nowhere once its screen is left', true],
    ])('leads %s when it is done', async (_, isLeft) => {
        replaceStack(['home', 'pure-proxy-details', 'pure-proxy-add-type']);
        await chooseType(LEDGER, { balances: {}, estimate: {} });
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
        fireEvent.click(submit());
        const done = await screen.findByRole('button', { name: 'Done' });
        let endSync!: () => void;
        const sync = new Promise<void>((resolve) => (endSync = resolve));
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'sync_pure_proxy_delegates') await sync;
            return walletState.value;
        });
        fireEvent.click(done);
        if (isLeft) {
            cleanup();
            push('receive');
        }
        const before = screenStack.value;
        endSync();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(screenStack.value).toEqual(isLeft ? before : ['home', 'pure-proxy-details']);
    });

    // The chain only records a first approval: "added" sent its signer away while the others had nothing to approve in mind.
    it.each([
        [2, 'Operation submitted', 'Proxy type added'],
        [1, 'Proxy type added', 'Operation submitted'],
    ])('through a multisig of threshold %i says %s', async (threshold, said, unsaid) => {
        const signer = { kind: KIND.multisig, threshold, signatories: [SIGNATORY, OTHER_SIGNATORY] };
        await chooseType(signer, { balances: {}, estimate: {} });
        walletState.value = {
            ...walletState.value,
            accounts: walletState.value.accounts.map((a) => (a.address === SIGNATORY ? { ...a, signer: LEDGER } : a)),
        };
        await vi.waitFor(() => expect(submit().disabled).toBe(false));
        fireEvent.click(submit());
        expect((await screen.findAllByText(said)).length).toBeGreaterThan(0);
        expect(screen.queryByText(unsaid)).toBeNull();
    });
});
