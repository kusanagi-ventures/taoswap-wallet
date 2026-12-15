/**
 * External URLs — single source of truth for all navigable and API links.
 */
import { FINNEY_GENESIS_HASH } from './constants';

// --- taoswap.org ---
export const TAOSWAP_BASE_URL = 'https://taoswap.org';
export const WALLET_SOURCE_URL = 'https://github.com/kusanagi-ventures/taoswap-wallet';
export const PRIVACY_POLICY_URL = `${WALLET_SOURCE_URL}/blob/HEAD/PRIVACY.md`;
/** The store listing's reviews page; the review prompt stays hidden while there is none. */
export const STORE_REVIEW_URL: string | null = null;
export const FEEDBACK_DISCORD_URL = 'https://discord.gg/kusanagi-ventures';
export const FEEDBACK_EMAIL_ADDRESS = 'contact@kusanagi.ventures';
export const FEEDBACK_EMAIL_SUBJECT = 'Feedback for Taoswap Wallet';
export const FEEDBACK_EMAIL_URL = `mailto:${FEEDBACK_EMAIL_ADDRESS}?subject=${encodeURIComponent(FEEDBACK_EMAIL_SUBJECT)}`;

export function taoswapPortfolioUrl(address: string): string {
    return `${TAOSWAP_BASE_URL}/portfolio/${encodeURIComponent(address)}`;
}

/**
 * Build `tabs.query` match patterns for a URL that tolerate an optional query
 * string, so an already-open tab is reused regardless of its `?...` part. The
 * bare URL matches a query-less tab; the `?*` variant anchors the wildcard to
 * the query string (fragments are ignored by the tabs API).
 */
export function urlMatchPatternsWithQuery(url: string): readonly string[] {
    return [url, `${url}?*`];
}

/** True when the given genesis hash is the Bittensor Finney mainnet. */
export function isFinneyGenesis(genesisHash: string): boolean {
    return genesisHash === FINNEY_GENESIS_HASH;
}

// --- taoswap.org explorer (Finney) ---
/** Human-readable explorer names (brand nouns; not localized). */
export const TAOSWAP_EXPLORER_NAME = 'taoswap.org';
export const POLKADOT_JS_EXPLORER_NAME = 'Polkadot.js.org';

/** taoswap.org extrinsic page, which resolves an extrinsic hash to its block position. */
export function taoswapTxUrl(txHash: string): string {
    return `${TAOSWAP_BASE_URL}/extrinsics/${txHash}`;
}

/** taoswap.org block page, indexed by block number. */
export function taoswapBlockUrl(blockNumber: number | string): string {
    return `${TAOSWAP_BASE_URL}/blocks/${blockNumber}`;
}

/** Match patterns to reuse a single taoswap.org extrinsic/block tab across hashes/numbers. */
export const TAOSWAP_TX_MATCH_PATTERNS: readonly string[] = [`${TAOSWAP_BASE_URL}/extrinsics/*`];
export const TAOSWAP_BLOCK_MATCH_PATTERNS: readonly string[] = [`${TAOSWAP_BASE_URL}/blocks/*`];

// --- Polkadot.js Apps (fallback block explorer for non-Finney chains) ---
const POLKADOT_JS_APPS_URL = 'https://polkadot.js.org/apps';

/** Match patterns to reuse a single Polkadot.js Apps tab regardless of rpc/fragment. */
export const POLKADOT_JS_APPS_MATCH_PATTERNS: readonly string[] = [`${POLKADOT_JS_APPS_URL}/*`];

/** Polkadot.js Apps explorer query for a block hash (works for any chain). */
export function polkadotJsBlockUrl(blockHash: string, rpcEndpoint: string): string {
    return `${POLKADOT_JS_APPS_URL}/?rpc=${encodeURIComponent(rpcEndpoint)}#/explorer/query/${blockHash}`;
}

export function txExplorerUrl(
    txHash: string,
    genesisHash: string,
    rpcEndpoint: string,
    blockHash?: string,
): string | undefined {
    if (isFinneyGenesis(genesisHash)) {
        return taoswapTxUrl(txHash);
    }
    if (blockHash) {
        return polkadotJsBlockUrl(blockHash, rpcEndpoint);
    }
    return undefined;
}

export function blockExplorerUrl(blockHash: string, genesisHash: string, rpcEndpoint: string): string | undefined {
    if (isFinneyGenesis(genesisHash)) return undefined;
    return polkadotJsBlockUrl(blockHash, rpcEndpoint);
}

/** External explorer links for the "Inspect on chain" page (name + tx/block URLs). */
export interface OperationExplorerLinks {
    /** Brand name of the target explorer, for "View … on {{explorer}}" labels. */
    explorer: string;
    txUrl?: string;
    blockUrl?: string;
}

/**
 * Resolve external explorer links for a single operation. Finney maps to taoswap.org
 * (extrinsic by hash, block by number); other chains map to Polkadot.js (block by hash).
 * The taoswap.org block link uses the resolved `blockNumber`, so it is omitted
 * until block data is available.
 */
export function operationExplorerLinks(params: {
    genesisHash: string;
    rpcEndpoint: string;
    txHash: string;
    blockHash: string;
    blockNumber?: number;
}): OperationExplorerLinks {
    if (isFinneyGenesis(params.genesisHash)) {
        return {
            explorer: TAOSWAP_EXPLORER_NAME,
            txUrl: taoswapTxUrl(params.txHash),
            ...(params.blockNumber != null ? { blockUrl: taoswapBlockUrl(params.blockNumber) } : {}),
        };
    }
    return {
        explorer: POLKADOT_JS_EXPLORER_NAME,
        blockUrl: polkadotJsBlockUrl(params.blockHash, params.rpcEndpoint),
    };
}

// --- CoinGecko API ---
export const COINGECKO_API_BASE_URL = 'https://api.coingecko.com/api/v3';
export const COINGECKO_SUPPORTED_CURRENCIES_URL = `${COINGECKO_API_BASE_URL}/simple/supported_vs_currencies`;

export function coingeckoPriceUrl(currency: string): string {
    return `${COINGECKO_API_BASE_URL}/simple/price?ids=bittensor&vs_currencies=${encodeURIComponent(currency)}`;
}
