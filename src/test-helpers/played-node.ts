/**
 * A node played behind the socket that the wallet opens: it serves the runtime of a fixture, and goes down, falls silent,
 * refuses a transaction, takes its time or closes a block when a test says so.
 */
import { readFileSync } from 'node:fs';
import { compact } from '@polkadot-api/substrate-bindings';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { fromHex, mergeUint8, toHex } from '@polkadot-api/utils';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { createMlKem768 } from 'mlkem';
import { decodeCall } from '../background/chain/call-decoder';
import { parseMetadataHex } from '../background/chain/metadata';
import { network } from './played-network';

const v15 = new Uint8Array(
    readFileSync(new URL('../background/chain/__tests__/fixtures/metadata-502/v15.scale', import.meta.url)),
);
const parsed = parseMetadataHex(toHex(v15));
/** What the node says of its runtime, written once: four megabytes of digits. */
const optional = (raw: Uint8Array) => toHex(mergeUint8([new Uint8Array([1]), compact.enc(raw.length), raw]));
const metadata = optional(v15);
/** That of another runtime, which numbers two events of `System` the other way round. */
const metadataOfOtherRuntime = () => {
    const [first, second] = ['ExtrinsicSuccess', 'ExtrinsicFailed'].map((name) =>
        toHex(mergeUint8([compact.enc(name.length), new TextEncoder().encode(name)])).slice(2),
    );
    const [before, between, after, ...others] = toHex(v15).split(new RegExp(`${first}|${second}`));
    if (after === undefined || others.length > 0) throw new Error('One name of each is expected.');
    return optional(fromHex([before, second, between, first, after].join('')));
};

/** The block that is final as a test begins. */
const FIRST_HEAD = 0x940d1c;
const systemOf = (entry: string) => parsed.builder.buildStorage('System', entry);
const eventsKey = systemOf('Events').keys.enc();
const numbered = (number: number) => `0x${number.toString(16)}`;
const shield = parsed.builder.buildStorage('MevShield', 'NextKey');
const kem = await createMlKem768();
const [shieldKey, shieldSecret] = kem.generateKeyPair();

interface Block {
    hash: string;
    number: number;
    extrinsics: string[];
    events: string;
    /** What the other nodes hold of it. */
    eventsElsewhere: string;
}

const INVALID = { code: 1010, message: 'Invalid Transaction' };

export const LATENCY_MS = 5;
export const node = {
    isUp: true,
    /** The endpoints of other nodes, which are always up. */
    others: [] as string[],
    /** It gives the metadata of another runtime than the other nodes do. */
    isOnOtherRuntime: false,
    /** The request that the network does not live to answer. */
    lastWords: '',
    /** The request that a line falls silent at, once: the node goes on answering the next line. */
    hushedAt: '',
    /** The request that takes more than a moment. */
    slow: { method: '', ms: 0 },
    isRefusing: false,
    refusal: INVALID,
    /** What the node counts to, its pool included, and what the account spent. */
    nonce: 5,
    spent: 5,
    blocks: [] as Block[],
    /** The block that the node does not serve. */
    lostBlock: '',
    asked: [] as string[],
    pool: [] as string[],
    lines: new Set<Line>(),
};

function answer(method: string, params: string[], isElsewhere = false): unknown {
    const block = node.blocks.find(({ hash }) => params.includes(hash));
    const head = numbered(block?.number ?? node.blocks.at(-1)?.number ?? FIRST_HEAD);
    if (method === 'chain_getBlockHash')
        return node.blocks.find(({ number }) => number === Number(params[0]))?.hash ?? network.genesisHash;
    if (method === 'chain_getFinalizedHead') return node.blocks.at(-1)?.hash ?? `0x${'ab'.repeat(32)}`;
    if (method === 'chain_getHeader') return { number: head };
    if (method === 'chain_getBlock')
        return { block: { header: { number: head }, extrinsics: block?.extrinsics ?? [] } };
    if (method === 'state_getRuntimeVersion') return { specVersion: 502, transactionVersion: 3 };
    if (method === 'system_accountNextIndex') return node.nonce;
    if (method === 'payment_queryInfo') return { weight: {}, class: 'normal', partialFee: '124000' };
    if (method === 'state_call') {
        if (params[0] === 'Metadata_metadata_versions') return '0x040f000000';
        return node.isOnOtherRuntime && !isElsewhere ? metadataOfOtherRuntime() : metadata;
    }
    if (method === 'state_getStorage' && params[0] === eventsKey)
        return (isElsewhere ? block?.eventsElsewhere : block?.events) ?? '0x00';
    if (method === 'state_getStorage' && params[0] === shield.keys.enc()) return toHex(shield.value.enc(shieldKey));
    if (method === 'chain_subscribeNewHeads') return 'heads';
    if (method === 'state_getStorage') {
        const data = { free: 10_000_000_000n, reserved: 0n, frozen: 0n, flags: 0n };
        const account = { nonce: node.spent, consumers: 0, providers: 1, sufficients: 0, data };
        return toHex(systemOf('Account').value.enc(account));
    }
    if (method === 'author_submitAndWatchExtrinsic') {
        node.pool.push(params[0]);
        node.nonce++;
        return `watch${node.pool.length}`;
    }
    return 'Bittensor';
}

