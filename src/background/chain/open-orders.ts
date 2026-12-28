/**
 * The orders that the wallet sent and whose end no block showed, kept from one worker to the next. They decide the nonce of
 * the next one: see `SignedNonces`.
 */
import { toHex } from '@polkadot-api/utils';
import { getLocalStorageValue, removeLocalStorageValue, setLocalStorageValue } from '../../platform/storage';
import { canonicalizeAccountAddress } from '../../shared/identity';
import { debug, errDetail } from '../../shared/logger';
import { STORAGE_KEYS } from '../../shared/storage-keys';
import { OTHER_ACCOUNT_SETTLING_ERROR } from '../../shared/tx-messages';
import type { DispatchOutcome } from '../signing/dispatch';
import { RPC_METHODS } from './consts';
import { CALLS, PALLETS, STORAGE } from './pallets';
import { LANDING_MS_PER_BLOCK, SignedNonces } from './signed-nonces';
import type { ChainHandle, OrderToSign, RawDecodedCall } from './types';

/** An order as it leaves. */
export interface SentOrder {
    genesisHash: string;
    address: string;
    hash: string;
    nonce: number;
    /** For how many blocks it may go through. */
    era: number;
    /** Of an envelope: the transaction that it opens on, at the next nonce. */
    inner?: string;
    isSealed?: boolean;
    paysOthers?: boolean;
}

const orders = new SignedNonces();
let restored: Promise<void> | null = null;

function restore(): Promise<void> {
    restored ??= getLocalStorageValue<unknown>(STORAGE_KEYS.signedOrders)
        .then((saved) => orders.restore(saved))
        .catch((err: unknown) => debug('[open-orders]', 'read failed', errDetail(err)));
    return restored;
}

function save(): Promise<void> {
    const saved = orders.saved();
    return Object.keys(saved).length > 0
        ? setLocalStorageValue(STORAGE_KEYS.signedOrders, saved)
        : removeLocalStorageValue(STORAGE_KEYS.signedOrders);
}

/** Changes them, on disk too: without it, they are known until the worker ends. */
async function change<T>(to: () => T): Promise<T> {
    await restore();
    const before = orders.saved();
    const result = to();
    if (orders.saved() !== before)
        await save().catch((err: unknown) => debug('[open-orders]', 'write failed', errDetail(err)));
    return result;
}

const signerOf = (genesisHash: string, address: string): string =>
    `${genesisHash.toLowerCase()}:${canonicalizeAccountAddress(address) ?? address}`;

/** They are about to leave: from here they may go through, whatever is answered. */
export function ordersOpened(sent: SentOrder[]): Promise<void> {
    return change(() => {
        for (const { genesisHash, address, era, ...order } of sent)
            orders.open(signerOf(genesisHash, address), { ...order, until: Date.now() + era * LANDING_MS_PER_BLOCK });
    });
}

/** They stayed in the wallet. */
export function ordersDropped(sent: SentOrder[]): Promise<void> {
    return change(() => sent.forEach(({ hash }) => orders.drop(hash)));
}

/** Nobody follows them any more: those that no block showed keep their nonce. */
export function ordersEnded(sent: Pick<SentOrder, 'hash'>[]): Promise<void> {
    return change(() => sent.forEach(({ hash }) => orders.end(hash)));
}

/** Someone waits for the block of the transaction, once its envelope is open. */
export function orderFollowed(hash: string): void {
    orders.follow(hash);
}

/** What a block says of the transaction, which took its nonce unless the outcome is unknown. */
export async function orderRan(hash: string, outcome: DispatchOutcome['outcome'] = 'unknown'): Promise<void> {
    if (outcome !== 'unknown') await change(() => orders.seen(hash));
}

/** With the wallet that signed them. */
export function forgetOrders(): Promise<void> {
    return change(() => orders.restore(null));
}

/** The calls that take all that is there as they run, whatever was reviewed. */
const TAKES_ALL: ReadonlySet<string> = new Set([
    CALLS.Balances.transfer_all,
    CALLS.SubtensorModule.remove_stake_full_limit,
    'unstake_all',
    'unstake_all_alpha',
]);

const takesAll = ({ methodName, innerCalls = [] }: RawDecodedCall): boolean =>
    TAKES_ALL.has(methodName) || innerCalls.some(takesAll);

const PAYS_ITS_SIGNER: ReadonlySet<string> = new Set([PALLETS.Lending, PALLETS.LimitOrders, PALLETS.MevShield]);

/** Whether a call may bring something to an account other than its signer's: a stake, a swap, a claim or a position does not. */
export function paysOthers({ palletName, methodName, innerCalls = [] }: RawDecodedCall): boolean {
    if (palletName === PALLETS.Utility) return innerCalls.some(paysOthers);
    if (palletName === PALLETS.SubtensorModule) return /^(transfer|swap_coldkey)/.test(methodName);
    return !PAYS_ITS_SIGNER.has(palletName);
}

/**
 * The nonce of the next transaction of `address`: what the node counts to, unless an order that ended without its block keeps
 * its own. Throws, for an order about to be signed, what its signer has to hear first.
 */
export async function nextNonce(
    chain: Pick<ChainHandle, 'genesisHash' | 'request' | 'getStorage' | 'decodeCallRecursive'>,
    address: string,
    order?: OrderToSign,
): Promise<number> {
    const signer = signerOf(chain.genesisHash, address);
    const [next] = await Promise.all([
        chain.request(RPC_METHODS.system_accountNextIndex, [address]) as Promise<number>,
        restore(),
    ]);
    const isAll = !!order?.callData && takesAll(chain.decodeCallRecursive(toHex(order.callData)));
    if (order && (await change(() => orders.otherMayLand(signer, isAll)))) throw refusal(OTHER_ACCOUNT_SETTLING_ERROR);
    let spent = 0;
    if (orders.hasEnded(signer)) {
        const account = await chain.getStorage(PALLETS.System, STORAGE.System.Account, [address]);
        spent = Number((account as { nonce: number }).nonce);
    }
    if (!order) return orders.review(signer, next, spent);
    const taken = await change(() => orders.take(signer, next, spent, !!order.isEnvelope));
    if (typeof taken === 'string') throw refusal(taken);
    return taken;
}

const refusal = (i18nKey: string): Error =>
    Object.assign(new Error('Another transaction of the wallet may go through.'), { i18nKey });
