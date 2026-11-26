import { E2E_ALICE_ADDRESS, E2E_BOB_ADDRESS } from '../fixtures/config';
import { getPopupState } from '../pages/popup';
import { readProxyOperation, WalletProxyPage } from '../pages/proxy';
import { test, expect } from '../testbed/test';

const PROXY_TYPE = 'Any';
const PROXY_DELAY = 0;

function expectFeePayer(
    events: Awaited<ReturnType<typeof readProxyOperation>>['events'],
    expectedAddress: string,
): void {
    const fee = events.find((event) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid');
    expect((fee?.data as Record<string, unknown>).who).toBe(expectedAddress);
}

test.describe('Wallet proxy primitives', () => {
    test.describe.configure({ mode: 'serial', retries: 0 });

    /**
     * Description:
     * Creates and revokes an Any proxy through the wallet UI and verifies its exact chain effects.
     *
     * Steps:
     * 1. Set up Alice and Bob in a fresh wallet profile.
     * 2. Create an Alice-to-Bob proxy with zero delay.
     * 3. Verify the relationship, event, nonce, fee payer, and reserved deposit.
     * 4. Revoke the proxy from its details screen.
     * 5. Verify the relationship is gone and the deposit is returned.
     */
    test('creates and revokes a zero-delay proxy', async ({ extension, chain, wallet }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [
            { label: 'Alice', pair: chain.devPair('alice') },
            { label: 'Bob', pair: chain.devPair('bob') },
        ]);
        const proxyPage = await WalletProxyPage.open(extension, 'proxy-create');
        const before = {
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };

        await proxyPage.createProxy('Alice', E2E_BOB_ADDRESS);
        const created = await readProxyOperation(proxyPage.page, chain);
        expect(
            created.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyAdded'),
        ).toHaveLength(1);
        expectFeePayer(created.events, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([
            { delegate: E2E_BOB_ADDRESS, proxyType: PROXY_TYPE, delay: PROXY_DELAY },
        ]);
        const afterCreate = {
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        expect(afterCreate.nonce).toBe(before.nonce + 1);
        expect(afterCreate.balance.reserved).toBeGreaterThan(before.balance.reserved);
        expect(before.balance.free - afterCreate.balance.free).toBe(
            afterCreate.balance.reserved - before.balance.reserved + created.actualFeeRao,
        );

        await proxyPage.openCreatedProxyDetails();
        await proxyPage.revokeProxy('Bob');
        const revoked = await readProxyOperation(proxyPage.page, chain);
        expect(
            revoked.events.filter((event) => event.section === 'proxy' && event.method === 'ProxyRemoved'),
        ).toHaveLength(1);
        expectFeePayer(revoked.events, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(E2E_ALICE_ADDRESS)).toEqual([]);
        const afterRevoke = {
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        expect(afterRevoke.nonce).toBe(before.nonce + 2);
        expect(afterRevoke.balance.reserved).toBe(before.balance.reserved);
        expect(before.balance.free - afterRevoke.balance.free).toBe(created.actualFeeRao + revoked.actualFeeRao);
        await proxyPage.close();
    });

    /**
     * Description:
     * Creates and destroys an Any pure proxy and verifies that its deposit is returned.
     *
     * Steps:
     * 1. Set up Alice in a fresh wallet profile.
     * 2. Create an Any pure proxy controlled by Alice.
     * 3. Verify its address, relationship, event, nonce, and reserved deposit.
     * 4. Open the pure proxy account and destroy it.
     * 5. Verify its chain state is removed and the deposit is returned.
     */
    test('creates and destroys a pure proxy', async ({ extension, chain, wallet }) => {
        await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Alice', pair: chain.devPair('alice') }]);
        const proxyPage = await WalletProxyPage.open(extension, 'pure-proxy-create');
        const before = {
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };

        await proxyPage.createPureProxy('Alice', 'Stage 4 Pure');
        const created = await readProxyOperation(proxyPage.page, chain);
        const pureCreated = created.events.filter(
            (event) => event.section === 'proxy' && event.method === 'PureCreated',
        );
        expect(pureCreated).toHaveLength(1);
        const pureData = pureCreated[0].data as Record<string, unknown>;
        const pureAddress = String(pureData.pure);
        expect(pureData.who).toBe(E2E_ALICE_ADDRESS);
        expect((pureData.proxy_type as { type: string }).type).toBe(PROXY_TYPE);
        expectFeePayer(created.events, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(pureAddress)).toEqual([
            { delegate: E2E_ALICE_ADDRESS, proxyType: PROXY_TYPE, delay: PROXY_DELAY },
        ]);
        const afterCreate = {
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        expect(afterCreate.nonce).toBe(before.nonce + 1);
        expect(afterCreate.balance.reserved).toBeGreaterThan(before.balance.reserved);

        await proxyPage.openCreatedPureProxyDetails();
        const stateAfterCreate = await getPopupState(proxyPage.page);
        expect(stateAfterCreate.accounts).toEqual(
            expect.arrayContaining([expect.objectContaining({ address: pureAddress, label: 'Stage 4 Pure' })]),
        );
        await proxyPage.destroyPureProxy();
        const destroyed = await readProxyOperation(proxyPage.page, chain);
        expect(
            destroyed.events.filter((event) => event.section === 'proxy' && event.method === 'PureKilled'),
        ).toHaveLength(1);
        expectFeePayer(destroyed.events, E2E_ALICE_ADDRESS);
        expect(await chain.proxyRelationships(pureAddress)).toEqual([]);
        const afterDestroy = {
            balance: await chain.accountBalance(E2E_ALICE_ADDRESS),
            nonce: await chain.accountNonce(E2E_ALICE_ADDRESS),
        };
        expect(afterDestroy.nonce).toBe(before.nonce + 2);
        expect(afterDestroy.balance.reserved).toBe(before.balance.reserved);
        expect(before.balance.free - afterDestroy.balance.free).toBe(created.actualFeeRao + destroyed.actualFeeRao);
        await proxyPage.close();
    });
});
