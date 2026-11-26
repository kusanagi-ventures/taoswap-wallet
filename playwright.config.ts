import { defineConfig, devices } from '@playwright/test';

const E2E_TIMEOUT_MS = 180_000;
const DEFAULT_CI_E2E_WORKERS = 4;
const DEFAULT_LOCAL_E2E_WORKERS = 1;

function resolveWorkers(): number {
    const parsed = Number(process.env.E2E_WORKERS);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
    return process.env.CI ? DEFAULT_CI_E2E_WORKERS : DEFAULT_LOCAL_E2E_WORKERS;
}

export default defineConfig({
    testDir: './tests/e2e/extension/specs',
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    workers: resolveWorkers(),
    timeout: E2E_TIMEOUT_MS,
    expect: { timeout: 20_000 },
    projects: [
        {
            name: 'chromium-extension',
        },
    ],
    reporter: process.env.CI
        ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/extension' }]]
        : 'list',
    use: {
        ...devices['Desktop Chrome'],
        trace: 'retain-on-failure',
        video: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    outputDir: 'test-results/extension',
});
