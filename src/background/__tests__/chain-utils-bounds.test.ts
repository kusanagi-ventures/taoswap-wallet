/**
 * Unit tests for chain-utils-bounds (src/background/__tests__/chain-utils-bounds.test.ts).
 */
import { describe, expect, it, beforeAll } from 'vitest';
import {
    decodeScaleCompact,
    decodeTransferCall,
    decodeStakingCall,
    tryUnwrapBatchCall,
    isBatchCall,
    isMevShieldCall,
    initChainUtilsFromMetadata,
    enrichChainError,
} from '../chain-utils';

const palletIndices: Record<string, number> = {
    Balances: 0x05,
    SubtensorModule: 0x07,
    Utility: 0x0b,
    Proxy: 0x10,
    MevShield: 0x1e,
};

const mockChain = {
    getPalletIndex: (name: string) => palletIndices[name] ?? -1,
} as never;

beforeAll(() => {
    initChainUtilsFromMetadata(mockChain);
});

describe('decodeScaleCompact bounds checks', () => {
    it('throws when offset is out of bounds', () => {
        const bytes = new Uint8Array([0x04]);
        expect(() => decodeScaleCompact(bytes, 1)).toThrow(/offset 1 out of bounds/);
    });

    it('throws on empty buffer', () => {
        expect(() => decodeScaleCompact(new Uint8Array([]), 0)).toThrow(/offset 0 out of bounds/);
    });

    it('throws when mode-1 needs 2 bytes but only has 1', () => {
        // mode-1: b0 & 3 === 1 → 0x01
        const bytes = new Uint8Array([0x01]);
        expect(() => decodeScaleCompact(bytes, 0)).toThrow(/need 2 bytes/);
    });

    it('throws when mode-2 needs 4 bytes but only has 2', () => {
        // mode-2: b0 & 3 === 2 → 0x02
        const bytes = new Uint8Array([0x02, 0x00]);
        expect(() => decodeScaleCompact(bytes, 0)).toThrow(/need 4 bytes/);
    });

    it('throws when big-integer mode has insufficient bytes', () => {
        // mode-3: b0 & 3 === 3, n = (b0 >> 2) + 4
        // b0 = 0x07 → n = (7>>2)+4 = 5, needs 6 bytes total
        const bytes = new Uint8Array([0x07, 0x01, 0x02]);
        expect(() => decodeScaleCompact(bytes, 0)).toThrow(/need.*bytes for big-integer/);
    });

    it('still decodes valid mode-0 data', () => {
        expect(decodeScaleCompact(new Uint8Array([0x04]), 0)).toEqual([1n, 1]);
    });

    it('still decodes valid mode-1 data', () => {
        expect(decodeScaleCompact(new Uint8Array([0x01, 0x01]), 0)).toEqual([64n, 2]);
    });

    it('still decodes valid mode-2 data', () => {
        expect(decodeScaleCompact(new Uint8Array([0x02, 0x00, 0x01, 0x00]), 0)).toEqual([16384n, 4]);
    });
});

describe('decodeTransferCall', () => {
    const PUBKEY_HEX = 'aa'.repeat(32);
    const PUBKEY_BYTES = new Uint8Array(32).fill(0xaa);

    function buildTransferHex(
        palletIdx: number,
        callIdx: number,
        pubkey: string,
        compactAmountBytes: number[],
    ): string {
        const pallet = palletIdx.toString(16).padStart(2, '0');
        const call = callIdx.toString(16).padStart(2, '0');
        const multiAddr = '00';
        const compact = compactAmountBytes.map((b) => b.toString(16).padStart(2, '0')).join('');
        return '0x' + pallet + call + multiAddr + pubkey + compact;
    }

    it('decodes transferKeepAlive (0x0503) with mode-0 compact (1 rao)', () => {
        const hex = buildTransferHex(0x05, 0x03, PUBKEY_HEX, [0x04]);
        const result = decodeTransferCall(hex);
        expect(result).not.toBeNull();
        expect(result!.callName).toBe('transferKeepAlive');
        expect(result!.amountRao).toBe(1n);
        expect(Array.from(result!.recipientPubKey)).toEqual(Array.from(PUBKEY_BYTES));
    });

    it('decodes transfer (0x0500) with mode-0 compact (63 rao)', () => {
        const hex = buildTransferHex(0x05, 0x00, PUBKEY_HEX, [0xfc]);
        const result = decodeTransferCall(hex);
        expect(result).not.toBeNull();
        expect(result!.callName).toBe('transfer');
        expect(result!.amountRao).toBe(63n);
    });

    it('decodes transferKeepAlive with mode-2 compact (1 TAO = 1_000_000_000 rao)', () => {
        const hex = buildTransferHex(0x05, 0x03, PUBKEY_HEX, [0x02, 0x28, 0x6b, 0xee]);
        const result = decodeTransferCall(hex);
        expect(result).not.toBeNull();
        expect(result!.amountRao).toBe(1_000_000_000n);
    });

    it('decodes transferKeepAlive with mode-1 compact (100 rao)', () => {
        const hex = buildTransferHex(0x05, 0x03, PUBKEY_HEX, [0x91, 0x01]);
        const result = decodeTransferCall(hex);
        expect(result).not.toBeNull();
        expect(result!.amountRao).toBe(100n);
    });

    it('returns null for non-balances pallet (0x06)', () => {
        const hex = buildTransferHex(0x06, 0x03, PUBKEY_HEX, [0x04]);
        expect(decodeTransferCall(hex)).toBeNull();
    });

    it('returns null for unknown call index (0x0502)', () => {
        const hex = buildTransferHex(0x05, 0x02, PUBKEY_HEX, [0x04]);
        expect(decodeTransferCall(hex)).toBeNull();
    });

    it('returns null for non-Id MultiAddress variant (0x01)', () => {
        const hex = '0x0503' + '01' + PUBKEY_HEX + '04';
        expect(decodeTransferCall(hex)).toBeNull();
    });

    it('returns null for truncated hex (too short for pubkey)', () => {
        expect(decodeTransferCall('0x050300' + 'aa'.repeat(10))).toBeNull();
    });

    it('returns null for empty string', () => {
        expect(decodeTransferCall('')).toBeNull();
    });

    it('returns null for non-hex garbage', () => {
        expect(decodeTransferCall('not-hex-data')).toBeNull();
    });
});

