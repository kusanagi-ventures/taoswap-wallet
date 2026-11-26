/**
 * Unit tests for URL-building functions (src/shared/__tests__/links.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { FINNEY_GENESIS_HASH } from '../constants';
import {
    TAO_APP_BASE_URL,
    TAO_APP_SAVANT_URL,
    TAO_APP_SAVANT_MATCH_PATTERNS,
    TAO_APP_TX_MATCH_PATTERNS,
    TAO_APP_BLOCK_MATCH_PATTERNS,
    POLKADOT_JS_APPS_MATCH_PATTERNS,
    urlMatchPatternsWithQuery,
    taoAppPortfolioUrl,
    taoAppSavantUrl,
    taoAppTxUrl,
    taoAppBlockUrl,
    isFinneyGenesis,
    polkadotJsBlockUrl,
    txExplorerUrl,
    blockExplorerUrl,
    operationExplorerLinks,
    TAO_APP_EXPLORER_NAME,
    POLKADOT_JS_EXPLORER_NAME,
    COINGECKO_API_BASE_URL,
    coingeckoPriceUrl,
} from '../links';

describe('taoAppPortfolioUrl', () => {
    it('encodes address', () => {
        const addr = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        expect(taoAppPortfolioUrl(addr)).toBe(`${TAO_APP_BASE_URL}/portfolio/${encodeURIComponent(addr)}`);
    });
});

describe('taoAppSavantUrl', () => {
    it('appends the encoded query to the Savant URL', () => {
        expect(taoAppSavantUrl('hello world')).toBe(`${TAO_APP_SAVANT_URL}?q=hello%20world`);
    });

    it('encodes reserved characters and newlines', () => {
        const query = 'Explain this Bittensor extrinsic:\nfoo & bar';
        expect(taoAppSavantUrl(query)).toBe(`${TAO_APP_SAVANT_URL}?q=${encodeURIComponent(query)}`);
    });
});

describe('urlMatchPatternsWithQuery', () => {
    it('returns the bare URL and a query-string wildcard variant', () => {
        const url = 'https://www.tao.app/portfolio/5abc';
        expect(urlMatchPatternsWithQuery(url)).toEqual([url, `${url}?*`]);
    });
});

describe('TAO_APP_SAVANT_MATCH_PATTERNS', () => {
    it('matches the bare Savant URL and any query string variant', () => {
        expect(TAO_APP_SAVANT_MATCH_PATTERNS).toEqual([TAO_APP_SAVANT_URL, `${TAO_APP_SAVANT_URL}?*`]);
    });
});

describe('txExplorerUrl', () => {
    const hash = '0xabc123';
    const blockHashVal = '0xblockhash456';

    it('returns tao.app link when genesisHash matches Finney', () => {
        expect(txExplorerUrl(hash, FINNEY_GENESIS_HASH, 'wss://entrypoint-finney.opentensor.ai:443')).toBe(
            `https://www.tao.app/tx/${hash}`,
        );
    });

    it('returns tao.app link for Finney even when blockHash is provided', () => {
        expect(
            txExplorerUrl(hash, FINNEY_GENESIS_HASH, 'wss://entrypoint-finney.opentensor.ai:443', blockHashVal),
        ).toBe(`https://www.tao.app/tx/${hash}`);
    });

    it('returns polkadot.js.org explorer/query link for non-Finney with blockHash', () => {
        const customGenesis = '0x1234567890abcdef';
        const rpc = 'ws://127.0.0.1:9944';
        const url = txExplorerUrl(hash, customGenesis, rpc, blockHashVal);
        expect(url).toBe(
            `https://polkadot.js.org/apps/?rpc=${encodeURIComponent(rpc)}#/explorer/query/${blockHashVal}`,
        );
    });

    it('returns undefined for non-Finney without blockHash', () => {
        const customGenesis = '0x1234567890abcdef';
        const rpc = 'ws://127.0.0.1:9944';
        expect(txExplorerUrl(hash, customGenesis, rpc)).toBeUndefined();
    });

    it('returns undefined for empty genesisHash (testnet) without blockHash', () => {
        const rpc = 'wss://test.finney.opentensor.ai:443';
        expect(txExplorerUrl(hash, '', rpc)).toBeUndefined();
    });
});

describe('blockExplorerUrl', () => {
    const blockHashVal = '0xblockhash456';

    it('returns undefined for Finney', () => {
        expect(
            blockExplorerUrl(blockHashVal, FINNEY_GENESIS_HASH, 'wss://entrypoint-finney.opentensor.ai:443'),
        ).toBeUndefined();
    });

    it('returns polkadot.js explorer link for non-Finney', () => {
        const customGenesis = '0x1234567890abcdef';
        const rpc = 'ws://127.0.0.1:9944';
        expect(blockExplorerUrl(blockHashVal, customGenesis, rpc)).toBe(
            `https://polkadot.js.org/apps/?rpc=${encodeURIComponent(rpc)}#/explorer/query/${blockHashVal}`,
        );
    });
});

describe('isFinneyGenesis', () => {
    it('is true only for the Finney genesis hash', () => {
        expect(isFinneyGenesis(FINNEY_GENESIS_HASH)).toBe(true);
        expect(isFinneyGenesis('0xdeadbeef')).toBe(false);
        expect(isFinneyGenesis('')).toBe(false);
    });
});

describe('taoAppTxUrl / taoAppBlockUrl', () => {
    it('builds the tao.app transaction page from a hash', () => {
        expect(taoAppTxUrl('0xabc')).toBe(`${TAO_APP_BASE_URL}/tx/0xabc`);
    });

    it('builds the tao.app block page from a block number', () => {
        expect(taoAppBlockUrl(5123456)).toBe(`${TAO_APP_BASE_URL}/block/5123456`);
    });
});

describe('polkadotJsBlockUrl', () => {
    it('builds a polkadot.js explorer query for a block hash', () => {
        const rpc = 'ws://127.0.0.1:9944';
        expect(polkadotJsBlockUrl('0xblk', rpc)).toBe(
            `https://polkadot.js.org/apps/?rpc=${encodeURIComponent(rpc)}#/explorer/query/0xblk`,
        );
    });
});

describe('explorer match patterns', () => {
    it('reuse a single tao.app tx tab across hashes', () => {
        expect(TAO_APP_TX_MATCH_PATTERNS).toEqual([`${TAO_APP_BASE_URL}/tx/*`]);
    });

    it('reuse a single tao.app block tab across block numbers', () => {
        expect(TAO_APP_BLOCK_MATCH_PATTERNS).toEqual([`${TAO_APP_BASE_URL}/block/*`]);
    });

    it('reuse a single Polkadot.js Apps tab regardless of rpc/fragment', () => {
        expect(POLKADOT_JS_APPS_MATCH_PATTERNS).toEqual(['https://polkadot.js.org/apps/*']);
    });
});

describe('operationExplorerLinks', () => {
    const rpc = 'wss://entrypoint-finney.opentensor.ai:443';

    it('maps Finney to tao.app tx + block (block requires resolved number)', () => {
        expect(
            operationExplorerLinks({
                genesisHash: FINNEY_GENESIS_HASH,
                rpcEndpoint: rpc,
                txHash: '0xtx',
                blockHash: '0xblk',
                blockNumber: 42,
            }),
        ).toEqual({
            explorer: TAO_APP_EXPLORER_NAME,
            txUrl: `${TAO_APP_BASE_URL}/tx/0xtx`,
            blockUrl: `${TAO_APP_BASE_URL}/block/42`,
        });
    });

    it('omits the tao.app block link until the block number is known', () => {
        const links = operationExplorerLinks({
            genesisHash: FINNEY_GENESIS_HASH,
            rpcEndpoint: rpc,
            txHash: '0xtx',
            blockHash: '0xblk',
        });
        expect(links.txUrl).toBe(`${TAO_APP_BASE_URL}/tx/0xtx`);
        expect(links.blockUrl).toBeUndefined();
    });

    it('maps non-Finney chains to a Polkadot.js block link (no tx link)', () => {
        const rpcTest = 'wss://test.finney.opentensor.ai:443';
        const links = operationExplorerLinks({
            genesisHash: '',
            rpcEndpoint: rpcTest,
            txHash: '0xtx',
            blockHash: '0xblk',
            blockNumber: 42,
        });
        expect(links.explorer).toBe(POLKADOT_JS_EXPLORER_NAME);
        expect(links.txUrl).toBeUndefined();
        expect(links.blockUrl).toBe(polkadotJsBlockUrl('0xblk', rpcTest));
    });
});

describe('coingeckoPriceUrl', () => {
    it('encodes currency', () => {
        expect(coingeckoPriceUrl('usd')).toBe(`${COINGECKO_API_BASE_URL}/simple/price?ids=bittensor&vs_currencies=usd`);
        expect(coingeckoPriceUrl('cad')).toBe(`${COINGECKO_API_BASE_URL}/simple/price?ids=bittensor&vs_currencies=cad`);
    });
});
