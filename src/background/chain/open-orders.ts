/**
 * The orders that the wallet sent and whose end no block showed, kept from one worker to the next. They decide the nonce of
 * the next one: see `SignedNonces`.
 */
import { toHex } from '@polkadot-api/utils';
import { getLocalStorageValue, removeLocalStorageValue, setLocalStorageValue } from '../../platform/storage';
import { canonicalizeAccountAddress } from '../../shared/identity';
import { debug, errDetail } from '../../shared/logger';
import { OTHER_NODE_LOOKS_MS, OTHER_NODE_WAIT_MS } from '../../shared/constants';
import { STORAGE_KEYS } from '../../shared/storage-keys';
import { EARLIER_SETTLING_ERROR, OTHER_ACCOUNT_SETTLING_ERROR } from '../../shared/tx-messages';
import { sleep } from '../../shared/utils';
import { verifyInnerTransaction, type InnerTxVerifyResult } from '../mev-verify';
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
    /** For how many blocks it may go through, and the last of them. */
    era: number;
    lastBlock: number;
    /** When it was written, by the clock of the wallet, or else as it leaves: its blocks count from there. */
    since?: number;
    /** Of an envelope: the transaction that it opens on, at the next nonce. */
    inner?: string;
    isSealed?: boolean;
    paysOthers?: boolean;
}

const orders = new SignedNonces();
let restored: Promise<boolean> | null = null;
/** Something is not on disk yet. */
let isUnsaved = false;

/** Whether what a former worker left is known. A read that failed is made again by the next call. */
function restore(): Promise<boolean> {
    restored ??= getLocalStorageValue<unknown>(STORAGE_KEYS.signedOrders)
        .then((saved) => {
            orders.restore(saved);
            return true;
        })
        .catch((err: unknown) => {
            debug('[open-orders]', 'read failed', errDetail(err));
            restored = null;
            return false;
        });
    return restored;
}

function save(): Promise<void> {
    const saved = orders.saved();
    return Object.keys(saved).length > 0
        ? setLocalStorageValue(STORAGE_KEYS.signedOrders, saved)
        : removeLocalStorageValue(STORAGE_KEYS.signedOrders);
}

/** Changes them, on disk too: without it, they are known until the worker ends. Nothing is written over what was not read. */
async function change<T>(to: () => T): Promise<T> {
    const isKnown = await restore();
    const before = orders.saved();
    const result = to();
    isUnsaved ||= orders.saved() !== before;
    if (isUnsaved && isKnown)
        await save()
            .then(() => void (isUnsaved = false))
            .catch((err: unknown) => debug('[open-orders]', 'write failed', errDetail(err)));
    return result;
}

const signerOf = (genesisHash: string, address: string): string =>
    `${genesisHash.toLowerCase()}:${canonicalizeAccountAddress(address) ?? address}`;

