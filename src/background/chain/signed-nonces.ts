import { DEFAULT_BLOCK_TIME_SECONDS } from '../../shared/constants';
import { EARLIER_MAY_BE_DONE_ERROR, EARLIER_SETTLING_ERROR } from '../../shared/tx-messages';
import type { OrderToSign } from './types';

/** Twice the time of a block: an era counted with it is over by any clock. */
export const LANDING_MS_PER_BLOCK = 2 * DEFAULT_BLOCK_TIME_SECONDS * 1_000;

/** A transaction as it was signed, which may go through until `until`. */
export interface SignedOrder {
    hash: string;
    nonce: number;
    until: number;
    /** When its blocks are over by the clock, each counted once: no node tells its end before. */
    by: number;
    /** The last block that can hold it, by the node it was sent to. */
    lastBlock: number;
    /** Of an envelope at `nonce`: the transaction that it opens on, at the next one. */
    inner?: string;
    /** An envelope hides it: no pool counts it. */
    isSealed?: boolean;
    /** It may bring something to another account. */
    paysOthers?: boolean;
    /** A block refused it, by the word of one node. */
    isDoubted?: boolean;
    /** Its owner was told, as they ordered from another account, that it may still go through. */
    told?: boolean;
}

export type SignedOrders = Record<string, SignedOrder[]>;

/** Why nothing is signed, as a key of the catalogs. */
export type NonceRefusal = typeof EARLIER_MAY_BE_DONE_ERROR | typeof EARLIER_SETTLING_ERROR;

const mayLand = ({ until }: SignedOrder): boolean => until > Date.now();
const lowest = (orders: SignedOrder[]): number => Math.min(...orders.map(({ nonce }) => nonce));
const hashesOf = ({ hash, inner }: SignedOrder): string[] => (inner ? [hash, inner] : [hash]);

/** What a node holds of a chain: its last final block, and the nonce of an account there. */
export interface HeldChain {
    finalized: number;
    nonce: number;
}

/** Whether the order can go through no more: its last block is final, and its nonce was not spent. */
const isExpired = ({ nonce, lastBlock, by }: SignedOrder, chain: HeldChain): boolean =>
    chain.nonce <= nonce && chain.finalized > lastBlock && Date.now() >= by;

const expiredWhen = (isOver: (order: SignedOrder) => boolean, orders: SignedOrder[]): SignedOrder[] =>
    orders.map((order) => (mayLand(order) && isOver(order) ? { ...order, until: 0 } : order));

/** What is left of it once the chain spent the nonces below `next`: of an envelope, spent alone, what it opens on. */
function afterSpending(order: SignedOrder, next: number): SignedOrder[] {
    if (order.nonce >= next) return [order];
    const { inner, ...envelope } = order;
    return inner && order.nonce + 1 === next ? [{ ...envelope, hash: inner, nonce: next, isSealed: true }] : [];
}

/**
 * What each signer sent and that no block showed yet. The next order of a signer takes the nonce of one that ended without
 * its block, so that one of the two goes through at most. Two orders of one kind exclude each other, but not an envelope and
 * a lone order: what the envelope opens on, one nonce above, could follow the other. No clock ends one: a computer that slept
 * saw nothing go through, and a chain that stopped takes it late.
 */
export class SignedNonces {
    private orders: SignedOrders = {};
    /** The orders still followed: one asked meanwhile is another order, which the node counts after them. */
    private readonly followed = new Set<string>();

    /** What is written on disk, and read again by the next worker. */
    saved(): SignedOrders {
        return this.orders;
    }

    /** Those of a former worker, before the ones that this one opened meanwhile. */
    restore(saved: unknown): void {
        const former = readOrders(saved);
        const signers = new Set([...Object.keys(former), ...Object.keys(this.orders)]);
        this.orders = Object.fromEntries(
            [...signers].map((signer) => [signer, [...(former[signer] ?? []), ...(this.orders[signer] ?? [])]]),
        );
    }

