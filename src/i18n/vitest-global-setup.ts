/**
 * Global vitest setup: ensures i18n is initialized with EN resources
 * before any test file runs. This allows components that call i18n.t()
 * at module level to resolve translations correctly.
 */
import { setupI18nForTests } from './test-setup';

await setupI18nForTests();
