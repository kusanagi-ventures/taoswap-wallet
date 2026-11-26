import { defineConfig, devices } from '@playwright/test';

const DOCS_SERVER_PORT = 5173;
const DOCS_SERVER_URL = `http://127.0.0.1:${DOCS_SERVER_PORT}`;
const browserExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const useExistingDocsServer = process.env.PLAYWRIGHT_USE_EXISTING_SERVER === 'true';

export default defineConfig({
    testDir: './tests/docs',
    snapshotPathTemplate: '{testDir}/{testFilePath}-snapshots/{arg}{ext}',
    fullyParallel: false,
    retries: process.env.CI ? 2 : 0,
    reporter: process.env.CI ? 'github' : 'line',
    use: {
        baseURL: DOCS_SERVER_URL,
        colorScheme: 'dark',
        launchOptions: browserExecutablePath ? { executablePath: browserExecutablePath } : {},
        trace: 'retain-on-failure',
    },
    webServer: useExistingDocsServer
        ? undefined
        : {
              command: `yarn docs:dev --host 127.0.0.1 --port ${DOCS_SERVER_PORT}`,
              url: DOCS_SERVER_URL,
              reuseExistingServer: !process.env.CI,
              timeout: 120_000,
          },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
    ],
});
