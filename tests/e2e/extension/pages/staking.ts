import { expect, type Locator, type Page } from '@playwright/test';
import type { PopupAction } from '@/shared/messages';
import { KIND, type NetworkConfig } from '@/shared/types';
import { TOUR_TARGETS } from '@/ui/tour/tourTargets';
import type { ChainHarness } from '../fixtures/chain';
import {
    E2E_DEV_ACCOUNT_ALICE_LABEL,
    E2E_DEV_MNEMONIC,
    E2E_LOCALNET_ACCOUNT_LABEL,
    E2E_UI_SETTLE_TIMEOUT_MS,
} from '../fixtures/config';
import {
    createWalletFromImport,
    enableDeveloperMode,
    returnToWallet,
    selectAccountByLabel,
    sendPopupAction,
    switchToCustomEndpoint,
    UI_TEXT,
} from './popup';

export const STAKING_PROXY_TYPE = 'Staking';
export const ZERO_PROXY_DELAY_BLOCKS = 0;

export interface StakingProxyRelationshipFixture {
    realAccountName: string;
    realAddress: string;
    delegateAccountName: string;
    delegateAddress: string;
    delay?: number;
}

export type PopupActionFault =
    { kind: 'delay'; delayMs: number } | { kind: 'error'; message: string } | { kind: 'emptyValidators' };

export const STAKING_UI_TEXT = {
    advancedSettings: 'Advanced settings',
    allowPartial: 'Allow partial',
    apply: 'Apply',
    back: 'Back',
    compensateRelayFee: 'Compensate relay fee',
    availableTao: 'Available TAO',
    buy: 'Buy',
    cancel: 'Cancel',
    confirm: 'Confirm',
    confirmSend: 'Confirm & Send',
    copyBlockHash: 'Copy block hash',
    copyTransactionHash: 'Copy transaction hash',
    destinationAmount: 'Destination amount',
    destinationAccount: 'Destination account',
    destinationAccountPlaceholder: 'Enter a coldkey address',
    direct: 'Direct',
    done: 'Done',
    executionMode: 'Execution mode',
    executionOptionsUnavailable: 'Execution options unavailable',
    executionOptionsLoadFailed: 'Failed to load execution options.',
    executionProxy: 'Proxy',
    externalRelay: 'External relay',
    flipSides: 'Flip source and destination',
    goBack: 'Go back',
    mevShield: 'MEV Shield',
    loadingValidators: 'Loading validators…',
    loadValidatorsFailed: 'Failed to load validators.',
    noValidators: 'No validators found.',
    onBehalfOf: 'On behalf of',
    chooseValidatorManually: 'Choose validator manually',
    recommendedValidator: 'Recommended Validator',
    personalRelay: 'Personal',
    priceImpact: 'Price impact',
    relayService: 'Relay Service',
    retry: 'Retry',
    reviewOrder: 'Review order',
    sell: 'Sell',
    selectAccount: 'Select account',
    selectDelegate: 'Select delegate',
    selectProxiedAccount: 'Select proxied account',
    selectRelayAccount: 'Select relay account',
    selectRelayAccountTitle: 'Select Relay Account',
    selectValidatorTitle: 'Select Validator',
    searchOrPasteAddress: 'Search or paste address',
    signingAs: 'Signing as',
    sourceAmount: 'Source amount',
    slippageMode: 'Slippage mode',
    slippagePresets: 'Slippage presets',
    customSlippage: 'Custom slippage tolerance',
    swap: 'Swap',
    transfer: 'Transfer',
    featuredValidator: 'Kusanagi',
    executionOnBehalf: 'On behalf',
    useAllPositions: 'Use all positions',
    useCustom: 'Use custom',
    walletPassword: 'Enter your wallet password',
} as const;

/**
 * Injects one deterministic popup-action response at the UI messaging boundary.
 * The real background implementation remains active for every non-target action.
 */
export async function setPopupActionFault(page: Page, action: PopupAction, fault: PopupActionFault): Promise<void> {
    await page.evaluate(
        ({ targetAction, targetFault }) => {
            const runtime = chrome.runtime as unknown as {
                sendMessage: (...args: unknown[]) => unknown;
            };
            const globalState = globalThis as typeof globalThis & {
                __taoE2eOriginalSendMessage?: (...args: unknown[]) => unknown;
            };
            if (!globalState.__taoE2eOriginalSendMessage) {
                globalState.__taoE2eOriginalSendMessage = runtime.sendMessage.bind(runtime);
            }
            const originalSendMessage = globalState.__taoE2eOriginalSendMessage;

            runtime.sendMessage = (...args: unknown[]): unknown => {
                const message = args.find(
                    (value): value is { action?: string } =>
                        typeof value === 'object' && value !== null && 'action' in value,
                );
                if (message?.action !== targetAction) return originalSendMessage(...args);

                const lastArgument = args[args.length - 1];
                const callback =
                    typeof lastArgument === 'function' ? (lastArgument as (response: unknown) => void) : undefined;
                if (targetFault.kind === 'delay') {
                    if (callback) {
                        window.setTimeout(() => originalSendMessage(...args), targetFault.delayMs);
                        return undefined;
                    }
                    return new Promise((resolve, reject) => {
                        window.setTimeout(() => {
                            Promise.resolve(originalSendMessage(...args)).then(resolve, reject);
                        }, targetFault.delayMs);
                    });
                }

                const response =
                    targetFault.kind === 'emptyValidators'
                        ? { ok: true, data: { validators: [] } }
                        : { ok: false, error: targetFault.message };
                if (callback) {
                    window.queueMicrotask(() => callback(response));
                    return undefined;
                }
                return Promise.resolve(response);
            };
        },
        { targetAction: action, targetFault: fault },
    );
}

