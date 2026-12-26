import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeAddress } from '@polkadot/util-crypto';
import { fromHex } from '@polkadot-api/utils';
import { readBlockDetails, resolveOutcome } from '../block-details';
import { CRYPTO_PROFILES, loadCryptoSdk } from '../../../platform/subtensor-crypto';
import metadata from '../../../platform/subtensor-crypto/__fixtures__/metadata.json';
import transactions from '../../../platform/subtensor-crypto/__fixtures__/native-transactions.json';
import type { ChainHandle, InclusionEvent, RawDecodedCall } from '../../chain';
vi.mock('../../call-args', () => ({ serializeArgValue: (value: unknown) => String(value) }));
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
});
const blockHash = `0x${'11'.repeat(32)}`;
function event(section: string, method: string, data = {}, index = 0): InclusionEvent {
    return {
        phase: { isApplyExtrinsic: true, asApplyExtrinsic: index },
        event: { section, method, data: { ...data, length: Object.keys(data).length } },
    };
}
function chainFor(extrinsic: string, canonical = blockHash): ChainHandle {
    return {
        specVersion: 487,
        getMetadataHex: () => metadata.hex,
        request: async (method: string) => {
            if (method === 'chain_getBlock')
                return {
                    block: {
                        header: {
                            number: '0xa',
                            parentHash: 'parent',
                            stateRoot: 'state',
                            extrinsicsRoot: 'extrinsics',
                        },
                        extrinsics: [extrinsic],
                    },
                };
            if (method === 'chain_getFinalizedHead') return blockHash;
            if (method === 'chain_getHeader') return { number: '0xb' };
            if (method === 'chain_getBlockHash') return canonical;
            if (method === 'state_getRuntimeVersion') return { specVersion: 487 };
            throw new Error(method);
        },
        getStorage: async () => 10n,
        getBlockEvents: async () => [event('system', 'ExtrinsicSuccess')],
        decodeModuleError: () => 'decoded failure',
    } as unknown as ChainHandle;
}
describe('block authorization display', () => {
    it.each(transactions.filter((row) => row.era === '00'))(
        'displays native profile $code exact generation $generation and actual AccountId',
        async (row) => {
            const result = await readBlockDetails(chainFor(row.signedTransaction), blockHash, []);
            const ext = result.extrinsics[0];
            expect(ext.authorizationProfile).toBe(
                Object.entries(CRYPTO_PROFILES).find(([, value]) => value.code === row.code)?.[0],
            );
            expect(ext.authorizationGeneration).toBe(row.generation);
            expect(decodeAddress(ext.signer!)).toEqual(fromHex(row.accountId));
            expect(result.finalized).toBe(true);
        },
    );
    it('does not call an orphan finalized merely because its height is lower', async () => {
        expect(
            (await readBlockDetails(chainFor(transactions[0].signedTransaction, `0x${'22'.repeat(32)}`), blockHash, []))
                .finalized,
        ).toBe(false);
    });
    it('does not claim finality with a malformed finalized header', async () => {
        const chain = chainFor(transactions[0].signedTransaction);
        const original = chain.request;
        chain.request = async (method, params) =>
            method === 'chain_getHeader' ? { number: 'invalid' } : original(method, params);
        expect((await readBlockDetails(chain, blockHash, [])).finalized).toBe(false);
    });
    it('malformed extrinsics do not invent a carrier signer or successful dispatch', async () => {
        const ext = (await readBlockDetails(chainFor('0x0000'), blockHash, [])).extrinsics[0];
        expect(ext.signer).toBeUndefined();
        expect(ext.authorizationProfile).toBeUndefined();
        expect(ext.success).toBeUndefined();
    });
});
const leaf: RawDecodedCall = { palletName: 'System', methodName: 'remark', args: {} };
const proxy: RawDecodedCall = { palletName: 'Proxy', methodName: 'proxy', args: {}, innerCalls: [leaf] };
describe('block dispatch evidence', () => {
    const chain = chainFor('0x00');
    it('requires nested results and ignores foreign failures', () => {
        expect(resolveOutcome(chain, [event('system', 'ExtrinsicSuccess')], proxy).success).toBeUndefined();
        expect(
            resolveOutcome(
                chain,
                [
                    event('system', 'ExtrinsicSuccess'),
                    event('proxy', 'ProxyExecuted', { result: { type: 'Ok' } }),
                    event('system', 'ExtrinsicFailed', {}, 1),
                ],
                proxy,
            ),
        ).toEqual({ success: true, execution: 'executed' });
    });
    it('inner proxy and utility failure overrides outer success', () => {
        for (const failure of [
            event('proxy', 'ProxyExecuted', { result: { type: 'Err', value: { type: 'BadOrigin' } } }),
            event('utility', 'BatchInterrupted', { error: { type: 'BadOrigin' } }),
        ]) {
            expect(resolveOutcome(chain, [event('system', 'ExtrinsicSuccess'), failure], proxy).success).toBe(false);
        }
    });
    it('distinguishes multisig approval from execution and missing evidence', () => {
        const call = { palletName: 'Multisig', methodName: 'as_multi', args: {}, innerCalls: [proxy] };
        expect(
            resolveOutcome(chain, [event('system', 'ExtrinsicSuccess'), event('multisig', 'NewMultisig')], call),
        ).toEqual({ success: true, execution: 'approval' });
        expect(
            resolveOutcome(
                chain,
                [
                    event('system', 'ExtrinsicSuccess'),
                    event('multisig', 'MultisigExecuted', { result: { type: 'Ok' } }),
                ],
                call,
            ).success,
        ).toBeUndefined();
    });
});
