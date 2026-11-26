import { describe, expect, it, vi } from 'vitest';
import { blake2AsHex } from '@polkadot/util-crypto';
import { ChainHarness } from '../fixtures/chain';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';

describe('ChainHarness finalized receipt', () => {
    it('returns the actual hash of exact submitted bytes and their block index', async () => {
        const signed = `0x${'ab'.repeat(40)}`;
        const blockHash = `0x${'12'.repeat(32)}`;
        const request = vi.fn(async () => ({ block: { extrinsics: ['0x00', signed] } }));
        const client = {
            request,
            _request: vi.fn((_method, _params, callbacks) => {
                callbacks.onSuccess('subscription', (_id: string, subscriber: { next: (status: unknown) => void }) => {
                    queueMicrotask(() => subscriber.next({ finalized: blockHash }));
                    return () => {};
                });
            }),
        };
        const chain = new ChainHarness('ws://fixture.invalid');
        vi.spyOn(chain, 'connect').mockResolvedValue(client as never);
        // Exercise the receipt boundary without generating a fixture signature or opening a socket.
        const result = await (
            chain as unknown as {
                submitAndWatch: (bytes: string) => Promise<unknown>;
            }
        ).submitAndWatch(signed);
        expect(result).toEqual({ txHash: blake2AsHex(signed, 256), blockHash, extrinsicIndex: 1 });
        expect(client._request).toHaveBeenCalledWith('author_submitAndWatchExtrinsic', [signed], expect.anything());
        expect(request).toHaveBeenCalledWith('chain_getBlock', [blockHash]);
    });
});

describe('ChainHarness crypto activation', () => {
    const metadata = toHex(
        gunzipSync(
            readFileSync(
                new URL('../../../../src/background/signing/__fixtures__/runtime-487.scale.gz', import.meta.url),
            ),
        ),
    );
    it.each(['already-enabled', 'activate', 'not-finalized', 'bad-metadata'])(
        'requires finalized HashedAccounts activation: %s',
        async (scenario) => {
            let submitted = false;
            const chain = new ChainHarness('ws://fixture.invalid');
            const request = vi.fn(async (method: string) => {
                if (method === 'chain_getFinalizedHead') return submitted ? 'after' : 'before';
                if (method === 'state_getMetadata') return scenario === 'bad-metadata' ? '0x00' : metadata;
                if (method === 'state_getStorage')
                    return scenario === 'already-enabled' || (submitted && scenario === 'activate') ? '0x01' : '0x00';
                throw new Error(method);
            });
            vi.spyOn(chain, 'connect').mockResolvedValue({ request } as never);
            vi.spyOn(chain, 'devPair').mockReturnValue({ address: 'alice' } as never);
            const call = vi
                .spyOn(chain as unknown as { papiCall: (...args: unknown[]) => unknown }, 'papiCall')
                .mockReturnValue({ type: 'fixture' });
            const submit = vi.spyOn(chain, 'signAndWaitFinalized').mockImplementation(async () => {
                submitted = true;
                return 'activation';
            });
            if (scenario === 'bad-metadata') {
                await expect(chain.enableHashedAccounts()).rejects.toThrow();
                expect(submit).not.toHaveBeenCalled();
            } else if (scenario === 'not-finalized') {
                await expect(chain.enableHashedAccounts()).rejects.toThrow('activation did not finalize');
            } else {
                await expect(chain.enableHashedAccounts()).resolves.toEqual({
                    finalizedHash: scenario === 'activate' ? 'after' : 'before',
                    activationTxHash: scenario === 'activate' ? 'activation' : undefined,
                });
            }
            if (scenario === 'already-enabled') expect(submit).not.toHaveBeenCalled();
            if (scenario === 'activate' || scenario === 'not-finalized') {
                expect(call).toHaveBeenCalledWith('AdminUtils', 'sudo_set_hashed_accounts_enabled', [true]);
                expect(submit).toHaveBeenCalledWith({ address: 'alice' }, 'Sudo', 'sudo', [{ type: 'fixture' }]);
                expect(request).toHaveBeenLastCalledWith('state_getStorage', [expect.any(String), 'after']);
            }
            expect(request).toHaveBeenCalledWith('state_getMetadata', ['before']);
        },
    );
});
