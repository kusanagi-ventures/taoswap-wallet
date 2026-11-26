import { hexToU8a } from '@polkadot/util';
import { blake2AsHex } from '@polkadot/util-crypto';
import {
    E2E_ALICE_ADDRESS,
    E2E_BOB_ADDRESS,
    E2E_CHARLIE_ADDRESS,
    E2E_UI_SETTLE_TIMEOUT_MS,
    LOCALNET_IMAGE_NAME,
} from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { WalletMultisigPage } from '../pages/multisig';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import { selectAccountByLabel } from '../pages/popup';
import { test, expect } from '../testbed/test';

const MULTISIG_LABEL = 'Root Claim Multisig';
const PURE_LABEL = 'Root Claim Pure';
const FUNDING_RAO = 100_000_000_000n;
const CASH_DEPOSIT_RAO = 10_000_000_000n;
const SCENARIO_TIMEOUT_MS = 300_000;

// One fresh chain/profile and one action per approval: failures must not become successful retries.
test.describe('Multisig pure proxy root claim', () => {
    test.describe.configure({ retries: 0 });
    test('pays a backed root cash basket through two UI approvals', async ({
        extension,
        chain,
        localnet,
        wallet,
        dapp,
        approval,
    }, testInfo) => {
        test.setTimeout(SCENARIO_TIMEOUT_MS);
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const create = await WalletMultisigPage.open(extension, 'multisig-create');
        const multisig = await create.createMultisig(
            [E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS],
            MULTISIG_LABEL,
        );
        await create.close();
        await chain.transferFromAlice(multisig, FUNDING_RAO);
        const proxy = await WalletProxyPage.open(extension, 'pure-proxy-create');
        await proxy.createPureProxy('Alice', PURE_LABEL);
        const created = await readProxyOperation(proxy.page, chain);
        const pure = String(
            (
                created.events.find((event) => event.section === 'proxy' && event.method === 'PureCreated')!.data as {
                    pure: string;
                }
            ).pure,
        );
        await chain.transferFromAlice(pure, FUNDING_RAO);
        // A genuine create_pure account, with its sole controller rotated through real proxy calls.
        for (const [method, delegate] of [
            [CHAIN_CALLS.addProxy, multisig],
            [CHAIN_CALLS.removeProxy, E2E_ALICE_ADDRESS],
        ] as const) {
            const call = await chain.buildSignPayload(pure, CHAIN_PALLETS.proxy, method, [delegate, 'Any', 0]);
            const rotation = await chain.signAndWaitFinalizedWithEvents(
                chain.devPair('alice'),
                CHAIN_PALLETS.proxy,
                CHAIN_CALLS.proxy,
                [pure, null, hexToU8a(call.method)],
            );
            expect(
                rotation.events.find((event) => event.section === 'proxy' && event.method === 'ProxyExecuted')?.data,
            ).toMatchObject({ result: { success: true } });
        }
        expect(await chain.proxyRelationships(pure)).toEqual([{ delegate: multisig, proxyType: 'Any', delay: 0 }]);
        // Opening the created account's details performs the normal on-chain delegate sync.
        await proxy.openCreatedPureProxyDetails();
        await expect(proxy.page.getByText(MULTISIG_LABEL, { exact: true }).first()).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await proxy.close();
        const basket = await chain.prepareRootClaimCashBasket(pure, CASH_DEPOSIT_RAO);
        const cashBefore = await chain.rootClaimCashState(pure, basket.hotkey, basket.escrow);
        expect(cashBefore).toEqual({
            stake: 0n,
            escrow: CASH_DEPOSIT_RAO,
            shares: CASH_DEPOSIT_RAO,
            claimed: -CASH_DEPOSIT_RAO,
        });
        const before = {
            alice: await chain.accountBalance(E2E_ALICE_ADDRESS),
            bob: await chain.accountBalance(E2E_BOB_ADDRESS),
            pure: await chain.accountBalance(pure),
            multisig: await chain.accountBalance(multisig),
            aliceNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
            bobNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
            pureNonce: await chain.accountNonce(pure),
            multisigNonce: await chain.accountNonce(multisig),
        };
        await dapp.setRpcEndpoint(chain.wsEndpoint);
        await dapp.startConnectFromUi('Root Claim E2E');
        await approval.approveConnect([PURE_LABEL]);
        await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });
        const payload = await chain.buildSignPayload(
            pure,
            CHAIN_PALLETS.subtensorModule,
            CHAIN_CALLS.claimRoot,
            [[]],
            true,
        );
        const originalLeaf = payload.method;
        const expectedProxy = await chain.buildSignPayload(multisig, CHAIN_PALLETS.proxy, CHAIN_CALLS.proxy, [
            pure,
            'Any',
            hexToU8a(originalLeaf),
        ]);
        await dapp.startSignPayloadFromUi(payload, 'true');
        const request = await approval.waitForApproval();
        await approval.assertReview(request, 'subtensorModule.claimRoot');
        await request.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(request.getByText('2 of 3 approvals required', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        await request.getByRole('button', { name: 'Next', exact: true }).click();
        await approval.confirmWithPostSignClose(request);
        const response = await dapp.finishUiRequest();
        expect(response.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);
        const first = await dapp.submitFromUi();
        expect(first.signedTransaction).toBe(response.signedTransaction);
        await chain.waitForFinalizedBlockHash(first.blockHash);
        const firstEvents = await chain.extrinsicEvents(first.blockHash, first.extrinsicIndex);
        const event = (events: typeof firstEvents, section: string, method: string) => {
            const matches = events.filter((item) => item.section === section && item.method === method);
            expect(matches).toHaveLength(1);
            return matches[0].data as Record<string, unknown>;
        };
        event(firstEvents, 'system', 'ExtrinsicSuccess');
        const callHash = String(event(firstEvents, 'multisig', 'NewMultisig').call_hash);
        expect(callHash).toBe(blake2AsHex(expectedProxy.method, 256));
        const pending = await chain.multisigOperation(multisig, callHash);
        expect(pending).toMatchObject({
            approvals: [E2E_ALICE_ADDRESS],
            depositor: E2E_ALICE_ADDRESS,
            when: { height: await chain.blockNumberAt(first.blockHash), index: first.extrinsicIndex },
        });
        expect(pending!.deposit).toBeGreaterThan(0n);
        expect(firstEvents.filter((item) => item.method === 'RootClaimed')).toHaveLength(0);
        expect(await chain.rootClaimCashState(pure, basket.hotkey, basket.escrow)).toEqual(cashBefore);
        expect((await chain.accountBalance(E2E_ALICE_ADDRESS)).reserved).toBe(before.alice.reserved + pending!.deposit);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.aliceNonce + 1);
        const firstFee = event(firstEvents, 'transactionPayment', 'TransactionFeePaid');
        expect(firstFee.who).toBe(E2E_ALICE_ADDRESS);
        expect(BigInt(String(firstFee.actual_fee))).toBeGreaterThan(0n);
        approval.assertNoApprovalWindow();

        const home = await extension.openPopup();
        await selectAccountByLabel(home, MULTISIG_LABEL);
        await home.close();
        const details = await WalletMultisigPage.open(extension, 'multisig-details');
        await details.expectPendingOperations(1);
        await details.executePending('Bob');
        await expect(details.page.getByText('Inner operation executed', { exact: true })).toBeVisible({
            timeout: E2E_UI_SETTLE_TIMEOUT_MS,
        });
        const executed = await readProxyOperation(details.page, chain);
        await chain.waitForFinalizedBlockHash(executed.blockHash);
        const signedBytes = (await chain.blockExtrinsics(executed.blockHash))[executed.extrinsicIndex];
        expect(blake2AsHex(signedBytes, 256)).toBe(executed.txHash);
        const decoded = chain.decodeExtrinsic(signedBytes);
        expect(decoded.type).toBe('signed');
        expect(decoded.call.type).toBe(CHAIN_PALLETS.multisig);
        expect(decoded.call.value.type).toBe(CHAIN_CALLS.asMulti);
        const args = decoded.call.value.value;
        expect(args.threshold).toBe(2);
        expect(args.maybe_timepoint).toEqual(pending!.when);
        const innerHex = chain.encodeRuntimeCall(args.call);
        expect(innerHex).toBe(expectedProxy.method);
        expect(blake2AsHex(innerHex, 256)).toBe(callHash);
        expect(chain.encodeRuntimeCall(args.call.value.value.call)).toBe(originalLeaf);
        const queryBlock = await chain.parentBlockHash(executed.blockHash);
        const requiredWeight = await chain.callWeight(innerHex, queryBlock);
        expect(args.max_weight).toEqual(requiredWeight);
        expect(requiredWeight.ref_time).toBeGreaterThan(0n);
        event(executed.events, 'system', 'ExtrinsicSuccess');
        expect(event(executed.events, 'multisig', 'MultisigExecuted')).toMatchObject({
            multisig,
            call_hash: callHash,
            timepoint: pending!.when,
            result: { success: true },
        });
        expect(event(executed.events, 'proxy', 'ProxyExecuted')).toMatchObject({ result: { success: true } });
        const payout = event(executed.events, 'subtensorModule', 'RootClaimed');
        expect(payout).toEqual({ coldkey: pure, tao: CASH_DEPOSIT_RAO });
        expect(BigInt(String(payout.tao))).toBeGreaterThan(0n);
        const cashAfter = await chain.rootClaimCashState(pure, basket.hotkey, basket.escrow, executed.blockHash);
        expect(cashAfter).toEqual({ stake: CASH_DEPOSIT_RAO, escrow: 0n, shares: 0n, claimed: 0n });
        expect(cashAfter.stake - cashBefore.stake).toBe(cashBefore.escrow - cashAfter.escrow);
        expect(await chain.multisigOperation(multisig, callHash)).toBeNull();
        expect(event(executed.events, 'transactionPayment', 'TransactionFeePaid').who).toBe(E2E_BOB_ADDRESS);
        expect(await chain.accountBalance(E2E_ALICE_ADDRESS)).toEqual({
            free: before.alice.free - BigInt(String(firstFee.actual_fee)),
            reserved: before.alice.reserved,
        });
        expect(await chain.accountBalance(E2E_BOB_ADDRESS)).toEqual({
            free: before.bob.free - executed.actualFeeRao,
            reserved: before.bob.reserved,
        });
        expect(await chain.accountBalance(pure)).toEqual(before.pure);
        expect(await chain.accountBalance(multisig)).toEqual(before.multisig);
        expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.aliceNonce + 1);
        expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(before.bobNonce + 1);
        expect(await chain.accountNonce(pure)).toBe(before.pureNonce);
        expect(await chain.accountNonce(multisig)).toBe(before.multisigNonce);
        await details.close();
        const cleaned = await WalletMultisigPage.open(extension, 'multisig-details');
        await cleaned.expectPendingOperations(0);
        await cleaned.close();
        const evidence = {
            image: LOCALNET_IMAGE_NAME,
            actualImage: await localnet.imageEvidence(),
            runtime: await chain.runtimeVersion(),
            genesis: await chain.genesisHash(),
            pure,
            multisig,
            basket,
            originalLeaf,
            innerHex,
            callHash,
            pending,
            first,
            executed,
            requiredWeight,
            signedBytes,
            cashBefore,
            cashAfter,
        };
        await testInfo.attach('root-claim-evidence.json', {
            body: JSON.stringify(evidence, (_, value) => (typeof value === 'bigint' ? value.toString() : value), 2),
            contentType: 'application/json',
        });
    });
});