describe('decodeStakingCall', () => {
    // Real hex produced by SubtensorModule.add_stake(hotkey=Alice, netuid=1, amount=1_000_000_000)
    const ADD_STAKE_HEX = '0x0702d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010000ca9a3b00000000';
    // Real hex produced by SubtensorModule.remove_stake(hotkey=Alice, netuid=1, amount=500_000_000)
    const REMOVE_STAKE_HEX =
        '0x0703d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d01000065cd1d00000000';
    // Real hex produced by SubtensorModule.add_stake_burn(hotkey=Alice, netuid=18, amount=2_000_000_000, limit=None)
    const ADD_STAKE_BURN_HEX =
        '0x0784d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d1200009435770000000000';
    // Real hex produced by SubtensorModule.move_stake(origin=Alice, dest=Bob, netuid 1->18, amount=1e9)
    const MOVE_STAKE_HEX =
        '0x0755d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a480100120000ca9a3b00000000';

    const ALICE_PUBKEY = Uint8Array.from([
        0xd4, 0x35, 0x93, 0xc7, 0x15, 0xfd, 0xd3, 0x1c, 0x61, 0x14, 0x1a, 0xbd, 0x04, 0xa9, 0x9f, 0xd6, 0x82, 0x2c,
        0x85, 0x58, 0x85, 0x4c, 0xcd, 0xe3, 0x9a, 0x56, 0x84, 0xe7, 0xa5, 0x6d, 0xa2, 0x7d,
    ]);
    const BOB_PUBKEY = Uint8Array.from([
        0x8e, 0xaf, 0x04, 0x15, 0x16, 0x87, 0x73, 0x63, 0x26, 0xc9, 0xfe, 0xa1, 0x7e, 0x25, 0xfc, 0x52, 0x87, 0x61,
        0x36, 0x93, 0xc9, 0x12, 0x90, 0x9c, 0xb2, 0x26, 0xaa, 0x47, 0x94, 0xf2, 0x6a, 0x48,
    ]);

    it('decodes add_stake (1 TAO to subnet 1)', () => {
        const r = decodeStakingCall(ADD_STAKE_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('addStake');
        expect(r!.netuid).toBe(1);
        expect(r!.amountRao).toBe(1_000_000_000n);
        expect(Array.from(r!.hotkey)).toEqual(Array.from(ALICE_PUBKEY));
    });

    it('decodes remove_stake (0.5 to subnet 1)', () => {
        const r = decodeStakingCall(REMOVE_STAKE_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('removeStake');
        expect(r!.netuid).toBe(1);
        expect(r!.amountRao).toBe(500_000_000n);
    });

    it('decodes add_stake_burn (2 TAO to subnet 18)', () => {
        const r = decodeStakingCall(ADD_STAKE_BURN_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('addStakeBurn');
        expect(r!.netuid).toBe(18);
        expect(r!.amountRao).toBe(2_000_000_000n);
    });

    it('decodes move_stake (subnet 1 -> 18, Alice -> Bob)', () => {
        const r = decodeStakingCall(MOVE_STAKE_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('moveStake');
        expect(Array.from(r!.hotkey)).toEqual(Array.from(ALICE_PUBKEY));
        expect(Array.from(r!.destinationHotkey!)).toEqual(Array.from(BOB_PUBKEY));
        expect(r!.netuid).toBe(1);
        expect(r!.destinationNetuid).toBe(18);
        expect(r!.amountRao).toBe(1_000_000_000n);
    });

    it('decodes move_stake_limit (subnet 1 -> 18, Alice -> Bob)', () => {
        const moved = `${MOVE_STAKE_HEX.replace('0x0755', '0x0795')}0084d7170000000001`;
        expect(decodeStakingCall(moved)).toEqual({
            ...decodeStakingCall(MOVE_STAKE_HEX),
            callName: 'moveStakeLimit',
            limitPriceRao: 400_000_000n,
        });
        expect(decodeStakingCall(moved.slice(0, -2))).toBeNull();
    });

    it('returns null for wrong pallet (0x05)', () => {
        expect(decodeStakingCall('0x0502' + 'aa'.repeat(42))).toBeNull();
    });

    it('returns null for unknown call index (0x0701)', () => {
        expect(decodeStakingCall('0x0701' + 'aa'.repeat(42))).toBeNull();
    });

    it('returns null for truncated add_stake (too short)', () => {
        expect(decodeStakingCall('0x0702' + 'aa'.repeat(20))).toBeNull();
    });

    it('returns null for empty string', () => {
        expect(decodeStakingCall('')).toBeNull();
    });

    it('returns null for balances transfer hex', () => {
        const transferHex = '0x0503' + '00' + 'bb'.repeat(32) + '04';
        expect(decodeStakingCall(transferHex)).toBeNull();
    });

    it('returns null for non-hex data', () => {
        expect(decodeStakingCall('not-a-hex-string')).toBeNull();
    });

    // Real hex from SDK compositions for all staking variants
    const ADD_STAKE_LIMIT_HEX =
        '0x0758d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d120000ca9a3b000000000065cd1d0000000001';
    const REMOVE_STAKE_LIMIT_HEX =
        '0x0759d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d12000065cd1d0000000000a3e1110000000000';
    const SWAP_STAKE_LIMIT_HEX =
        '0x075ad43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d0100120000ca9a3b000000000084d7170000000001';
    const RECYCLE_ALPHA_HEX =
        '0x0765d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d00943577000000001200';
    const BURN_ALPHA_HEX = '0x0766d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d005ed0b2000000001200';
    const REMOVE_STAKE_FULL_LIMIT_HEX =
        '0x0767d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d12000100c2eb0b00000000';

    it('decodes add_stake_limit (1 TAO to subnet 18)', () => {
        const r = decodeStakingCall(ADD_STAKE_LIMIT_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('addStakeLimit');
        expect(r!.netuid).toBe(18);
        expect(r!.amountRao).toBe(1_000_000_000n);
        expect(Array.from(r!.hotkey)).toEqual(Array.from(ALICE_PUBKEY));
    });

    it('decodes remove_stake_limit (0.5 from subnet 18)', () => {
        const r = decodeStakingCall(REMOVE_STAKE_LIMIT_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('removeStakeLimit');
        expect(r!.netuid).toBe(18);
        expect(r!.amountRao).toBe(500_000_000n);
    });

    it.each([
        ['add_stake_limit', ADD_STAKE_LIMIT_HEX, 500_000_000n],
        ['remove_stake_limit', REMOVE_STAKE_LIMIT_HEX, 300_000_000n],
        ['swap_stake_limit', SWAP_STAKE_LIMIT_HEX, 400_000_000n],
        ['remove_stake_full_limit', REMOVE_STAKE_FULL_LIMIT_HEX, 200_000_000n],
        ['remove_stake_full_limit without one', `${REMOVE_STAKE_FULL_LIMIT_HEX.slice(0, 74)}00`, null],
        ['add_stake_burn without one', ADD_STAKE_BURN_HEX, null],
        ['add_stake, which takes none', ADD_STAKE_HEX, undefined],
    ] as const)('reads the limit of %s', (_, hex, limitPriceRao) => {
        expect(decodeStakingCall(hex)!.limitPriceRao).toBe(limitPriceRao);
    });

    it('decodes swap_stake_limit (subnet 1 -> 18)', () => {
        const r = decodeStakingCall(SWAP_STAKE_LIMIT_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('swapStakeLimit');
        expect(r!.netuid).toBe(1);
        expect(r!.destinationNetuid).toBe(18);
        expect(r!.amountRao).toBe(1_000_000_000n);
    });

    it('decodes recycle_alpha (2 TAO on subnet 18, note: amount before netuid)', () => {
        const r = decodeStakingCall(RECYCLE_ALPHA_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('recycleAlpha');
        expect(r!.amountRao).toBe(2_000_000_000n);
        expect(r!.netuid).toBe(18);
    });

    it('decodes burn_alpha (3 TAO on subnet 18, note: amount before netuid)', () => {
        const r = decodeStakingCall(BURN_ALPHA_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('burnAlpha');
        expect(r!.amountRao).toBe(3_000_000_000n);
        expect(r!.netuid).toBe(18);
    });

    it('decodes remove_stake_full_limit (subnet 18)', () => {
        const r = decodeStakingCall(REMOVE_STAKE_FULL_LIMIT_HEX);
        expect(r).not.toBeNull();
        expect(r!.callName).toBe('removeStakeFullLimit');
        expect(r!.netuid).toBe(18);
        expect(r!.amountRao).toBe(0n);
    });

    it('returns null for truncated add_stake_limit (too short)', () => {
        expect(decodeStakingCall('0x0758' + 'aa'.repeat(25))).toBeNull();
    });

    it('returns null for truncated swap_stake_limit (too short)', () => {
        expect(decodeStakingCall('0x075a' + 'aa'.repeat(25))).toBeNull();
    });
});

describe('tryUnwrapBatchCall', () => {
    // Real Utility.batchAll wrapping add_stake: 0x0b02 04 0702...
    const BATCH_ALL_ADD_STAKE =
        '0x0b02040702d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010000ca9a3b00000000';
    const INNER_ADD_STAKE =
        '0x0702d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010000ca9a3b00000000';

    it('unwraps Utility.batchAll and returns inner call hex', () => {
        const inner = tryUnwrapBatchCall(BATCH_ALL_ADD_STAKE);
        expect(inner).not.toBeNull();
        expect(inner).toBe(INNER_ADD_STAKE);
    });

    it('unwrapped inner call decodes as add_stake', () => {
        const inner = tryUnwrapBatchCall(BATCH_ALL_ADD_STAKE);
        const decoded = decodeStakingCall(inner!);
        expect(decoded).not.toBeNull();
        expect(decoded!.callName).toBe('addStake');
        expect(decoded!.amountRao).toBe(1_000_000_000n);
        expect(decoded!.netuid).toBe(1);
    });

    it('returns null for non-Utility pallet', () => {
        expect(tryUnwrapBatchCall('0x0702' + 'aa'.repeat(42))).toBeNull();
    });

    it('returns null for unknown Utility call index', () => {
        expect(tryUnwrapBatchCall('0x0b05' + '04' + 'aa'.repeat(42))).toBeNull();
    });

    it('returns null for empty vec', () => {
        expect(tryUnwrapBatchCall('0x0b0200')).toBeNull();
    });

    it('returns null for too-short data', () => {
        expect(tryUnwrapBatchCall('0x0b')).toBeNull();
    });
});

describe('isBatchCall', () => {
    it('returns true for Utility.batch (0x0b00)', () => {
        expect(isBatchCall('0x0b00' + '04' + 'aa'.repeat(20))).toBe(true);
    });

    it('returns true for Utility.batchAll (0x0b02)', () => {
        expect(isBatchCall('0x0b02' + '04' + 'aa'.repeat(20))).toBe(true);
    });

    it('returns true for Utility.forceBatch (0x0b04)', () => {
        expect(isBatchCall('0x0b04' + '04' + 'aa'.repeat(20))).toBe(true);
    });

    it('returns false for non-Utility pallet', () => {
        expect(isBatchCall('0x0702' + 'aa'.repeat(42))).toBe(false);
    });

    it('returns false for unknown Utility call index', () => {
        expect(isBatchCall('0x0b05' + 'aa'.repeat(20))).toBe(false);
    });

    it('returns false for too-short data', () => {
        expect(isBatchCall('0x0b')).toBe(false);
    });

    it('returns false for empty string', () => {
        expect(isBatchCall('')).toBe(false);
    });
});

describe('isMevShieldCall', () => {
    it('detects MevShield.submit_encrypted (0x1e01)', () => {
        expect(isMevShieldCall('0x1e01' + 'ab'.repeat(32) + '1405060708')).toBe(true);
    });

    it('returns false for non-MevShield pallet', () => {
        expect(isMevShieldCall('0x0702' + 'aa'.repeat(42))).toBe(false);
    });

    it('returns false for MevShield but wrong call (0x1e00)', () => {
        expect(isMevShieldCall('0x1e00' + 'ab'.repeat(32))).toBe(false);
    });

    it('returns false for empty string', () => {
        expect(isMevShieldCall('')).toBe(false);
    });
});

describe('enrichChainError', () => {
    it('appends guidance when message contains ConsumerRemaining', () => {
        const raw = 'system.ConsumerRemaining: Cannot kill the account.';
        const result = enrichChainError(raw);
        expect(result).toContain(raw);
        expect(result).toContain('active references preventing deletion');
    });

    it('returns message unchanged when no known error pattern', () => {
        const raw = 'balances.InsufficientBalance: Balance too low.';
        expect(enrichChainError(raw)).toBe(raw);
    });
});
