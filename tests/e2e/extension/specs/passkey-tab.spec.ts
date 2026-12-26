import { test, expect } from '../fixtures/test';

/**
 * Scenario: The tab that asks for a passkey can be read.
 *
 * Its page is its own: without a width given to `#app`, every word of it is laid out and none is painted.
 *
 * Steps:
 * - Open the tab on a passkey that no authenticator holds, and refuse it
 * - See why it failed, and the button that asks again
 */
test('shows why the passkey was refused, and the way to try again', async ({ extension }) => {
    const popup = await extension.openPopup();
    const operation = { op: 'get', credentialId: 'AAAA', salt: 'AAAA' };
    const url = new URL('/ui/webauthn/index.html', popup.url());
    url.hash = encodeURIComponent(JSON.stringify(operation));
    const tab = await extension.context.newPage();
    await tab.addInitScript(() => {
        navigator.credentials.get = async () => null;
    });
    await tab.goto(url.toString());

    await expect(tab.getByRole('heading', { name: 'Verification failed' })).toBeInViewport();
    await expect(tab.getByText('Passkey verification was cancelled.')).toBeInViewport();
    await expect(tab.getByRole('button', { name: 'Try Again' })).toBeInViewport();
});
