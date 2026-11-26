import { describe, expect, it, vi } from 'vitest';
import {
    buildStakeCallData,
    buildProxyStakeCallData,
    buildProxyBatchStakeCallData,
    buildProxyAnnouncementCallData,
    buildProxyAnnouncedCallData,
} from '../staking-tx';
import { PALLETS, CALLS } from '../../chain/pallets';

const announceBytes = new Uint8Array([29, 4]);
const announcedBytes = new Uint8Array([29, 9]);
const batchBytes = new Uint8Array([26, 2]);

let callCounter = 0;
function makeChain() {
    callCounter = 0;
    return {
        buildCall: vi.fn((pallet: string, method: string) => {
            callCounter++;
            if (pallet === PALLETS.SubtensorModule) return new Uint8Array([5, callCounter]);
            if (method === CALLS.Proxy.proxy) return new Uint8Array([29, callCounter]);
            if (method === CALLS.Proxy.announce) return announceBytes;
            if (method === CALLS.Proxy.proxy_announced) return announcedBytes;
            return new Uint8Array([0, callCounter]);
        }),
        buildBatchAll: vi.fn(() => batchBytes),
    } as any;
}

describe('staking proxy callData builders', () => {
    it('wraps a single staking call with proxy.proxy', () => {
        const chain = makeChain();
        const inner = buildStakeCallData(chain, '5Hotkey', 1, '100', '123', true);
        const wrapped = buildProxyStakeCallData(chain, inner, {
            realAddress: '5Real',
            proxyType: 'Staking',
            delay: 0,
        });

        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.Proxy, CALLS.Proxy.proxy, ['5Real', 'Staking', inner]);
        expect(wrapped).toBeInstanceOf(Uint8Array);
        expect(chain.buildBatchAll).not.toHaveBeenCalled();
    });

    it('builds batch proxy staking as batchAll of proxy.proxy calls', () => {
        const chain = makeChain();
        const callA = new Uint8Array([10, 1]);
        const callB = new Uint8Array([10, 2]);
        buildProxyBatchStakeCallData(chain, [callA, callB], {
            realAddress: '5Real',
            proxyType: 'Staking',
            delay: 0,
        });

        expect(chain.buildCall).toHaveBeenCalledTimes(2);
        expect(chain.buildBatchAll).toHaveBeenCalled();
    });

    it('rejects delayed proxy input in zero-delay proxy builders', () => {
        const chain = makeChain();
        const inner = buildStakeCallData(chain, '5Hotkey', 1, '100', '123', true);
        const delayedProxy = {
            realAddress: '5Real',
            proxyType: 'Staking',
            delay: 5,
        };

        expect(() => buildProxyStakeCallData(chain, inner, delayedProxy)).toThrow(
            'Delayed proxy staking must be built as an announcement.',
        );
        expect(() => buildProxyBatchStakeCallData(chain, [inner], delayedProxy)).toThrow(
            'Delayed proxy staking batches must be built as announcements.',
        );
    });

    it('builds proxy.announce with blake2b call hash of the inner callData', () => {
        const chain = makeChain();
        const inner = new Uint8Array([5, 1, 2, 3]);
        const announced = buildProxyAnnouncementCallData(chain, inner, {
            realAddress: '5Real',
            proxyType: 'Staking',
            delay: 5,
        });

        expect(announced.callHash).toMatch(/^0x[0-9a-f]{64}$/);
        expect(announced.callDataHex).toBe('0x05010203');
        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.Proxy, CALLS.Proxy.announce, [
            '5Real',
            announced.callHash,
        ]);
    });

    it('builds proxy.proxyAnnounced with delegate, real, proxy type and inner callData', () => {
        const chain = makeChain();
        const inner = new Uint8Array([5, 1]);
        buildProxyAnnouncedCallData(chain, inner, {
            delegateAddress: '5Delegate',
            realAddress: '5Real',
            proxyType: 'Staking',
        });

        expect(chain.buildCall).toHaveBeenCalledWith(PALLETS.Proxy, CALLS.Proxy.proxy_announced, [
            '5Delegate',
            '5Real',
            'Staking',
            inner,
        ]);
    });
});
