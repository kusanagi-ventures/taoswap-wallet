/**
 * An operation's call looked for in the block that opened it (`callBytesByHash`), when this
 * wallet does not hold it — the operation was opened by another wallet or device. Its body is
 * read from the current node, and on Finney from an archive node when the current one does not
 * serve it. A call found is remembered for this session, whatever becomes of keeping it in the
 * vault; one not found is looked for again at most once a minute per operation, so the regular
 * refresh of pending operations never presses the node.
 */
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { asMultiAnchors, callBytesByHash } from '../shared/call-in-extrinsic';
import { DEFAULT_ARCHIVE_ENDPOINT, FINNEY_GENESIS_HASH } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import { withArchiveConnection } from './archive-rpc';
import { RPC_METHODS } from './chain/consts';
import { wsRpcCall } from './rpc';

const LOOK_AGAIN_AFTER_MS = 60_000;
const lastLooked = new Map<string, number>();
/** Calls found, by operation and network: proven by their hash, they never change. */
const FOUND_KEPT = 200;
const found = new Map<string, string>();
/** Looks still out, by operation and network: a second ask waits for the same answer. */
const looking = new Map<string, Promise<string | null>>();

function remember(key: string, hex: string): string {
    found.delete(key);
    found.set(key, hex);
    if (found.size > FOUND_KEPT) found.delete(found.keys().next().value as string);
    return hex;
}

type Send = (method: string, params: unknown[]) => Promise<unknown>;

/** The call in the extrinsic at `when`, or null; `served` false when the node gave no body. */
async function fromNode(
    send: Send,
    op: { callHash: string; when: { height: number; index: number } },
    anchors: readonly Uint8Array[],
): Promise<{ served: boolean; hex: string | null }> {
    const blockHash = await send(RPC_METHODS.chain_getBlockHash, [op.when.height]);
    if (typeof blockHash !== 'string') return { served: false, hex: null };
    const block = (await send(RPC_METHODS.chain_getBlock, [blockHash])) as {
        block?: { extrinsics?: unknown[] };
    } | null;
    const extrinsics = block?.block?.extrinsics;
    if (!Array.isArray(extrinsics)) return { served: false, hex: null };
    // The operation's own extrinsic missing from the body is a body not served, not a call
    // that is not there.
    const extrinsic = extrinsics[op.when.index];
    if (typeof extrinsic !== 'string') return { served: false, hex: null };
    const bytes = callBytesByHash(hexToU8a(extrinsic), op.callHash, anchors);
    return { served: true, hex: bytes === null ? null : u8aToHex(bytes) };
}

export async function findOperationCallInBlock(input: {
    rpcEndpoint: string;
    genesisHash: string;
    multisigAddress: string;
    /** The multisig, so the arguments before its call are known as they are encoded. */
    threshold: number;
    signatories: readonly string[];
    op: { callHash: string; when: { height: number; index: number }; depositor: string };
}): Promise<string | null> {
    const { op } = input;
    const key = `${input.genesisHash}:${input.multisigAddress}:${op.callHash}:${op.when.height}-${op.when.index}`;
    const kept = found.get(key);
    if (kept !== undefined) return kept;
    const out = looking.get(key);
    if (out !== undefined) return out;
    // The opening was signed by its depositor. A signatory that does not decode leaves the
    // block read without anchors, not unread.
    let anchors: Uint8Array[] = [];
    try {
        anchors = asMultiAnchors({
            threshold: input.threshold,
            signatories: input.signatories,
            signers: [op.depositor],
        });
    } catch (err) {
        debug('[multisig]', 'signatories could not be read for the call', errDetail(err));
    }
    const now = Date.now();
    const last = lastLooked.get(key);
    if (last !== undefined && now - last < LOOK_AGAIN_AFTER_MS) return null;
    lastLooked.set(key, now);
    const look = lookInBlock(input, key, anchors).finally(() => looking.delete(key));
    looking.set(key, look);
    return look;
}

async function lookInBlock(
    input: Parameters<typeof findOperationCallInBlock>[0],
    key: string,
    anchors: readonly Uint8Array[],
): Promise<string | null> {
    const { op } = input;
    let served = false;
    try {
        const live = await fromNode((method, params) => wsRpcCall(input.rpcEndpoint, method, params), op, anchors);
        if (live.hex) return remember(key, live.hex);
        served = live.served;
    } catch (err) {
        debug('[multisig]', 'opening block could not be read', errDetail(err));
    }
    if (served || input.genesisHash !== FINNEY_GENESIS_HASH) return null;
    try {
        const archived = await withArchiveConnection(DEFAULT_ARCHIVE_ENDPOINT, (send) => fromNode(send, op, anchors));
        return archived.hex === null ? null : remember(key, archived.hex);
    } catch (err) {
        debug('[multisig]', 'opening block could not be read from the archive', errDetail(err));
        return null;
    }
}

/** @internal Exported for tests */
export function resetLookedForCalls(): void {
    lastLooked.clear();
    found.clear();
    looking.clear();
}
