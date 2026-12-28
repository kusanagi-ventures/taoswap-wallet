import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLIER_MAY_BE_DONE_ERROR, EARLIER_SETTLING_ERROR } from '../../../shared/tx-messages';
import { pending_guard as pendingGuard } from '../../__fixtures__/pending_guard_vectors.json';
import { LANDING_MS_PER_BLOCK, SignedNonces, type SignedOrder } from '../signed-nonces';

const [ALICE, BOB, ELSEWHERE] = ['0xmain:0xa1', '0xmain:0xb0', '0xtest:0xb0'];
const MINUTE = 60_000;
const [OVER, SETTLING] = [EARLIER_MAY_BE_DONE_ERROR, EARLIER_SETTLING_ERROR] as const;

let nonces: SignedNonces;
beforeEach(() => {
    vi.useFakeTimers();
    nonces = new SignedNonces();
});
afterEach(() => vi.useRealTimers());

const order = (nonce: number, more: Partial<SignedOrder> = {}): SignedOrder => ({
    hash: `0x${nonce}`,
    nonce,
    until: Date.now() + 10 * MINUTE,
    by: Date.now(),
    lastBlock: 1_000,
    ...more,
});
/** An order that left, and that nobody follows any more. */
function lost(nonce: number, more: Partial<SignedOrder> = {}, signer = ALICE) {
    const sent = order(nonce, more);
    nonces.open(signer, sent);
    nonces.end(sent.hash);
}
const lone = (next: number, spent = 5) => nonces.take(ALICE, next, spent);
const envelope = (next: number, spent = 5) => nonces.take(ALICE, next, spent, { isEnvelope: true });
const step = (next: number, spent = 5) => nonces.take(ALICE, next, spent, { isNextStep: true });

