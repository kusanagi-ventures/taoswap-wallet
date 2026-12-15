import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: '.',
    testMatch: /screenshots\.spec\.ts$/,
    timeout: 300_000,
    workers: 1,
    reporter: 'list',
    use: { ...devices['Desktop Chrome'] },
    outputDir: '../test-results/store',
});
