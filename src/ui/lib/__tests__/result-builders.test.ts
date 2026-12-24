/**
 * Unit tests for result-builders — behavior that must stay aligned with chain/explorer rules.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import {
    buildAnnouncementResult,
    buildBatchResult,
    buildCallbackResult,
    buildInspectParams,
    buildNestedResult,
    buildPostSignResult,
    buildResultHashes,
    buildSingleResult,
    buildStakeResultProps,
} from '../result-builders';

const FINNEY_NETWORK = {
    genesisHash: FINNEY_GENESIS_HASH,
    rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443',
};

const CUSTOM_NETWORK = {
    genesisHash: '0x1234567890abcdef',
    rpcEndpoint: 'ws://127.0.0.1:9944',
};

const TX_HASH = '0xabc123def4567890123456789012345678901234567890123456789012345678';
const BLOCK_HASH = '0xblockhash456789012345678901234567890123456789012345678901234567890';
const INNER_TX = '0xinner123456789012345678901234567890123456789012345678901234567890';

describe('result-builders', () => {
    it('buildResultHashes: Finney extrinsic on taoswap.org, block copy-only; custom chain block on polkadot.js.org', () => {
        const finney = buildResultHashes(FINNEY_NETWORK, TX_HASH, BLOCK_HASH);
        expect(finney[0]).toMatchObject({ kind: 'tx', url: `https://taoswap.org/extrinsics/${TX_HASH}` });
        expect(finney[1]).toMatchObject({ kind: 'block', url: undefined });

        const custom = buildResultHashes(CUSTOM_NETWORK, TX_HASH, BLOCK_HASH);
        expect(custom[0].url).toBeUndefined();
        expect(custom[1].url).toContain(BLOCK_HASH);

        const blockOnly = buildResultHashes(FINNEY_NETWORK, '', BLOCK_HASH);
        expect(blockOnly).toHaveLength(1);
        expect(blockOnly[0].kind).toBe('block');
    });

    it('buildNestedResult: pureProxy inner block hash; mev delay message; innerError tone', () => {
        const pureProxy = buildNestedResult({
            headerTitle: 'Multisig',
            variant: 'pureProxy',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            innerTxHash: INNER_TX,
            network: FINNEY_NETWORK,
        });
        expect(pureProxy.model.title).toBeUndefined();
        expect(pureProxy.model.sections![1].hashes?.some((h) => h.kind === 'block')).toBe(true);

        const mev = buildNestedResult({
            headerTitle: 'Stake',
            variant: 'mevShield',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            innerTxHash: INNER_TX,
            mevDelayedProxy: { proxyDelay: 10, blockTimeSeconds: 12 },
            network: FINNEY_NETWORK,
        });
        expect(mev.model.sections![1].message).toContain('11 blocks');
        expect(mev.model.sections![1].message).toContain('~2 min 12 sec');

        const failed = buildNestedResult({
            headerTitle: 'Multisig',
            variant: 'pureProxy',
            innerError: 'Inner failed',
            network: FINNEY_NETWORK,
        });
        expect(failed.model.sections![1].tone).toBe('error');
    });

    it('buildStakeResultProps routes mev, delayed proxy, and direct success', () => {
        const base = {
            headerTitle: 'Stake',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            innerTxHash: INNER_TX,
            network: FINNEY_NETWORK,
            announceTitle: 'Staking announced',
            successTitle: 'Done',
            doneLabel: 'Done',
            onBack: () => undefined,
            onDone: () => undefined,
            blockTimeSeconds: 12,
        };

        expect(
            buildStakeResultProps({ ...base, viaMevShield: true, viaProxy: true, proxyDelay: 5 }).model.sections,
        ).toHaveLength(2);
        expect(buildStakeResultProps({ ...base, viaMevShield: false, viaProxy: true, proxyDelay: 3 }).model.tone).toBe(
            'pending',
        );
        expect(buildStakeResultProps({ ...base, viaMevShield: false, viaProxy: false, proxyDelay: 0 }).model.tone).toBe(
            'success',
        );
    });

    // The envelope of a shielded operation succeeds whatever becomes of what it carried: its details said "Operation succeeded".
    it('opens the details of a failed shielded operation on the failure', () => {
        const failed = {
            headerTitle: 'Multisig operation',
            status: 'error',
            title: 'Failed',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            error: 'NotEnoughStake',
            network: FINNEY_NETWORK,
            onDone: () => undefined,
        } as const;
        expect(buildCallbackResult({ ...failed, innerTxHash: '0xinner' }).model.inspect).toMatchObject({
            variant: 'mevShield',
            innerTxHash: '0xinner',
            innerError: 'NotEnoughStake',
        });
        expect(buildCallbackResult(failed).model.inspect).toMatchObject({ variant: 'single' });
        expect(buildCallbackResult(failed).model.inspect).not.toHaveProperty('innerError');
    });

    it('buildCallbackResult and buildBatchResult handle success/error paths', () => {
        const onDone = () => undefined;
        const success = buildCallbackResult({
            headerTitle: 'Multisig operation',
            status: 'success',
            title: 'Executed',
            network: FINNEY_NETWORK,
            onDone,
        });
        expect(success.primaryAction?.label).toBe('Done');

        const error = buildCallbackResult({
            headerTitle: 'Multisig operation',
            status: 'error',
            title: 'Failed',
            error: 'Insufficient balance',
            network: FINNEY_NETWORK,
            doneLabel: 'Close',
            onDone,
        });
        expect(error.model.tone).toBe('error');

        const batch = buildBatchResult({
            headerTitle: 'Proxy',
            tone: 'warning',
            title: 'Partial revoke',
            items: [
                { success: true, txHash: TX_HASH, blockHash: BLOCK_HASH },
                { success: false, error: 'Revoke failed' },
            ],
            network: FINNEY_NETWORK,
        });
        expect(batch.model.items![0].txUrl).toContain('taoswap.org');
        expect(batch.model.items![1].error).toBe('Revoke failed');
    });

    it('buildInspectParams: requires tx + block + network context, carries variant and inner fields', () => {
        expect(
            buildInspectParams({ variant: 'single', network: FINNEY_NETWORK, txHash: TX_HASH, blockHash: BLOCK_HASH }),
        ).toEqual({
            variant: 'single',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            genesisHash: FINNEY_NETWORK.genesisHash,
            rpcEndpoint: FINNEY_NETWORK.rpcEndpoint,
        });

        expect(
            buildInspectParams({ variant: 'single', network: FINNEY_NETWORK, txHash: '', blockHash: BLOCK_HASH }),
        ).toBeUndefined();
        expect(
            buildInspectParams({ variant: 'single', network: FINNEY_NETWORK, txHash: TX_HASH, blockHash: '' }),
        ).toBeUndefined();
        expect(
            buildInspectParams({
                variant: 'single',
                network: { genesisHash: '', rpcEndpoint: '' },
                txHash: TX_HASH,
                blockHash: BLOCK_HASH,
            }),
        ).toBeUndefined();

        expect(
            buildInspectParams({
                variant: 'mevShield',
                network: FINNEY_NETWORK,
                txHash: TX_HASH,
                blockHash: BLOCK_HASH,
                innerTxHash: INNER_TX,
                innerError: 'proxy.NotProxy',
            }),
        ).toMatchObject({ variant: 'mevShield', innerTxHash: INNER_TX, innerError: 'proxy.NotProxy' });
    });

    it('buildSingleResult and buildNestedResult expose an inspect entry when hashes are present', () => {
        const single = buildSingleResult({
            headerTitle: 'Send',
            tone: 'success',
            title: 'Sent',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            network: FINNEY_NETWORK,
        });
        expect(single.model.inspect).toMatchObject({ variant: 'single', txHash: TX_HASH, blockHash: BLOCK_HASH });

        const nested = buildNestedResult({
            headerTitle: 'Stake',
            variant: 'pureProxy',
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
            innerTxHash: INNER_TX,
            network: FINNEY_NETWORK,
        });
        expect(nested.model.inspect).toMatchObject({ variant: 'pureProxy', innerTxHash: INNER_TX });

        const noHashes = buildNestedResult({
            headerTitle: 'Stake',
            variant: 'pureProxy',
            innerError: 'Inner failed',
            network: FINNEY_NETWORK,
        });
        expect(noHashes.model.inspect).toBeUndefined();
    });

    it('buildAnnouncementResult uses pending tone; buildPostSignResult uses wizard layout', () => {
        expect(
            buildAnnouncementResult({
                headerTitle: 'Send',
                title: 'Announced',
                network: FINNEY_NETWORK,
            }).model.tone,
        ).toBe('pending');

        const postSign = buildPostSignResult({
            title: 'Operation submitted',
            messages: ['Multisig pending', 'Announcement scheduled'],
            network: FINNEY_NETWORK,
            closeLabel: 'Close',
            onClose: () => undefined,
        });
        expect(postSign.layout).toBe('wizard');
        expect(postSign.model.details).toHaveLength(2);

        const single = buildPostSignResult({
            title: 'Operation submitted',
            messages: ['Announcement scheduled'],
            network: FINNEY_NETWORK,
            closeLabel: 'Close',
            onClose: () => undefined,
        });
        expect(single.model.message).toBe('Announcement scheduled');
        expect(single.model.details).toBeUndefined();
    });
});