    /** With the wallet that signed them. */
    forget(): void {
        this.orders = {};
        this.followed.clear();
    }

    /** Before the order leaves. */
    open(signer: string, order: SignedOrder): void {
        this.change(signer, (orders) => [...orders, order]);
        this.followed.add(order.hash);
    }

    /** The order never left. */
    drop(hash: string): void {
        this.changeAll((orders) => {
            const last = orders.map((order) => order.hash).lastIndexOf(hash);
            return orders.filter((_, i) => i !== last);
        });
    }

    follow(hash: string): void {
        this.followed.add(hash);
    }

    /** Nobody follows the order any more. It speaks for those past their time, whose nonce is its own or a later one: had they
     *  gone through, it cannot. */
    end(hash: string): void {
        this.followed.delete(hash);
        this.changeAll((orders) => {
            const own = orders.find((order) => order.hash === hash);
            return own ? orders.filter((order) => order === own || mayLand(order) || order.nonce < own.nonce) : orders;
        });
    }

    /** A block took the transaction `hash`: no other at its nonce can go through any more. */
    seen(hash: string): void {
        this.changeAll((orders) => {
            const own = orders.find((order) => hashesOf(order).includes(hash));
            if (!own) return orders;
            // Who follows an envelope follows what it opens on.
            if (own.inner && this.followed.has(own.hash)) this.followed.add(own.inner);
            const next = own.nonce + (own.hash === hash ? 1 : 2);
            return orders.flatMap((order) => (order.nonce < own.nonce ? [order] : afterSpending(order, next)));
        });
    }

    /** Whether another order shares the nonce of the transaction `hash`: a block took one of them alone. */
    hasRival(hash: string): boolean {
        return Object.values(this.orders).some((orders) => {
            const own = orders.find((order) => hashesOf(order).includes(hash));
            return !!own && orders.some((order) => order !== own && order.nonce === own.nonce);
        });
    }

    /** One node says that a block refused the transaction `hash`, which its owner takes for its end. */
    doubt(hash: string): void {
        this.changeAll((orders) =>
            orders.map((order) =>
                hashesOf(order).includes(hash) && !order.isDoubted ? { ...order, isDoubted: true, told: false } : order,
            ),
        );
    }

    /** Frees the nonces of the orders of `signer` that expired. Whether there was one. */
    release(signer: string, chain: HeldChain): boolean {
        const before = this.orders;
        this.change(signer, (orders) => expiredWhen((order) => isExpired(order, chain), orders));
        return this.orders !== before;
    }

    /** What the clock leaves to the transaction `hash`. */
    msLeft(hash: string): number {
        const order = Object.values(this.orders)
            .flat()
            .find((order) => hashesOf(order).includes(hash));
        return order ? Math.max(0, order.by - Date.now()) : 0;
    }

    /** No block of its time took the content `hash` of an envelope: an order of either kind may take its nonce. */
    expire(hash: string): void {
        this.changeAll((orders) => expiredWhen((order) => hashesOf(order).includes(hash), orders));
    }

    /** Whether the signer has an order that ended without its block. */
    hasEnded(signer: string): boolean {
        return this.ended(this.orders[signer] ?? []).length > 0;
    }

