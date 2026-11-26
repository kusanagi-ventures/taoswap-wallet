import { test as base } from '../fixtures/test';
import { ApprovalHarness } from './approval-harness';
import { DappHarness } from './dapp-harness';
import { DappServer } from './dapp-server';
import { WalletHarness } from './wallet-harness';

interface TestbedFixtures {
    wallet: WalletHarness;
    approval: ApprovalHarness;
    dappServer: DappServer;
    dapp: DappHarness;
}

export const test = base.extend<TestbedFixtures>({
    wallet: async ({ extension }, use) => {
        const wallet = new WalletHarness(extension);
        await use(wallet);
        wallet.assertClean();
    },
    approval: async ({ extension }, use) => {
        const approval = new ApprovalHarness(extension.context);
        await use(approval);
        approval.assertClean();
    },
    dappServer: async ({}, use) => {
        const server = new DappServer();
        await server.start();
        try {
            await use(server);
        } finally {
            await server.stop();
        }
    },
    dapp: async ({ extension, dappServer }, use) => {
        const page = await extension.context.newPage();
        const dapp = new DappHarness(page);
        await dapp.open(dappServer.origin);
        try {
            await use(dapp);
            dapp.assertClean();
        } finally {
            await page.close();
        }
    },
});

export { expect } from '@playwright/test';
