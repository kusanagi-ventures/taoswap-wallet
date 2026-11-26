/**
 * Unit tests for wrapping proxy-pallet calls in `proxy.proxy`.
 *
 * A proxy-pallet call that is not itself a wrapper (`add_proxy`, `kill_pure`, ...)
 * must still be wrapped when the plan routes through a proxy. Skipping the wrap
 * would sign the inner call as the delegate, so `add_proxy` would land on the
 * controller account instead of the pure proxy.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import { wrapCallForProxyOrAnnounce } from '../proxy-chain';

const ADD_PROXY_HEX = '0x1e01aabbcc';
const TRANSFER_HEX = '0x0400aabbcc';
const WRAPPED_BYTES = new Uint8Array([0x1e, 0x00, 0xff]);
const WRAPPED_HEX = '0x1e00ff';
const REAL_ADDRESS = '5RealPureProxy';

/**
 * Every call the proxy pallet exposes, with the call index the runtime assigns it. The wrap path
 * takes the inner call as opaque bytes, so this table is what proves it treats them alike — no
 * per-call branch decides whether a call gets wrapped.
 */
const PROXY_PALLET_CALLS: ReadonlyArray<readonly [string, string]> = [
    ['proxy', '0x1e00'],
    ['add_proxy', '0x1e01'],
    ['remove_proxy', '0x1e02'],
    ['remove_proxies', '0x1e03'],
    ['create_pure', '0x1e04'],
    ['kill_pure', '0x1e05'],
    ['announce', '0x1e06'],
    ['remove_announcement', '0x1e07'],
    ['reject_announcement', '0x1e08'],
    ['proxy_announced', '0x1e09'],
    ['poke_deposit', '0x1e0a'],
    ['set_real_pays_fee', '0x1e0b'],
];

const mockChainHandle = {
    decodeCall: vi.fn((hex: string) =>
        hex === ADD_PROXY_HEX
            ? { palletName: 'Proxy', methodName: 'add_proxy', args: {} }
            : { palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} },
    ),
    buildCall: vi.fn(() => WRAPPED_BYTES),
    getNonce: vi.fn(async () => 7),
};

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(() => Promise.resolve(mockChainHandle)),
    PALLETS: { Proxy: 'Proxy', Multisig: 'Multisig' },
    CALLS: {
        Proxy: { proxy: 'proxy', announce: 'announce' },
        Multisig: { as_multi: 'as_multi', as_multi_threshold1: 'as_multi_threshold_1' },
    },
    STORAGE: { Proxy: { Proxies: 'Proxies', Announcements: 'Announcements' } },
    CONSTANTS: { Proxy: {} },
    RPC_METHODS: { state_getStorage: 'state_getStorage' },
}));

vi.mock('../chain/transport', () => ({
    trackCallStart: vi.fn(),
    trackCallEnd: vi.fn(),
}));

vi.mock('../proxy-filter', () => ({
    getProxyFilterData: vi.fn(),
    getProxyTypeIndex: vi.fn(() => 0),
}));

beforeEach(() => {
    mockChainHandle.decodeCall.mockClear();
    mockChainHandle.buildCall.mockClear();
});

describe('wrapCallForProxyOrAnnounce — proxy pallet inner calls', () => {
    it('wraps a proxy.add_proxy call instead of returning it unwrapped', async () => {
        const result = await wrapCallForProxyOrAnnounce('wss://test', ADD_PROXY_HEX, REAL_ADDRESS, 'Any', 0);

        expect(result.wrappedHex).not.toBe(ADD_PROXY_HEX);
        expect(result.wrappedHex).toBe(WRAPPED_HEX);
        expect(result.isAnnounce).toBe(false);
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith(
            'Proxy',
            'proxy',
            expect.objectContaining({ real: { Id: REAL_ADDRESS }, force_proxy_type: 'Any' }),
        );
    });

    it('announces a proxy.add_proxy call when the delegate has a delay', async () => {
        const result = await wrapCallForProxyOrAnnounce('wss://test', ADD_PROXY_HEX, REAL_ADDRESS, 'Any', 5);

        expect(result.isAnnounce).toBe(true);
        expect(result.callHash).toMatch(/^0x[0-9a-f]{64}$/);
        expect(result.callDataHex).toBe(ADD_PROXY_HEX);
    });

    it('still wraps ordinary calls from other pallets', async () => {
        const result = await wrapCallForProxyOrAnnounce('wss://test', TRANSFER_HEX, REAL_ADDRESS, 'Any', 0);

        expect(result.wrappedHex).toBe(WRAPPED_HEX);
    });
});

describe('wrapCallForProxyOrAnnounce — every proxy pallet call', () => {
    it.each(PROXY_PALLET_CALLS)('wraps proxy.%s in proxy.proxy with the inner bytes untouched', async (_name, hex) => {
        mockChainHandle.buildCall.mockClear();

        const result = await wrapCallForProxyOrAnnounce('wss://test', hex, REAL_ADDRESS, 'Any', 0);

        expect(result.wrappedHex).toBe(WRAPPED_HEX);
        expect(result.isAnnounce).toBe(false);
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Proxy', 'proxy', {
            real: { Id: REAL_ADDRESS },
            force_proxy_type: 'Any',
            call: fromHex(hex),
        });
    });

    it.each(PROXY_PALLET_CALLS)('announces proxy.%s by the hash of the inner bytes', async (_name, hex) => {
        mockChainHandle.buildCall.mockClear();

        const result = await wrapCallForProxyOrAnnounce('wss://test', hex, REAL_ADDRESS, 'Any', 5);

        const expectedHash = toHex(blake2b(fromHex(hex), { dkLen: 32 }));
        expect(result.isAnnounce).toBe(true);
        expect(result.callHash).toBe(expectedHash);
        // Recovery re-derives the call from this, so it must be the inner call verbatim.
        expect(result.callDataHex).toBe(hex);
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Proxy', 'announce', {
            real: { Id: REAL_ADDRESS },
            call_hash: expectedHash,
        });
    });

    it('wraps a call that is already a proxy.proxy wrapper, producing a second hop', async () => {
        mockChainHandle.buildCall.mockClear();
        const alreadyWrapped = '0x1e00deadbeef';

        const result = await wrapCallForProxyOrAnnounce('wss://test', alreadyWrapped, REAL_ADDRESS, 'Any', 0);

        expect(result.wrappedHex).toBe(WRAPPED_HEX);
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Proxy', 'proxy', {
            real: { Id: REAL_ADDRESS },
            force_proxy_type: 'Any',
            call: fromHex(alreadyWrapped),
        });
    });
});
