/** What a shared setup brought in and what it did not, told once it is imported. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { setupI18nForTests } from '../../../../i18n/test-setup';
import { DEFAULT_NETWORK } from '../../../../shared/constants';
import type { ImportMultisigSetupResult } from '../../../../shared/messages';
import type { PopupState } from '../../../../shared/types';
import { MultisigImportSetup } from '../MultisigImportSetup';

const { sendMessageMock, pushMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn(), pushMock: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../lib/navigate', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../lib/navigate')>()),
    push: pushMock,
    switchTab: vi.fn(),
}));
vi.mock('../../../lib/store', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../lib/store')>()),
    selectAccount: vi.fn(),
    updateState: vi.fn(),
}));

const MULTISIG = '5DjYJStmdZ2rcqXbXGX7TW85JsrW6uG4y9MUcLq2BoPMpRA7';
const [ONE, TWO, THREE, FOUR] = [
    '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
    '5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL',
];
const state = { network: DEFAULT_NETWORK } as PopupState;

async function importOf(result: Partial<ImportMultisigSetupResult>) {
    sendMessageMock.mockResolvedValue({ state, ...result });
    const { container } = render(<MultisigImportSetup />);
    fireEvent.input(screen.getByPlaceholderText(/string shared by a co-signer/), {
        target: { value: `taomsig:v1:${MULTISIG}:AAAA` },
    });
    fireEvent.input(screen.getByPlaceholderText('Enter the passphrase used during export'), {
        target: { value: 'a passphrase' },
    });
    fireEvent.click(screen.getByText('Import', { selector: 'button' }));
    await vi.waitFor(() => expect(sendMessageMock).toHaveBeenCalled());
    await Promise.resolve();
    return container;
}

beforeAll(setupI18nForTests);
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('opens the multisig when all of its setup came in', async () => {
    await importOf({});
    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledWith('multisig-details'));
    expect(screen.queryByText('Import successful')).toBeNull();
});

it('says before the import whose words the names are', async () => {
    render(<MultisigImportSetup />);
    expect(screen.getByText('The accounts take the names given by whoever shared this setup.')).toBeTruthy();
});

it('names each pure proxy left out, whole, under its reason', async () => {
    const container = await importOf({
        leftOut: [
            { address: ONE, reason: 'controller' },
            { address: TWO, reason: 'terms' },
            { address: THREE, reason: 'unread' },
            { address: FOUR, reason: 'controller' },
        ],
    });
    await screen.findByText('Import successful');
    expect(screen.queryByText('What does importing enable?')).toBeNull();
    const text = container.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain(
        `because this multisig does not control it: what is sent there belongs to someone else. Ask who shared this setup:${ONE}${FOUR}`,
    );
    expect(text).toMatch(new RegExp(`the address does not match how the Pure Proxy was created[^:]*:${TWO}`));
    expect(text).toContain(
        `could not ask Finney who controls it. Connect to Finney and import this setup again:${THREE}`,
    );
    expect(pushMock).not.toHaveBeenCalled();
});

it('says who else acts for a pure proxy that came in', async () => {
    const container = await importOf({ otherControllers: [{ address: ONE, controllers: [TWO, THREE] }] });
    await screen.findByText('Import successful');
    const text = container.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain(`${ONE} was added, but these accounts control it too and can act without this multisig.`);
    expect(text).toContain(`before you send anything there:${TWO}${THREE}`);
    expect(pushMock).not.toHaveBeenCalled();
});

it('names the network to join when the setup is for another', async () => {
    const container = await importOf({
        importedForNetwork: 'Testnet',
        leftOut: [{ address: ONE, reason: 'unread' }],
    });
    await screen.findByText('Import successful');
    expect(container.textContent).toContain('imported for network Testnet');
    expect(container.textContent).toContain('Connect to Testnet and import this setup again:');
});