describe('the nonce of the next order', () => {
    it.each(pendingGuard)('$name', ({ nonce, deadline: lastBlock, chain_nonce: spent, finalized, verdict }) => {
        lost(nonce, { lastBlock });
        expect(nonces.release(ALICE, { finalized, nonce: spent })).toBe(verdict === 'expired');
        const waits = verdict === 'pending' && spent < nonce;
        expect(lone(spent, spent)).toBe(verdict === 'landed' ? OVER : waits ? SETTLING : spent);
    });

    it('is the one of an order that ended without its block, whatever the node counts, until the chain spent it', () => {
        expect(lone(5)).toBe(5);
        lost(5);
        expect([lone(5), lone(6), lone(7), nonces.review(ALICE, 6, 5)]).toEqual([5, 5, 5, 5]);
        expect(nonces.take(BOB, 6, 6), 'of another account').toBe(6);
        expect(nonces.take(ELSEWHERE, 6, 6), 'on another chain').toBe(6);
        expect(nonces.review(ALICE, 6, 6), 'as it will be, once its owner knows').toBe(6);
        expect([lone(6, 6), lone(6, 6)], 'it may be done, which is said once').toEqual([OVER, 6]);
    });

    it('is what the node counts while an order is followed, but for an envelope and what it opens on: the next one waits', () => {
        nonces.open(ALICE, order(5));
        expect([lone(6), envelope(6)]).toEqual([6, 6]);
        nonces.open(ALICE, order(6, { inner: '0xinner' }));
        expect([lone(7), envelope(7)]).toEqual([SETTLING, SETTLING]);
        nonces.seen('0x5');
        nonces.seen('0x6');
        nonces.end('0x6');
        expect(lone(7), 'its envelope is in a block, what it opens on is followed next').toBe(SETTLING);
        nonces.seen('0xinner');
        expect([lone(8), nonces.saved()]).toEqual([8, {}]);
        nonces.open(ALICE, order(8, { isSealed: true }));
        expect(lone(8), 'in the envelope of another account').toBe(SETTLING);
    });

    it('waits while an order that took the one of an earlier order is followed', () => {
        lost(5);
        nonces.open(ALICE, order(5, { hash: '0xagain' }));
        expect([lone(5), lone(6), lone(6, 6)]).toEqual([SETTLING, SETTLING, SETTLING]);
        nonces.end('0xagain');
        expect(lone(6)).toBe(5);
        nonces.seen('0xagain');
        expect([lone(6, 6), nonces.saved()], 'the first one cannot go through any more').toEqual([6, {}]);
    });

    it('is given to the next step of what was pressed, which leaves what there is to say to the next press', () => {
        lost(5);
        expect([step(6), step(6, 6), step(7, 7)]).toEqual([5, 6, 7]);
        expect([lone(7, 7), lone(7, 7)]).toEqual([OVER, 7]);
        lost(7);
        lost(9);
        expect([step(8, 8), lone(8, 8), step(8, 8)], 'one above it may still follow it').toEqual([
            SETTLING,
            OVER,
            SETTLING,
        ]);
    });

    it('waits while one kept above it may follow it', () => {
        lost(6);
        expect([lone(5), lone(6)]).toEqual([SETTLING, 6]);
        lost(7);
        expect(lone(6), 'two orders that ran side by side').toBe(SETTLING);
        vi.advanceTimersByTime(11 * MINUTE);
        expect([lone(5), lone(6)]).toEqual([5, 6]);
    });

    it('is shared by orders of one kind alone, until those of the other kind are past their time', () => {
        lost(5);
        expect([envelope(5), lone(5)]).toEqual([SETTLING, 5]);
        vi.advanceTimersByTime(11 * MINUTE);
        expect(envelope(5)).toBe(5);
        expect([envelope(6), lone(6)], 'the node counts it: it may have gone through').toEqual([SETTLING, 5]);
        lost(5, { hash: '0xsealed', inner: '0xinner' });
        expect([envelope(5), lone(5)]).toEqual([5, SETTLING]);
    });

    it('is, once the envelope alone is spent, the one of what it opens on', () => {
        lost(5, { inner: '0xinner' });
        expect([lone(6, 6), envelope(6, 6)]).toEqual([6, SETTLING]);
        expect(lone(7, 7)).toBe(OVER);
        lost(7, { inner: '0xinner' });
        expect([lone(9, 9), lone(9, 9)]).toEqual([OVER, 9]);
    });

    it('stays through any sleep: no clock tells that an order did not go through', () => {
        lost(5);
        vi.advanceTimersByTime(30 * 24 * 60 * MINUTE);
        expect([lone(6), lone(6, 6), lone(6, 6)]).toEqual([5, OVER, 6]);
    });

    it('is free again when the order never left, but not from an earlier one of the same bytes', () => {
        nonces.open(ALICE, order(5));
        nonces.drop('0x5');
        nonces.end('0x5');
        expect(nonces.saved()).toEqual({});
        lost(5);
        nonces.open(ALICE, order(5));
        nonces.drop('0x5');
        nonces.end('0x5');
        expect(lone(6)).toBe(5);
    });

    it('is kept by the last order sent, and by those that may still go through', () => {
        lost(5, { until: Date.now() + MINUTE });
        lost(5, { hash: '0xother' });
        vi.advanceTimersByTime(2 * MINUTE);
        lost(5, { hash: '0xagain' });
        expect(nonces.saved()[ALICE].map(({ hash }) => hash)).toEqual(['0xother', '0xagain']);
    });

    it('is read again by the next worker, which follows none, and never from what is not an order', () => {
        nonces.open(ALICE, order(5));
        const next = new SignedNonces();
        next.restore(JSON.parse(JSON.stringify(nonces.saved())));
        expect(next.take(ALICE, 6, 5)).toBe(5);
        const strange = [null, 7, 'x', { a: null }, { a: 7 }, { a: [null] }, { a: [{ hash: '0x', nonce: '5' }] }];
        for (const saved of strange) {
            const from = new SignedNonces();
            from.restore(saved);
            expect(from.saved(), JSON.stringify(saved)).toEqual({});
        }
    });

    it('is read beside those of the orders opened before the disk answered', () => {
        lost(5);
        const next = new SignedNonces();
        next.open(ALICE, order(6));
        next.restore(nonces.saved());
        expect(next.saved()[ALICE].map(({ nonce }) => nonce)).toEqual([5, 6]);
        expect(next.take(ALICE, 7, 5), 'the one opened is still followed').toBe(5);
        next.forget();
        expect(next.saved()).toEqual({});
    });
});