/** They are about to leave: from here they may go through, whatever is answered. */
export function ordersOpened(sent: SentOrder[]): Promise<void> {
    return change(() => {
        for (const { genesisHash, address, era, since = Date.now(), ...order } of sent) {
            const time = era * LANDING_MS_PER_BLOCK;
            orders.open(signerOf(genesisHash, address), { ...order, by: since + time / 2, until: since + time });
        }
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

/** What other nodes are asked of the orders that ran. */
const readings = new Set<Promise<void>>();

/**
 * What a block says of the transaction, which took its nonce unless the outcome is unknown. Refused there, or done beside
 * another order at its nonce, it keeps that nonce until another node says the same, where the chain has one.
 */
export async function orderRan(
    chain: Pick<ChainHandle, 'otherNode' | 'onOtherNode'>,
    hash: string,
    { dispatchOutcome: outcome = 'unknown', blockHash }: Pick<InnerTxVerifyResult, 'dispatchOutcome' | 'blockHash'>,
): Promise<void> {
    if (outcome === 'unknown' || !blockHash) return;
    await restore();
    const isSure = outcome === 'success' && !orders.hasRival(hash);
    if (isSure || !chain.otherNode) return change(() => orders.seen(hash));
    if (outcome === 'failure') await change(() => orders.doubt(hash));
    const reading: Promise<void> = chain
        .onOtherNode(async (other) => {
            for (const ms of OTHER_NODE_LOOKS_MS) {
                await sleep(ms);
                const held = await verifyInnerTransaction(other, blockHash, hash, true);
                if (held.found) return held.dispatchOutcome;
            }
        })
        .then((said) => (said === outcome ? change(() => orders.seen(hash)) : undefined))
        .catch((err: unknown) => debug('[open-orders]', 'another node did not answer', errDetail(err)))
        .finally(() => readings.delete(reading));
    readings.add(reading);
}

/**
 * Each block that could hold the content of an envelope is final without it, says the node in use. Once the clock of the
 * wallet leaves it no time either, which is waited for, the next order of either kind takes its nonce.
 */
export async function orderAbsent(hash: string): Promise<void> {
    await restore();
    await sleep(orders.msLeft(hash));
    await change(() => orders.expire(hash));
}

/** What another node is asked of the signers whose orders ended. */
const releases = new Map<string, Promise<boolean>>();

/**
 * Frees the orders of `address` that expired, as another node holds the chain. No one new is shown the account. An answer
 * that takes over `OTHER_NODE_WAIT_MS` serves the order asked after this one.
 */
async function release(chain: AskedChain, signer: string, address: string): Promise<boolean> {
    if (!orders.hasEnded(signer) || !chain.otherNode?.isSameOperator) return false;
    const reading =
        releases.get(signer) ??
        chain
            .onOtherNode(async (other) => {
                const head = (await other.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
                const [header, account] = await Promise.all([
                    other.request(RPC_METHODS.chain_getHeader, [head]) as Promise<{ number: string }>,
                    other.getStorage(PALLETS.System, STORAGE.System.Account, [address], head) as Promise<{
                        nonce: number;
                    }>,
                ]);
                return { finalized: Number(header.number), nonce: Number(account.nonce) };
            })
            .then((held) => change(() => orders.release(signer, held)))
            .catch((err: unknown) => {
                debug('[open-orders]', 'another node did not answer', errDetail(err));
                return false;
            })
            .finally(() => releases.delete(signer));
    releases.set(signer, reading);
    return Promise.race([reading, sleep(OTHER_NODE_WAIT_MS).then(() => false)]);
}

/** With the wallet that signed them. */
export function forgetOrders(): Promise<void> {
    readings.clear();
    return change(() => orders.forget());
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

type AskedChain = Pick<
    ChainHandle,
    'genesisHash' | 'request' | 'getStorage' | 'decodeCallRecursive' | 'otherNode' | 'onOtherNode'
>;

/**
 * The nonce of the next transaction of `address`: what the node counts to, unless an order that ended without its block keeps
 * its own. Throws, for an order about to be signed, what its signer has to hear first.
 */
export async function nextNonce(chain: AskedChain, address: string, order?: OrderToSign): Promise<number> {
    const signer = signerOf(chain.genesisHash, address);
    if (order && readings.size > 0) await Promise.race([Promise.all(readings), sleep(OTHER_NODE_WAIT_MS)]);
    const [next] = await Promise.all([
        chain.request(RPC_METHODS.system_accountNextIndex, [address]) as Promise<number>,
        restore(),
    ]);
    const isPressed = !!order && !order.isNextStep;
    const isAll = isPressed && !!order.callData && takesAll(chain.decodeCallRecursive(toHex(order.callData)));
    if (isPressed && (await change(() => orders.otherMayLand(signer, isAll))))
        throw refusal(OTHER_ACCOUNT_SETTLING_ERROR);
    let spent = 0;
    if (orders.hasEnded(signer)) {
        const account = await chain.getStorage(PALLETS.System, STORAGE.System.Account, [address]);
        spent = Number((account as { nonce: number }).nonce);
    }
    if (!order) return orders.review(signer, next, spent);
    const take = () => change(() => orders.take(signer, next, spent, order));
    let taken = await take();
    if (taken === EARLIER_SETTLING_ERROR && (await release(chain, signer, address))) taken = await take();
    if (typeof taken === 'string') throw refusal(taken);
    return taken;
}

const refusal = (i18nKey: string): Error =>
    Object.assign(new Error('Another transaction of the wallet may go through.'), { i18nKey });
