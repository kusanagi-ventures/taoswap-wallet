import os from 'node:os';
import path from 'node:path';
import { test as base } from '@playwright/test';
import { isEnabledEnv, LOCALNET_FIXTURE_TIMEOUT_MS, LOCALNET_RUN_ARGS } from './config';
import { launchExtension, type ExtensionHarness } from './extension';
import { LocalnetDocker } from './localnet';
import { ChainHarness } from './chain';

export const test = base.extend<{
    extension: ExtensionHarness;
    chain: ChainHarness;
    localnet: LocalnetDocker;
    localnetRunArgs: string[];
}>({
    localnetRunArgs: [LOCALNET_RUN_ARGS, { option: true }],
    localnet: [
        async ({ localnetRunArgs }, use, testInfo) => {
            testInfo.skip(isEnabledEnv(process.env.E2E_SKIP_LOCALNET), 'needs a localnet');
            const localnet = new LocalnetDocker(
                `${testInfo.workerIndex}-${testInfo.title}`,
                undefined,
                localnetRunArgs,
            );
            let primaryError: unknown;
            try {
                await localnet.start();
                await use(localnet);
            } catch (error) {
                primaryError = error;
            }

            const cleanupErrors: unknown[] = [];
            if (primaryError !== undefined || testInfo.status !== testInfo.expectedStatus) {
                try {
                    await localnet.attachLogs(testInfo);
                } catch (error) {
                    cleanupErrors.push(error);
                }
            }
            try {
                await localnet.stop();
            } catch (error) {
                cleanupErrors.push(error);
            }

            if (primaryError !== undefined) {
                for (const error of cleanupErrors) {
                    testInfo.annotations.push({
                        type: 'localnet-cleanup-error',
                        description: error instanceof Error ? (error.stack ?? error.message) : String(error),
                    });
                }
                throw primaryError;
            }
            if (cleanupErrors.length === 1) throw cleanupErrors[0];
            if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, 'Localnet cleanup failed.');
        },
        { timeout: LOCALNET_FIXTURE_TIMEOUT_MS },
    ],
    chain: async ({ localnet }, use) => {
        const chain = new ChainHarness(localnet.wsEndpoint);
        await chain.connect();
        try {
            await use(chain);
        } finally {
            await chain.disconnect();
        }
    },
    extension: async ({}, use, testInfo) => {
        const userDataDir = testInfo.outputPath(`profile-${testInfo.workerIndex}-${Date.now()}`);
        const fallbackDir = path.join(os.tmpdir(), `tao-wallet-extension-e2e-${testInfo.workerIndex}-${Date.now()}`);
        const extension = await launchExtension(userDataDir || fallbackDir);
        try {
            await use(extension);
        } finally {
            await extension.close();
        }
    },
});

export { expect } from '@playwright/test';
