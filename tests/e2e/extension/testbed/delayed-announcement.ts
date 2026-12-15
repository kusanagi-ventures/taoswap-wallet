import { expect } from '@playwright/test';
import type { ApprovalHarness } from './approval-harness';
import type { DappHarness } from './dapp-harness';
import type { WalletHarness } from './wallet-harness';
import type { ExtensionHarness } from '../fixtures/extension';
import type { ChainHarness } from '../fixtures/chain';
import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS, E2E_CHARLIE_ADDRESS } from '../fixtures/config';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { WalletProxyPage } from '../pages/proxy';

const APP_NAME = 'Taoswap E2E delayed proxy';
export const PROXY_DELAY_BLOCKS = 5;
export const TRANSFER_AMOUNT_RAO = 500_000_000n;

type ScopedEvent = Awaited<ReturnType<ChainHarness['extrinsicEvents']>>[number];

interface DelayedTransferSetup {
    announcementDepositRao: bigint;
    announcementHeight: number;
    announceFeeRao: bigint;
    before: {
        delegateBalance: Awaited<ReturnType<ChainHarness['accountBalance']>>;
        delegateNonce: number;
        realFree: bigint;
        realNonce: number;
        recipientFree: bigint;
    };
    events: ScopedEvent[];
}

export function feeEvidence(events: ScopedEvent[], expectedPayer: string): bigint {
    const feeEvents = events.filter(
        (event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
    );
    expect(feeEvents).toHaveLength(1);
    const data = feeEvents[0].data as Record<string, unknown>;
    expect(data.who).toBe(expectedPayer);
    const fee = BigInt(String(data.actual_fee));
    expect(fee).toBeGreaterThan(0n);
    return fee;
}

export async function announceDelayedTransfer(args: {
    approval: ApprovalHarness;
    chain: ChainHarness;
    dapp: DappHarness;
    extension: ExtensionHarness;
    wallet: WalletHarness;
}): Promise<DelayedTransferSetup> {
    const { approval, chain, dapp, extension, wallet } = args;
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
        { label: 'Alice', pair: chain.devPair('alice') },
        { label: 'Bob', pair: chain.devPair('bob') },
    ]);
    const setupPage = await WalletProxyPage.open(extension, 'proxy-create');
    await setupPage.createProxy('Alice', E2E_BOB_ADDRESS, PROXY_DELAY_BLOCKS);
    expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
        { delegate: E2E_BOB_ADDRESS, proxyType: 'Any', delay: PROXY_DELAY_BLOCKS },
    ]);
    await setupPage.page.close();

    await dapp.setRpcEndpoint(chain.wsEndpoint);
    await dapp.startConnectFromUi(APP_NAME);
    await approval.approveConnect(['Alice']);
    await expect(dapp.finishUiRequest()).resolves.toMatchObject({ connected: true });

    const announcementDepositRao = await chain.announcementDepositForOne();
    const before = {
        delegateBalance: await chain.accountBalance(E2E_BOB_ADDRESS),
        delegateNonce: await chain.accountNonce(E2E_BOB_ADDRESS),
        realFree: await chain.freeBalance(E2E_ALICE_ADDRESS),
        realNonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        recipientFree: await chain.freeBalance(E2E_CHARLIE_ADDRESS),
    };
    const payload = await chain.buildSignPayload(
        E2E_ALICE_ADDRESS,
        CHAIN_PALLETS.balances,
        CHAIN_CALLS.transferKeepAlive,
        [E2E_CHARLIE_ADDRESS, TRANSFER_AMOUNT_RAO.toString()],
        true,
    );
    await dapp.startSignPayloadFromUi(payload, 'true');
    await approval.approveViaDelayedDelegate(E2E_CHARLIE_ADDRESS, 'Bob', PROXY_DELAY_BLOCKS, announcementDepositRao);
    const walletResponse = await dapp.finishUiRequest();
    expect(walletResponse.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);

    const submission = await dapp.submitFromUi();
    expect(submission.signedTransaction).toBe(walletResponse.signedTransaction);
    const events = await chain.extrinsicEvents(submission.blockHash, submission.extrinsicIndex);
    expect(events.filter((event) => event.section === 'system' && event.method === 'ExtrinsicSuccess')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'proxy' && event.method === 'Announced')).toHaveLength(1);
    expect(events.filter((event) => event.section === 'balances' && event.method === 'Transfer')).toHaveLength(0);
    const announceFeeRao = feeEvidence(events, E2E_BOB_ADDRESS);

    const announcements = await chain.proxyAnnouncements(E2E_BOB_ADDRESS);
    expect(announcements.entries).toHaveLength(1);
    expect(announcements.entries[0].realAddress).toBe(E2E_ALICE_ADDRESS);
    expect(announcements.deposit).toBe(announcementDepositRao);
    const afterAnnounceBalance = await chain.accountBalance(E2E_BOB_ADDRESS);
    expect(afterAnnounceBalance.reserved - before.delegateBalance.reserved).toBe(announcementDepositRao);
    expect(before.delegateBalance.free - afterAnnounceBalance.free).toBe(announcementDepositRao + announceFeeRao);
    expect(await chain.accountNonce(E2E_BOB_ADDRESS)).toBe(before.delegateNonce + 1);
    expect(await chain.accountNonce(E2E_ALICE_ADDRESS)).toBe(before.realNonce);
    expect(await chain.freeBalance(E2E_ALICE_ADDRESS)).toBe(before.realFree);
    expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before.recipientFree);

    return {
        announcementDepositRao,
        announcementHeight: announcements.entries[0].height,
        announceFeeRao,
        before,
        events,
    };
}
