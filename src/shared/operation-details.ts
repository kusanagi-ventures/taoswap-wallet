/**
 * Single source of truth for the standalone "Inspect on chain" tab contract:
 * the extension page path, its URL query keys, and (de)serialization helpers
 * shared by the tab opener (popup) and the page parser (standalone document).
 */

/** Relative path (from the extension root) of the operation-details page. */
export const OPERATION_DETAILS_PAGE_PATH = 'ui/operation-details/index.html';

/** Result layout the page renders, mirroring `OperationResultScreen` shapes. */
export type ViewOnChainVariant = 'single' | 'pureProxy' | 'mevShield' | 'explorer';

/** URL query keys — kept short but explicit; never hardcoded at call sites. */
export const OPERATION_DETAILS_QUERY_KEYS = {
    variant: 'variant',
    txHash: 'tx',
    blockHash: 'block',
    blockNumber: 'num',
    innerTxHash: 'innerTx',
    innerError: 'innerError',
    innerUnknown: 'innerUnknown',
    genesisHash: 'genesis',
    rpcEndpoint: 'rpc',
} as const;

const VALID_VARIANTS: ReadonlySet<ViewOnChainVariant> = new Set<ViewOnChainVariant>([
    'single',
    'pureProxy',
    'mevShield',
    'explorer',
]);

/** Everything the standalone page needs to render and to query the block. */
export interface OperationDetailsParams {
    variant: ViewOnChainVariant;
    txHash: string;
    blockHash: string;
    /** Block number for explorer navigation (optional, used with `explorer` variant). */
    blockNumber?: number;
    /** MEV Shield inner extrinsic hash (separate extrinsic in the same block). */
    innerTxHash?: string;
    /** Pure-proxy inner dispatch error, when the inner sub-call reverted. */
    innerError?: string;
    /** `innerError` tells of an outcome that could not be read, not of a failure. */
    innerUnknown?: boolean;
    /** Network context at operation time — used for explorer links and the RPC query. */
    genesisHash: string;
    rpcEndpoint: string;
}

/** Serialize params into a URL query string (no leading `?`). */
export function buildOperationDetailsQuery(params: OperationDetailsParams): string {
    const q = new URLSearchParams();
    const k = OPERATION_DETAILS_QUERY_KEYS;
    q.set(k.variant, params.variant);
    if (params.txHash) q.set(k.txHash, params.txHash);
    if (params.blockHash) q.set(k.blockHash, params.blockHash);
    if (params.blockNumber != null) q.set(k.blockNumber, String(params.blockNumber));
    q.set(k.genesisHash, params.genesisHash);
    q.set(k.rpcEndpoint, params.rpcEndpoint);
    if (params.innerTxHash) q.set(k.innerTxHash, params.innerTxHash);
    if (params.innerError) q.set(k.innerError, params.innerError);
    if (params.innerUnknown) q.set(k.innerUnknown, '1');
    return q.toString();
}

/**
 * Parse params from a URL query string. Returns null when the required fields
 * are missing or invalid. For `explorer` variant, txHash/blockHash are optional.
 */
export function parseOperationDetailsParams(search: string): OperationDetailsParams | null {
    const q = new URLSearchParams(search);
    const k = OPERATION_DETAILS_QUERY_KEYS;

    const variantRaw = q.get(k.variant) ?? '';
    const txHash = q.get(k.txHash) ?? '';
    const blockHash = q.get(k.blockHash) ?? '';
    const genesisHash = q.get(k.genesisHash) ?? '';
    const rpcEndpoint = q.get(k.rpcEndpoint) ?? '';
    const blockNumberRaw = q.get(k.blockNumber);

    if (!VALID_VARIANTS.has(variantRaw as ViewOnChainVariant)) return null;
    if (!genesisHash || !rpcEndpoint) return null;

    const isExplorer = variantRaw === 'explorer';
    if (!isExplorer && (!txHash || !blockHash)) return null;

    const innerTxHash = q.get(k.innerTxHash) ?? undefined;
    const innerError = q.get(k.innerError) ?? undefined;
    const blockNumber = blockNumberRaw != null ? Number(blockNumberRaw) : undefined;

    return {
        variant: variantRaw as ViewOnChainVariant,
        txHash,
        blockHash,
        genesisHash,
        rpcEndpoint,
        ...(blockNumber != null && Number.isFinite(blockNumber) ? { blockNumber } : {}),
        ...(innerTxHash ? { innerTxHash } : {}),
        ...(innerError ? { innerError } : {}),
        ...(q.has(k.innerUnknown) ? { innerUnknown: true } : {}),
    };
}