export async function restorePopupActionMessaging(page: Page): Promise<void> {
    await page.evaluate(() => {
        const runtime = chrome.runtime as unknown as {
            sendMessage: (...args: unknown[]) => unknown;
        };
        const globalState = globalThis as typeof globalThis & {
            __taoE2eOriginalSendMessage?: (...args: unknown[]) => unknown;
        };
        if (!globalState.__taoE2eOriginalSendMessage) return;
        runtime.sendMessage = globalState.__taoE2eOriginalSendMessage;
        delete globalState.__taoE2eOriginalSendMessage;
    });
}

export async function prepareLocalnetStakingWallet(page: Page, wsEndpoint: string): Promise<NetworkConfig> {
    await createWalletFromImport(page, E2E_DEV_MNEMONIC, E2E_LOCALNET_ACCOUNT_LABEL, 'sr25519');
    const finneyNetwork = (await sendPopupAction(page, 'get_state')).network;
    await enableDeveloperMode(page);
    await switchToCustomEndpoint(page, wsEndpoint);
    await sendPopupAction(page, 'toggle_dev_account', { name: 'alice', enabled: true });
    await page.reload();
    await returnToWallet(page);
    await selectAccountByLabel(page, E2E_DEV_ACCOUNT_ALICE_LABEL);
    return finneyNetwork;
}

export async function getStakingPositionTotalRao(page: Page, address: string, netuid: number): Promise<bigint> {
    const { positions } = await sendPopupAction(page, 'get_stake_positions', { address });
    return positions
        .filter((position) => position.netuid === netuid)
        .reduce((total, position) => total + BigInt(position.alphaAmountRao), 0n);
}

export async function applyFinneyPolicyToLocalnetWallet(
    page: Page,
    finneyNetwork: NetworkConfig,
    wsEndpoint: string,
): Promise<void> {
    await sendPopupAction(page, 'update_network', {
        name: finneyNetwork.name,
        rpcEndpoint: wsEndpoint,
        genesisHash: finneyNetwork.genesisHash,
        chainId: finneyNetwork.chainId,
    });
    await sendPopupAction(page, 'toggle_dev_account', { name: 'alice', enabled: true });
    await page.reload();
    await returnToWallet(page);
    await selectAccountByLabel(page, E2E_DEV_ACCOUNT_ALICE_LABEL);
}

export async function addVerifiedStakingProxyRelationships(
    page: Page,
    chain: ChainHarness,
    relationships: readonly StakingProxyRelationshipFixture[],
): Promise<void> {
    const genesisHash = await chain.genesisHash();
    for (const relationship of relationships) {
        await chain.addProxy(
            relationship.realAccountName,
            relationship.delegateAccountName,
            STAKING_PROXY_TYPE,
            relationship.delay ?? ZERO_PROXY_DELAY_BLOCKS,
        );
        await sendPopupAction(page, 'add_proxy_relationship', {
            kind: KIND.proxy,
            delegateAddress: relationship.delegateAddress,
            realAddress: relationship.realAddress,
            proxyType: STAKING_PROXY_TYPE,
            delay: relationship.delay ?? ZERO_PROXY_DELAY_BLOCKS,
            genesisHash,
        });
    }

    const verifiedState = await sendPopupAction(page, 'verify_proxy_relationships');
    for (const relationship of relationships) {
        const stored = verifiedState.proxyRelationships.find(
            (candidate) =>
                candidate.realAddress === relationship.realAddress &&
                candidate.delegateAddress === relationship.delegateAddress &&
                candidate.proxyType === STAKING_PROXY_TYPE &&
                candidate.delay === (relationship.delay ?? ZERO_PROXY_DELAY_BLOCKS),
        );
        expect(stored?.verified).toBe(true);
    }
}

