/**
 * Global vitest setup: ensures i18n is initialized with EN resources
 * before any test file runs. This allows components that call i18n.t()
 * at module level to resolve translations correctly.
 */
import { afterAll } from 'vitest';
import { setupI18nForTests } from './test-setup';

await setupI18nForTests();

// Preact cancels a late frame after 35 ms, which is an error once the window of a test file is gone.
const { setTimeout: later } = globalThis;
afterAll(async () => {
    if (typeof window !== 'undefined') await new Promise((resolve) => later(resolve, 40));
});
