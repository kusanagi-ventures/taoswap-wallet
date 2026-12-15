import { E2E_CHARLIE_ADDRESS, E2E_UI_SETTLE_TIMEOUT_MS } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { WalletMultisigPage } from '../pages/multisig';
import { test, expect } from '../testbed/test';

const APP_NAME = 'Taoswap E2E dApp';
const FUNDER_LABEL = 'Alice';
const SIGNATORY_LABEL = 'Dave';
const MULTISIG_LABEL = 'External Multisig';
const MULTISIG_FUNDING_RAO = 1_000_000_000_000n;
const TRANSFER_AMOUNT_RAO = 50_000_000n;
const ADDRESS_PREFIX_LENGTH = 12;

test.describe('dApp signing recovers after a multisig signatory is imported', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Recovers an open approval window for a multisig none of whose signatories the wallet holds.
     *
     * Steps:
     * 1. Set up Alice and create a multisig of three accounts that are not in the wallet.
     * 2. Fund the multisig and connect the dApp to it.
     * 3. Request a transfer and verify the wizard is blocked, naming the signatories to import.
     * 4. Import Dave while that window stays open and verify it comes back to life.
     * 5. Sign in the same window and verify the transfer waits for the second approval on chain.
     */
    test('names the missing signatories and signs once one is imported', async ({
        extension,
        chain,
        wallet,
        dapp,
        approval,
    }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: FUNDER_LABEL, pair: chain.devPair('alice') }]);
        const signatory = chain.devPair('dave');
        const otherSignatories = [chain.devPair('eve'), chain.devPair('ferdie')];

        const multisigPage = await WalletMultisigPage.open(extension, 'multisig-create');
        const multisigAddress = await multisigPage.createMultisig(
            [signatory.address, ...otherSignatories.map((pair) => pair.address)],
            MULTISIG_LABEL,
        );
        await multisigPage.page.close();

        await chain.transferFromAlice(multisigAddress, MULTISIG_FUNDING_RAO);
        await chain.transferFromAlice(signatory.address, MULTISIG_FUNDING_RAO);

        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi(APP_NAME);
        await approval.approveConnect([MULTISIG_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

        const payload = await chain.buildSignPayload(
            multisigAddress,
            CHAIN_PALLETS.balances,
            CHAIN_CALLS.transferKeepAlive,
            [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
            true,
        );
        await dapp.startSignPayloadFromUi(payload, 'true');
        const approvalPage = await approval.waitForApproval();

        for (const pair of [signatory, ...otherSignatories]) {
            await expect(
                approvalPage.getByText(pair.address.slice(0, ADDRESS_PREFIX_LENGTH), { exact: false }),
            ).toBeVisible({
                timeout: E2E_UI_SETTLE_TIMEOUT_MS,
            });
        }
        await expect(approvalPage.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
        await expect(approvalPage.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();

        await wallet.importSoftwareAccount(signatory, SIGNATORY_LABEL);

        await expect(approvalPage.getByRole('button', { name: 'Next', exact: true })).toBeEnabled({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(approvalPage.getByText(SIGNATORY_LABEL, { exact: true }).first()).toBeVisible();
        await approvalPage.getByRole('button', { name: 'Next', exact: true }).click();

        const before = {
            multisig: await chain.freeBalance(multisigAddress),
            recipient: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
            signatoryNonce: await chain.accountNonce(signatory.address),
        };
        await approval.confirmWithPostSignClose(approvalPage);

        const walletResponse = await dapp.finishUiRequest();
        expect(walletResponse.signature).toMatch(/^0x[0-9a-f]+$/i);
        const submission = await dapp.submitFromUi();
        const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
        expect(
            events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess'),
        ).toHaveLength(1);
        expect(events.filter((event) => event.section === 'multisig' && event.method === 'NewMultisig')).toHaveLength(
            1,
        );
        expect(events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toHaveLength(0);
        const feeEvent = events.find(
            (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        );
        expect((feeEvent?.data as Record<string, unknown>).who).toBe(signatory.address);
        expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before.recipient);
        expect(await chain.freeBalance(multisigAddress)).toBe(before.multisig);
        expect(await chain.accountNonce(signatory.address)).toBe(before.signatoryNonce + 1);

        const detailsPage = await WalletMultisigPage.open(extension, 'multisig-details');
        await detailsPage.expectPendingOperations(1);
        await detailsPage.page.close();
        approval.assertNoApprovalWindow();
    });
});