export async function openStakingForm(page: Page, entry: 'Buy' | 'Sell' | 'Swap'): Promise<void> {
    const primaryActions = page.locator(`[data-tour-id="${TOUR_TARGETS.homeFirstAccount.primaryActions}"]`);
    await primaryActions.getByRole('button', { name: STAKING_UI_TEXT.swap, exact: true }).click();
    await expect(page.getByRole('heading', { name: STAKING_UI_TEXT.swap })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    if (entry === STAKING_UI_TEXT.buy) await selectAvailableTao(page, STAKING_UI_TEXT.sourceAmount);
    if (entry === STAKING_UI_TEXT.sell) {
        await expect(
            stakingAmountCard(page, STAKING_UI_TEXT.sourceAmount).locator('.stake-token-chip'),
        ).not.toContainText(STAKING_UI_TEXT.availableTao, { timeout: E2E_UI_SETTLE_TIMEOUT_MS });
        await selectAvailableTao(page, STAKING_UI_TEXT.destinationAmount);
    }
}

export async function openStakeTransferFromPosition(page: Page, netuid: number): Promise<void> {
    await page.getByRole('button', { name: UI_TEXT.stakedPositions, exact: true }).click();
    await expect(page.getByRole('heading', { name: UI_TEXT.stakedPositions, exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
    const position = page.getByRole('button', { name: new RegExp(`SN${netuid}$`) });
    await expect(position).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await position.click();
    const actions = page.getByRole('dialog');
    await expect(actions).toBeVisible();
    await actions.getByRole('button', { name: STAKING_UI_TEXT.transfer, exact: true }).click();
    await expect(page.getByPlaceholder(STAKING_UI_TEXT.destinationAccountPlaceholder, { exact: true })).toBeVisible({
        timeout: E2E_UI_SETTLE_TIMEOUT_MS,
    });
}

export function stakingFooterButton(page: Page) {
    return page.locator('.screen-footer').getByRole('button');
}

export function stakingAmountCard(page: Page, inputLabel: 'Source amount' | 'Destination amount'): Locator {
    return page.locator('.card').filter({ has: page.getByRole('textbox', { name: inputLabel }) });
}

export async function expectStakingToken(
    page: Page,
    inputLabel: 'Source amount' | 'Destination amount',
    tokenName: string,
): Promise<void> {
    await expect(stakingAmountCard(page, inputLabel).locator('.stake-token-chip')).toContainText(tokenName);
}

export async function openStakingTokenPicker(
    page: Page,
    inputLabel: 'Source amount' | 'Destination amount',
): Promise<Locator> {
    await stakingAmountCard(page, inputLabel).locator('.stake-token-chip').click();
    const dialog = page.getByRole('dialog').last();
    await expect(dialog).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    return dialog;
}

/** Extracts the token name from a picker row's visible text ("<icon>\n<name>\nSN <netuid>\n<amount>"). */
function tokenNameFromRowText(rowText: string, netuid: number): string {
    const lines = rowText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    const netuidIndex = lines.findIndex((line) => line === `SN ${netuid}`);
    if (netuidIndex < 1) throw new Error(`Picker row has no name above "SN ${netuid}": ${JSON.stringify(rowText)}`);
    return lines[netuidIndex - 1];
}

export async function selectStakingSubnet(
    page: Page,
    inputLabel: 'Source amount' | 'Destination amount',
    netuid: number,
): Promise<void> {
    const dialog = await openStakingTokenPicker(page, inputLabel);
    const option = dialog.getByRole('button').filter({ hasText: `SN ${netuid}` });
    // The row's own text is the contract: the token name is the line directly above "SN <netuid>".
    // Reading it that way keeps this helper working across every picker, including the ones that
    // render their rows themselves, and survives styling-class renames.
    const tokenName = tokenNameFromRowText(await option.innerText(), netuid);
    await option.click();
    await expect(dialog).not.toBeVisible();
    await expectStakingToken(page, inputLabel, tokenName);
}

export async function selectAvailableTao(
    page: Page,
    inputLabel: 'Source amount' | 'Destination amount',
): Promise<void> {
    const dialog = await openStakingTokenPicker(page, inputLabel);
    // The row states its free balance beside the label, as every other row in the picker does, so
    // its accessible name is "Available TAO <amount>" rather than the label alone.
    await dialog.getByRole('button', { name: STAKING_UI_TEXT.availableTao }).first().click();
    await expect(dialog).not.toBeVisible();
    await expectStakingToken(page, inputLabel, STAKING_UI_TEXT.availableTao);
}

export async function selectStakingSourceValidator(page: Page, hotkeyAddress: string): Promise<void> {
    const validatorPill = stakingAmountCard(page, STAKING_UI_TEXT.sourceAmount).locator('.validator-pill');
    if ((await validatorPill.count()) === 0) return;
    await validatorPill.click();
    const dialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.selectValidatorTitle });
    await expect(dialog).toBeVisible({ timeout: E2E_UI_SETTLE_TIMEOUT_MS });
    await dialog
        .getByRole('button')
        .filter({ hasText: hotkeyAddress.slice(0, 8) })
        .click();
    await expect(dialog).not.toBeVisible();
}

export async function openAdvancedStakingSettings(page: Page): Promise<Locator> {
    await page.getByRole('button', { name: STAKING_UI_TEXT.advancedSettings }).click();
    const dialog = page.getByRole('dialog', { name: STAKING_UI_TEXT.advancedSettings });
    await expect(dialog).toBeVisible();
    return dialog;
}

export async function applyAdvancedStakingSettings(dialog: Locator): Promise<void> {
    await dialog.getByRole('button', { name: STAKING_UI_TEXT.apply, exact: true }).click();
    await expect(dialog).not.toBeVisible();
}
