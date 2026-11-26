/**
 * External URLs — single source of truth for all navigable and API links.
 */
import { FINNEY_GENESIS_HASH } from './constants';

// --- tao.app ---
export const TAO_APP_BASE_URL = 'https://www.tao.app';
export const TAO_APP_SAVANT_URL = `${TAO_APP_BASE_URL}/savant`;
export const TAO_APP_EXPLORER_URL = `${TAO_APP_BASE_URL}/explorer`;
export const TAO_APP_SUBNET_ZERO_URL = `${TAO_APP_BASE_URL}/subnets/0`;
export const TAO_APP_WALLET_URL = 'https://wallet.tao.app';
export const TAO_APP_PRIVACY_URL = `${TAO_APP_WALLET_URL}/privacy.html`;
export const TAO_APP_REVIEW_URL =
    'https://chromewebstore.google.com/detail/taoapp-bittensor-tao-wall/plipkdflloklldnmnjdlonijlihafjjc/reviews';
export const TAO_APP_FEEDBACK_DISCORD_URL = 'https://discord.com/channels/1363354957390024704/1539614295002718299';
export const TAO_APP_FEEDBACK_EMAIL_ADDRESS = 'feedback@tao.app';
export const TAO_APP_FEEDBACK_EMAIL_SUBJECT = 'Feedback for TAOApp Wallet Extension';
export const TAO_APP_FEEDBACK_EMAIL_URL = `mailto:${TAO_APP_FEEDBACK_EMAIL_ADDRESS}?subject=${encodeURIComponent(TAO_APP_FEEDBACK_EMAIL_SUBJECT)}`;

export function taoAppPortfolioUrl(address: string): string {
    return `${TAO_APP_BASE_URL}/portfolio/${encodeURIComponent(address)}`;
}

export function taoAppSavantUrl(query: string): string {
    return `${TAO_APP_SAVANT_URL}?q=${encodeURIComponent(query)}`;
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

/** Match patterns for locating an already-open Savant tab regardless of its query string. */
export const TAO_APP_SAVANT_MATCH_PATTERNS: readonly string[] = urlMatchPatternsWithQuery(TAO_APP_SAVANT_URL);

/** True when the given genesis hash is the Bittensor Finney mainnet. */
export function isFinneyGenesis(genesisHash: string): boolean {
    return genesisHash === FINNEY_GENESIS_HASH;
}

// --- tao.app explorer (Finney) ---
/** Human-readable explorer names (brand nouns; not localized). */
export const TAO_APP_EXPLORER_NAME = 'tao.app';
export const POLKADOT_JS_EXPLORER_NAME = 'Polkadot.js.org';

/** tao.app transaction page, indexed by extrinsic hash. */
export function taoAppTxUrl(txHash: string): string {
    return `${TAO_APP_BASE_URL}/tx/${txHash}`;
}

/** tao.app block page, indexed by block number (not hash). */
export function taoAppBlockUrl(blockNumber: number | string): string {
    return `${TAO_APP_BASE_URL}/block/${blockNumber}`;
}

/** Match patterns to reuse a single tao.app tx/block tab across hashes/numbers. */
export const TAO_APP_TX_MATCH_PATTERNS: readonly string[] = [`${TAO_APP_BASE_URL}/tx/*`];
export const TAO_APP_BLOCK_MATCH_PATTERNS: readonly string[] = [`${TAO_APP_BASE_URL}/block/*`];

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
        return taoAppTxUrl(txHash);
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
 * Resolve external explorer links for a single operation. Finney maps to tao.app
 * (tx by hash, block by number); other chains map to Polkadot.js (block by hash).
 * The tao.app block link requires the resolved `blockNumber`, so it is omitted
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
            explorer: TAO_APP_EXPLORER_NAME,
            txUrl: taoAppTxUrl(params.txHash),
            ...(params.blockNumber != null ? { blockUrl: taoAppBlockUrl(params.blockNumber) } : {}),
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
