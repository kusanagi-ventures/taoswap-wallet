/**
 * Adding a proxy type to a pure proxy: who pays, and what they must hold for it.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { initLanguage } from '../../../../i18n';
import { selectedProxyDetailId, walletState } from '../../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: sendMessageMock }));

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
    { delay = 0, balances, estimate }: { delay?: number; balances: Record<string, string>; estimate: object },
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
        if (action === 'get_proxy_types') return [{ name: 'Staking', index: 5, deprecated: false }];
        if (action === 'get_account_balances')
            return Object.fromEntries(payload!.addresses!.map((address) => [address, balances[address] ?? '10000']));
        if (action === 'estimate_proxy_fee' || action === 'estimate_multisig_fee')
            return { estimatedFeeRao: '100', depositRao: '33', ...estimate };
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
});
