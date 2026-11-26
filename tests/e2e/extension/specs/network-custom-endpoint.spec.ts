import { test, expect } from '../fixtures/test';
import {
    E2E_DEV_MNEMONIC,
    E2E_FUNDED_AMOUNT_RAO,
    E2E_LOCALNET_SETTLE_BLOCKS,
    E2E_LOCALNET_ACCOUNT_LABEL,
    E2E_TRANSFER_SETTLE_MS,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import { createWalletFromImport, enableDeveloperMode, getPopupState, switchToCustomEndpoint } from '../pages/popup';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Scenario: The wallet can switch to a custom localnet endpoint through the UI.
 *
 * Steps:
 * - Create a wallet from a known mnemonic
 * - Enable Developer Mode
 * - Save the localnet RPC endpoint as a custom network
 * - Verify wallet state uses the localnet endpoint and genesis hash
 * - Fund the wallet account from Alice and verify the on-chain balance
 */
test('switches the built extension to a custom localnet endpoint through UI', async ({ extension, chain }) => {
    const page = await extension.openPopup();
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_LOCALNET_ACCOUNT_LABEL, 'sr25519');
    await enableDeveloperMode(page);
    await chain.waitForBlocks(E2E_LOCALNET_SETTLE_BLOCKS);
    await switchToCustomEndpoint(page, chain.wsEndpoint);

    const state = await getPopupState(page);
    expect(state.network.rpcEndpoint).toBe(chain.wsEndpoint);
    expect(state.network.genesisHash).toBe(await chain.genesisHash());

    // Prove the selected endpoint is usable by writing and reading balance on the same chain.
    await chain.transferFromAlice(state.accounts[0].address, E2E_FUNDED_AMOUNT_RAO);
    await sleep(E2E_TRANSFER_SETTLE_MS);
    await expect
        .poll(() => chain.freeBalance(state.accounts[0].address), { timeout: E2E_UI_SETTLE_TIMEOUT_MS })
        .toBeGreaterThan(0n);
});