    /**
     * The nonce of the next order, or why none is signed. `next` is what the node counts to, its pool included, `spent` what
     * the chain itself spent. While an envelope is followed, another order would take the nonce of what it opens on, or go
     * after it once the key of the shield has changed. One kept above the nonce given could follow the new order while it may
     * go through, and one kept at the nonce of an order still followed may go through in its place. One kept below what is
     * spent may have gone through, which its owner hears once, however long ago it was signed: a next step leaves it there.
     */
    take(
        signer: string,
        next: number,
        spent: number,
        { isEnvelope = false, isNextStep = false }: Pick<OrderToSign, 'isEnvelope' | 'isNextStep'> = {},
    ): number | NonceRefusal {
        const own = this.orders[signer] ?? [];
        const kept = this.ended(isNextStep ? this.unspent(own, spent) : own);
        const followed = own.filter(this.isFollowed);
        if (followed.some(({ inner, isSealed }) => inner || isSealed)) return EARLIER_SETTLING_ERROR;
        if (kept.length === 0) return next;
        if (kept.some((order) => followed.some(({ nonce }) => nonce === order.nonce))) return EARLIER_SETTLING_ERROR;
        const nonce = lowest(kept);
        const mayFollow = (taken: number) => kept.some((order) => order.nonce > taken && mayLand(order));
        if (next < nonce) return mayFollow(next) ? EARLIER_SETTLING_ERROR : next;
        if (spent > nonce) {
            const before = this.orders[signer].length;
            this.change(signer, (orders) => this.unspent(orders, spent));
            const isOver = (this.orders[signer]?.length ?? 0) < before;
            return isOver ? EARLIER_MAY_BE_DONE_ERROR : this.take(signer, next, spent, { isEnvelope });
        }
        // For an envelope, one that the node counts may have gone through: the nonce of what it opens on would then be free.
        const holds = (order: SignedOrder) =>
            !order.inner === isEnvelope && (mayLand(order) || (isEnvelope && next !== nonce));
        return mayFollow(nonce) || kept.some(holds) ? EARLIER_SETTLING_ERROR : nonce;
    }

    /** The nonce that `take` gives once the signer heard of the earlier order: a review is held to it. */
    review(signer: string, next: number, spent: number): number {
        const kept = this.ended(this.unspent(this.orders[signer] ?? [], spent));
        return Math.min(next, lowest(kept));
    }

    /**
     * Whether another signer of the same chain has an order that may go through beside the next one of `signer`, its owner not
     * told of it: one that they take for refused, or, before a call that `takesAll` this account holds, one that may bring it
     * more. It is said once.
     */
    otherMayLand(signer: string, takesAll: boolean): boolean {
        const chain = signer.slice(0, signer.indexOf(':') + 1);
        const isNews = (order: SignedOrder) =>
            mayLand(order) && !order.told && !!(order.isDoubted || (takesAll && order.paysOthers));
        const others = Object.keys(this.orders).filter(
            (other) => other !== signer && other.startsWith(chain) && this.orders[other].some(isNews),
        );
        for (const other of others)
            this.change(other, (orders) => orders.map((order) => (isNews(order) ? { ...order, told: true } : order)));
        return others.length > 0;
    }

    private isFollowed = ({ hash }: SignedOrder): boolean => this.followed.has(hash);

    /** Those that nobody follows any more. */
    private ended(orders: SignedOrder[]): SignedOrder[] {
        return orders.filter((order) => !this.isFollowed(order));
    }

    private unspent(orders: SignedOrder[], next: number): SignedOrder[] {
        return orders.flatMap((order) => (this.isFollowed(order) ? [order] : afterSpending(order, next)));
    }

    private changeAll(to: (orders: SignedOrder[]) => SignedOrder[]): void {
        for (const signer of Object.keys(this.orders)) this.change(signer, to);
    }

    private change(signer: string, to: (orders: SignedOrder[]) => SignedOrder[]): void {
        const { [signer]: orders = [], ...others } = this.orders;
        const changed = to(orders);
        if (changed.length === orders.length && changed.every((order, i) => order === orders[i])) return;
        this.orders = changed.length > 0 ? { ...others, [signer]: changed } : others;
    }
}

/** What a former worker wrote, without what is not an order. */
function readOrders(saved: unknown): SignedOrders {
    if (typeof saved !== 'object' || saved === null) return {};
    const isOrder = (order: SignedOrder | null) =>
        typeof order?.hash === 'string' &&
        [order.nonce, order.until, order.by, order.lastBlock].every((value) => Number.isSafeInteger(value));
    return Object.fromEntries(
        Object.entries(saved)
            .map(([signer, orders]) => [signer, Array.isArray(orders) ? orders.filter(isOrder) : []] as const)
            .filter(([, orders]) => orders.length > 0),
    );
}