it('knows an order that shares its nonce with another, whose block took one of them alone', () => {
    lost(5);
    expect(nonces.hasRival('0x5')).toBe(false);
    lost(5, { hash: '0xagain', inner: '0xinner' });
    expect(['0x5', '0xagain', '0xinner', '0xnone'].map((hash) => nonces.hasRival(hash))).toEqual([
        true,
        true,
        true,
        false,
    ]);
});

it('frees no nonce before the time of its order is over by the clock, whichever block a node calls its last one', () => {
    lost(5, { by: Date.now() + MINUTE });
    const ends = () => nonces.release(ALICE, { finalized: 1_001, nonce: 5 });
    vi.advanceTimersByTime(MINUTE - 1);
    expect([ends(), envelope(5)]).toEqual([false, SETTLING]);
    vi.advanceTimersByTime(1);
    expect([ends(), envelope(5)]).toEqual([true, 5]);
});

it('frees for either kind the nonce of an order that expired, and of none that may still go through', () => {
    lost(5, { lastBlock: 1_000 });
    lost(5, { hash: '0xlater', lastBlock: 1_010 });
    expect([nonces.release(ALICE, { finalized: 1_001, nonce: 5 }), envelope(5)]).toEqual([true, SETTLING]);
    expect([nonces.release(ALICE, { finalized: 1_011, nonce: 6 }), envelope(5)], 'spent').toEqual([false, SETTLING]);
    expect([nonces.release(ALICE, { finalized: 1_011, nonce: 5 }), envelope(5)]).toEqual([true, 5]);
    expect(nonces.release(ALICE, { finalized: 1_011, nonce: 5 }), 'nothing is left to free').toBe(false);
});

it.each([
    ['alone', (times: Partial<SignedOrder>) => lost(6, { hash: '0xinner', isSealed: true, ...times })],
    [
        'beside another order at the nonce of its envelope',
        (times: Partial<SignedOrder>) => {
            lost(5, { hash: '0xother', inner: '0xelse', until: Date.now() + 1 });
            lost(5, { hash: '0xenvelope', inner: '0xinner', ...times });
        },
    ],
])('frees for either kind the nonce of what an envelope hid, once no block took it: %s', (_, loses) => {
    const time = 16 * 12_000;
    loses({ by: Date.now() + time, until: Date.now() + 2 * time });
    expect([nonces.msLeft('0xinner'), nonces.msLeft('0xnone')]).toEqual([time, 0]);
    vi.advanceTimersByTime(time - 1);
    expect(nonces.msLeft('0xinner')).toBe(1);
    vi.advanceTimersByTime(1);
    expect(nonces.msLeft('0xinner')).toBe(0);
    nonces.expire('0xinner');
    expect([lone(6, 6), envelope(6, 6)]).toEqual([6, 6]);
});

it('tells once, before any order of another account, of one that a node says refused', () => {
    lost(5, {}, BOB);
    expect(nonces.otherMayLand(ALICE, false)).toBe(false);
    nonces.doubt('0x5');
    expect([nonces.otherMayLand(BOB, false), nonces.otherMayLand(ALICE, false)], 'its own aside').toEqual([
        false,
        true,
    ]);
    nonces.doubt('0x5');
    expect(nonces.otherMayLand(ALICE, true), 'said once').toBe(false);
    lost(6, { paysOthers: true }, BOB);
    expect(nonces.otherMayLand(ALICE, true)).toBe(true);
    nonces.doubt('0x6');
    expect(nonces.otherMayLand(ALICE, false), 'told before that it may, then that it was refused').toBe(true);
});

