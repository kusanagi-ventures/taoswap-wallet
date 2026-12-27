/**
 * A node played behind the socket that the wallet opens: it serves the runtime of a fixture, and goes down, falls silent,
 * refuses a transaction or takes its time when a test says so.
 */
import { readFileSync } from 'node:fs';
import { compact } from '@polkadot-api/substrate-bindings';
import { mergeUint8, toHex } from '@polkadot-api/utils';
import { parseMetadataHex } from '../background/chain/metadata';
import { network } from './played-network';

const v15 = new Uint8Array(
    readFileSync(new URL('../background/chain/__tests__/fixtures/metadata-502/v15.scale', import.meta.url)),
);
const parsed = parseMetadataHex(toHex(v15));
/** What the node says of its runtime, written once: four megabytes of digits. */
const metadata = toHex(mergeUint8([new Uint8Array([1]), compact.enc(v15.length), v15]));

export const LATENCY_MS = 5;
export const node = {
    isUp: true,
    /** The endpoints of other nodes, which are always up. */
    others: [] as string[],
    /** The request that the network does not live to answer. */
    lastWords: '',
    /** The request that a line falls silent at, once: the node goes on answering the next line. */
    hushedAt: '',
    /** The request that takes more than a moment. */
    slow: { method: '', ms: 0 },
    isRefusing: false,
    nonce: 5,
    asked: [] as string[],
    pool: [] as string[],
    lines: new Set<Line>(),
};

function answer(method: string, params: string[]): unknown {
    if (method === 'chain_getBlockHash') return network.genesisHash;
    if (method === 'chain_getFinalizedHead') return `0x${'ab'.repeat(32)}`;
    if (method === 'chain_getHeader') return { number: '0x940d1c' };
    if (method === 'state_getRuntimeVersion') return { specVersion: 502, transactionVersion: 3 };
    if (method === 'system_accountNextIndex') return node.nonce;
    if (method === 'payment_queryInfo') return { weight: {}, class: 'normal', partialFee: '124000' };
    if (method === 'state_call') return params[0] === 'Metadata_metadata_versions' ? '0x040f000000' : metadata;
    if (method === 'state_getStorage') {
        const data = { free: 10_000_000_000n, reserved: 0n, frozen: 0n, flags: 0n };
        const account = { nonce: node.nonce, consumers: 0, providers: 1, sufficients: 0, data };
        return toHex(parsed.builder.buildStorage('System', 'Account').value.enc(account));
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
    private get isServed() {
        return node.others.includes(this.url) || (node.isUp && this.url === network.rpcEndpoint);
    }
    send(raw: string) {
        const { id, method, params } = JSON.parse(raw);
        node.asked.push(method);
        if (method === node.lastWords) node.isUp = false;
        if (method === node.hushedAt) [this.isSilent, node.hushedAt] = [true, ''];
        setTimeout(
            () => {
                if (!this.isServed || this.isSilent) return;
                const isRefused = node.isRefusing && method === 'author_submitAndWatchExtrinsic';
                const refusal = { error: { code: 1010, message: 'Invalid Transaction' } };
                const reply = isRefused ? refusal : { result: answer(method, params) };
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

export const networkIsBack = () => {
    Object.assign(node, { isUp: true, lastWords: '' });
    node.lines.forEach((line) => line.close());
};

export const resetNode = () => {
    const quiet = { isUp: true, lastWords: '', hushedAt: '', slow: {}, isRefusing: false };
    Object.assign(node, { ...quiet, others: [], nonce: 5, asked: [], pool: [] });
};
