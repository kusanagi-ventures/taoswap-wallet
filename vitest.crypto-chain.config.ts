import { defineConfig } from 'vitest/config';
import base from './vitest.config';

// Explicit opt-in only: this suite spends public development funds on an owned pinned chain.
export default defineConfig({
    ...base,
    test: {
        ...base.test,
        include: [
            'tests/e2e/extension/testbed/new-crypto-chain.acceptance.ts',
            'tests/e2e/extension/testbed/crypto-sponsor-race.acceptance.ts',
        ],
        testTimeout: 600_000,
        hookTimeout: 240_000,
        fileParallelism: false,
        maxConcurrency: 8,
    },
});