it('tells once of an order of another account that may bring something to the one about to send all it holds', () => {
    const told = (takesAll: boolean) => nonces.otherMayLand(ALICE, takesAll);
    lost(5, { paysOthers: true });
    lost(5, { paysOthers: true }, ELSEWHERE);
    lost(6, {}, BOB);
    expect(told(true), 'its own, another chain, one that pays its account alone').toBe(false);
    lost(7, { paysOthers: true }, BOB);
    expect([told(false), told(true), told(true)]).toEqual([false, true, false]);
    lost(8, { paysOthers: true }, BOB);
    vi.advanceTimersByTime(11 * MINUTE);
    expect(told(true), 'past its time').toBe(false);
});

/**
 * Every course of a few moves on a small chain. A move is a landing, blocks that pass, a watch that ends, or one of two orders
 * asked, or asked again once nobody follows it, by any of the three ways and whatever the node counts.
 */
it('lets one order at most through of those asked again, unless its owner heard that it may be done', () => {
    type Way = 'clear' | 'relayed' | 'sealed';
    interface Placed {
        hash: string;
        wish: number;
        way: Way;
        nonce: number;
        at: number;
        state: 'open' | 'opened' | 'done';
        /** Its owner heard that it may be done, or a block showed it. */
        isTold: boolean;
        isFollowed: boolean;
        isShown?: boolean;
    }
    interface World {
        block: number;
        count: number;
        placed: Placed[];
        saved: Record<string, SignedOrder[]>;
    }
    const start = Date.now();
    const eraOf: Record<Way, number> = { clear: 64, relayed: 16, sealed: 16 };
    const innerOf = (hash: string) => `${hash}i`;
    const at = (world: World): SignedNonces => {
        vi.setSystemTime(start + world.block * 12_000);
        const nonces = new SignedNonces();
        nonces.restore(world.saved);
        world.placed
            .filter(({ isFollowed }) => isFollowed)
            .forEach(({ hash, isShown }) => nonces.follow(isShown ? innerOf(hash) : hash));
        return nonces;
    };
    const changed = (world: World, order: Placed, change: Partial<Placed>, more: Partial<World> = {}): World => ({
        ...world,
        ...more,
        placed: world.placed.map((other) => (other === order ? { ...order, ...change } : other)),
    });

    const landings = (world: World): World[] =>
        world.placed.flatMap((order) => {
            const [age, above] = [world.block - order.at, world.count - order.nonce];
            const to = (state: Placed['state']) => changed(world, order, { state }, { count: world.count + 1 });
            if (order.state === 'done') return [];
            if (order.way !== 'sealed') return above === 0 && age < eraOf[order.way] ? [to('done')] : [];
            const opens = order.state === 'open' && above === 0 && age < 8;
            return [...(opens ? [to('opened')] : []), ...(above === 1 && age < eraOf.sealed ? [to('done')] : [])];
        });
    const endings = (world: World): World[] =>
        world.placed.flatMap((order) => {
            if (!order.isFollowed) return [];
            const nonces = at(world);
            nonces.end(order.isShown ? innerOf(order.hash) : order.hash);
            return [changed(world, order, { isFollowed: false }, { saved: nonces.saved() })];
        });
    /** A block is shown: that of a lone order, or that of an envelope, whose content is still followed. */
    const shown = (world: World): World[] =>
        world.placed.flatMap((order) => {
            const isOpened = order.state === 'opened' && !order.isShown;
            if (!isOpened && (order.state !== 'done' || order.isTold)) return [];
            const nonces = at(world);
            nonces.seen(isOpened || order.way !== 'sealed' ? order.hash : innerOf(order.hash));
            const change = isOpened ? { isShown: true } : { isTold: true, isFollowed: false };
            return [changed(world, order, change, { saved: nonces.saved() })];
        });
    /** Each block of its time was read without what an envelope hid. */
    const absences = (world: World): World[] =>
        world.placed.flatMap((order) => {
            const isOver = world.block - order.at >= eraOf.sealed;
            if (order.state !== 'opened' || !order.isShown || !order.isFollowed || !isOver) return [];
            const nonces = at(world);
            expect(nonces.msLeft(innerOf(order.hash))).toBe(0);
            nonces.expire(innerOf(order.hash));
            nonces.end(innerOf(order.hash));
            return [changed(world, order, { isFollowed: false }, { saved: nonces.saved() })];
        });
    const asked = (world: World, wish: number, way: Way, next: number, spent: number, isNextStep = false): World[] => {
        const nonces = at(world);
        const order = { isEnvelope: way === 'sealed', isNextStep };
        let nonce = nonces.take(ALICE, next, spent, order);
        // Another node, which tells what is.
        if (nonce === SETTLING && nonces.release(ALICE, { finalized: world.block, nonce: world.count }))
            nonce = nonces.take(ALICE, next, spent, order);
        if (nonce === SETTLING) return [];
        if (nonce === OVER) {
            const left = Object.values(nonces.saved()).flat();
            const isTold = (order: Placed) =>
                !order.isFollowed && !left.some(({ hash }) => [order.hash, innerOf(order.hash)].includes(hash));
            const placed = world.placed.map((order) => (isTold(order) ? { ...order, isTold: true } : order));
            return [{ ...world, placed, saved: nonces.saved() }];
        }
        const hash = `0x${world.placed.length}`;
        nonces.open(ALICE, {
            hash,
            nonce,
            until: Date.now() + eraOf[way] * LANDING_MS_PER_BLOCK,
            by: Date.now() + eraOf[way] * 12_000,
            // The node in use may call any block its last one.
            lastBlock: world.block,
            ...(way === 'sealed' ? { inner: innerOf(hash) } : {}),
            ...(way === 'relayed' ? { isSealed: true } : {}),
        });
        const placed: Placed = {
            hash,
            wish,
            way,
            nonce,
            at: world.block,
            state: 'open',
            isTold: false,
            isFollowed: true,
        };
        return [{ ...world, placed: [...world.placed, placed], saved: nonces.saved() }];
    };
    const moves = (world: World): World[] => {
        const wishes = [0, 1].filter(
            (wish) =>
                (wish === 0 || world.placed.length > 0) &&
                !world.placed.some((order) => order.wish === wish && order.isFollowed),
        );
        const asks = wishes.flatMap((wish) =>
            (['clear', 'relayed', 'sealed'] as const).flatMap((way) =>
                [0, 1, 2].flatMap((above) =>
                    [0, world.count].flatMap((spent) => [
                        ...asked(world, wish, way, world.count + above, spent),
                        // The wallet sends by itself what was not asked before.
                        ...(way === 'clear' && !world.placed.some((order) => order.wish === wish)
                            ? asked(world, wish, way, world.count + above, spent, true)
                            : []),
                    ]),
                ),
            ),
        );
        const later = [1, 8, 16, 130].map((blocks) => ({ ...world, block: world.block + blocks }));
        return [
            ...landings(world),
            ...endings(world),
            ...shown(world),
            ...absences(world),
            ...(world.placed.length > 0 ? later : []),
            ...(world.placed.length < 3 ? asks : []),
        ];
    };

    const seen = new Set<string>();
    const both: string[] = [];
    let worlds: World[] = [{ block: 0, count: 0, placed: [], saved: {} }];
    for (let move = 0; move < 7; move++) {
        worlds = worlds.flatMap(moves).filter((world) => {
            const key = JSON.stringify(world);
            const isBoth = [0, 1].some(
                (wish) =>
                    world.placed.filter((order) => order.wish === wish && order.state === 'done' && !order.isTold)
                        .length > 1,
            );
            if (isBoth) both.push(key);
            return seen.size < seen.add(key).size;
        });
    }
    expect(both.slice(0, 3)).toEqual([]);
    expect(seen.size).toBeGreaterThan(50_000);
});