/** A socket to the node: what is sent while the network is down is lost, and the socket library sends it again on the next. */
export class Line extends EventTarget {
    isSilent = false;
    constructor(readonly url: string) {
        super();
        node.lines.add(this);
        setTimeout(() => this.isServed && this.dispatchEvent(new Event('open')), LATENCY_MS);
    }
    private get isElsewhere() {
        return node.others.includes(this.url);
    }
    private get isServed() {
        return this.isElsewhere || (node.isUp && this.url === network.rpcEndpoint);
    }
    send(raw: string) {
        const { id, method, params } = JSON.parse(raw);
        node.asked.push(method);
        if (method === node.lastWords) node.isUp = false;
        if (method === node.hushedAt) [this.isSilent, node.hushedAt] = [true, ''];
        setTimeout(
            () => {
                if (!this.isServed || this.isSilent) return;
                const isRefused =
                    (node.isRefusing && method === 'author_submitAndWatchExtrinsic') || params.includes(node.lostBlock);
                const reply = isRefused
                    ? { error: node.refusal }
                    : { result: answer(method, params, this.isElsewhere) };
                const data = JSON.stringify({ jsonrpc: '2.0', id, ...reply });
                this.dispatchEvent(new MessageEvent('message', { data }));
            },
            method === node.slow.method ? node.slow.ms : LATENCY_MS,
        );
    }
    close() {
        node.lines.delete(this);
        this.dispatchEvent(new Event('close'));
    }
}

function notify(subscription: string, result: unknown): void {
    const data = JSON.stringify({ jsonrpc: '2.0', method: 'update', params: { subscription, result } });
    node.lines.forEach((line) => line.dispatchEvent(new MessageEvent('message', { data })));
}

/** Tells the wallet that watches the transaction `tx` of the pool what became of it. */
export const tell = (tx: number, status: unknown) => notify(`watch${tx + 1}`, status);

const extrinsicOf = getExtrinsicDecoder(v15);

/** Opens the envelope `tx` of the pool, whose content joins it: where it is there. */
export function openEnvelope(tx: number): number {
    const { args } = decodeCall(parsed, toHex(extrinsicOf(node.pool[tx]).callData));
    const sealed = args.ciphertext as Uint8Array;
    const box = 18 + (sealed[16] | (sealed[17] << 8));
    const shared = kem.decap(sealed.slice(18, box), shieldSecret);
    return (
        node.pool.push(toHex(xchacha20poly1305(shared, sealed.slice(box, box + 24)).decrypt(sealed.slice(box + 24)))) -
        1
    );
}

/** The events of a block on `count` transactions, each done or refused. */
function eventsOf(count: number, isRefused: boolean): string {
    const weight = { ref_time: 0n, proof_size: 0n };
    const dispatch_info = { weight, class: { type: 'Normal' }, pays_fee: { type: 'Yes' } };
    const value = isRefused
        ? { type: 'ExtrinsicFailed', value: { dispatch_error: { type: 'BadOrigin' }, dispatch_info } }
        : { type: 'ExtrinsicSuccess', value: { dispatch_info } };
    const events = Array.from({ length: count }, (_, index) => ({
        phase: { type: 'ApplyExtrinsic', value: index },
        event: { type: 'System', value },
        topics: [],
    }));
    return toHex(systemOf('Events').value.enc(events));
}

/** Closes a block, final at once, on transactions of the pool, and tells those who watch them. */
export function closeBlock({
    on = [],
    isRefused = false,
    isRefusedElsewhere = isRefused,
}: { on?: number[]; isRefused?: boolean; isRefusedElsewhere?: boolean } = {}): Block {
    const number = (node.blocks.at(-1)?.number ?? FIRST_HEAD) + 1;
    const block = {
        hash: `0x${number.toString(16).padStart(64, '0')}`,
        number,
        extrinsics: on.map((tx) => node.pool[tx]),
        events: eventsOf(on.length, isRefused),
        eventsElsewhere: eventsOf(on.length, isRefusedElsewhere),
    };
    node.blocks.push(block);
    node.spent += on.length;
    node.nonce = Math.max(node.nonce, node.spent);
    on.forEach((tx) => tell(tx, { finalized: block.hash }));
    notify('heads', { number: numbered(number) });
    return block;
}

export const networkIsBack = () => {
    Object.assign(node, { isUp: true, lastWords: '' });
    node.lines.forEach((line) => line.close());
};

export const resetNode = () => {
    const quiet = {
        isUp: true,
        lastWords: '',
        hushedAt: '',
        slow: {},
        isRefusing: false,
        refusal: INVALID,
        isOnOtherRuntime: false,
    };
    Object.assign(node, { ...quiet, others: [], nonce: 5, spent: 5, blocks: [], lostBlock: '', asked: [], pool: [] });
};
