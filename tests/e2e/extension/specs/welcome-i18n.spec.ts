import { test } from '../fixtures/test';
import { expectWelcomeI18n } from '../pages/popup';

/**
 * Scenario: Welcome screen uses the default English i18next copy.
 *
 * Steps:
 * - Open the built extension without starting localnet
 * - Verify the main welcome actions are rendered from i18next
 */
test('renders default English i18next text in the built extension without localnet', async ({ extension }) => {
    const page = await extension.openPopup();
    await expectWelcomeI18n(page);
});
