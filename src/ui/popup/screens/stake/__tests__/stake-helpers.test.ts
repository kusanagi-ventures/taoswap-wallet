// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
    operationRefusesDustPosition,
    findFallbackSoftwareStakingCandidate,
    leastOrderRao,
    getStakeForNetuid,
    getStakeForHotkey,
    isDustPosition,
    getEligibleStakePositionsForNetuid,
    getEligiblePositionCountForNetuid,
    getEligibleStakeForNetuid,
    buildBatchEntries,
} from '../stakeHelpers';
import { KIND, type StakePositionEntry, type VaultAccountPublicInfo } from '../../../../../shared/types';
import type { StakingAccountCandidate } from '../../../../../domain/staking-proxy-routes';

const MIN_STAKE_RAO = '2000000';

const SOFTWARE_ACCOUNT: VaultAccountPublicInfo = {
    id: 'software',
    label: 'Software',
    address: '5Software',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const LEDGER_ACCOUNT: VaultAccountPublicInfo = {
    id: 'ledger',
    label: 'Ledger',
    address: '5Ledger',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: {
        kind: KIND.ledger,
        publicKeyHex: '0x00',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
    },
};

const UNAVAILABLE_ACCOUNT: VaultAccountPublicInfo = {
    id: 'unavailable',
    label: 'Unavailable',
    address: '5Unavailable',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.pure_proxy },
};

const selectableSoftwareCandidate: StakingAccountCandidate = { account: SOFTWARE_ACCOUNT, status: 'selectable' };
const selectableLedgerCandidate: StakingAccountCandidate = { account: LEDGER_ACCOUNT, status: 'selectable' };
const disabledCandidate: StakingAccountCandidate = {
    account: UNAVAILABLE_ACCOUNT,
    status: 'disabled',
    disabledReason: 'Unavailable',
    badgeVariant: 'warning',
    badgeText: 'Unavailable',
};

const POSITIONS: StakePositionEntry[] = [
    { netuid: 1, hotkey: '5Hk1', alphaAmount: 100, taoValue: 50, alphaAmountRao: '100000000000' },
    { netuid: 1, hotkey: '5Hk2', alphaAmount: 200, taoValue: 100, alphaAmountRao: '200000000000' },
    { netuid: 2, hotkey: '5Hk1', alphaAmount: 50, taoValue: 25, alphaAmountRao: '50000000000' },
    { netuid: 1, hotkey: '5Hk1', alphaAmount: 30, taoValue: 15, alphaAmountRao: '30000000000' },
];

describe('getStakeForNetuid', () => {
    it('sums all positions for a given netuid', () => {
        expect(getStakeForNetuid(1, POSITIONS)).toBe(330); // 100 + 200 + 30
    });

    it('returns 0 for netuid with no positions', () => {
        expect(getStakeForNetuid(99, POSITIONS)).toBe(0);
    });

    it('returns 0 for null netuid', () => {
        expect(getStakeForNetuid(null, POSITIONS)).toBe(0);
    });

    it('returns 0 for empty positions array', () => {
        expect(getStakeForNetuid(1, [])).toBe(0);
    });
});

describe('getStakeForHotkey', () => {
    it('sums positions for a given netuid+hotkey pair', () => {
        expect(getStakeForHotkey(1, '5Hk1', POSITIONS)).toBe(130); // 100 + 30
    });

    it('returns 0 for non-existent hotkey', () => {
        expect(getStakeForHotkey(1, '5Unknown', POSITIONS)).toBe(0);
    });

    it('returns 0 for null netuid', () => {
        expect(getStakeForHotkey(null, '5Hk1', POSITIONS)).toBe(0);
    });

    it('returns 0 for empty hotkey', () => {
        expect(getStakeForHotkey(1, '', POSITIONS)).toBe(0);
    });
});

const DUST_POS: StakePositionEntry = {
    netuid: 1,
    hotkey: '5Dust',
    alphaAmount: 0.00003,
    taoValue: 0.001,
    alphaAmountRao: '30000',
};
const NORMAL_POS: StakePositionEntry = {
    netuid: 1,
    hotkey: '5Hk1',
    alphaAmount: 100,
    taoValue: 50,
    alphaAmountRao: '100000000000',
};
const NULL_PRICE_POS: StakePositionEntry = {
    netuid: 1,
    hotkey: '5Null',
    alphaAmount: 0.00003,
    taoValue: null,
    alphaAmountRao: '30000',
};
const ZERO_TAO_POS: StakePositionEntry = {
    netuid: 1,
    hotkey: '5Zero',
    alphaAmount: 0.00001,
    taoValue: 0,
    alphaAmountRao: '10000',
};
const EXACT_THRESHOLD: StakePositionEntry = {
    netuid: 1,
    hotkey: '5Edge',
    alphaAmount: 0.01,
    taoValue: 0.002,
    alphaAmountRao: '10000000',
};

describe('isDustPosition', () => {
    it('returns true when taoValue is below threshold', () => {
        expect(isDustPosition(DUST_POS, MIN_STAKE_RAO)).toBe(true);
    });

    it('returns false when taoValue is above threshold', () => {
        expect(isDustPosition(NORMAL_POS, MIN_STAKE_RAO)).toBe(false);
    });

    it('returns false when the wallet could not price the position', () => {
        // The minimum is a TAO amount: Subtensor declares it as `TaoBalance` and compares it
        // against TAO wherever it enforces it, never against alpha. Without a price there is
        // nothing to measure, and hiding a holding of unknown worth is the worse mistake.
        expect(isDustPosition(NULL_PRICE_POS, MIN_STAKE_RAO)).toBe(false);
    });

    it('returns true when taoValue is 0', () => {
        expect(isDustPosition(ZERO_TAO_POS, MIN_STAKE_RAO)).toBe(true);
    });

    it('returns false when taoValue equals exact threshold (< not <=)', () => {
        expect(isDustPosition(EXACT_THRESHOLD, MIN_STAKE_RAO)).toBe(false);
    });

    it('returns false when taoValue is null but alphaAmountRao is above threshold', () => {
        const pos: StakePositionEntry = {
            netuid: 1,
            hotkey: '5NullLarge',
            alphaAmount: 10,
            taoValue: null,
            alphaAmountRao: '10000000000',
        };
        expect(isDustPosition(pos, MIN_STAKE_RAO)).toBe(false);
    });

    it('keeps an unpriced holding out of the dust-only reckoning', () => {
        // The swap picker hides a subnet only when everything under it is dust. An unpriced
        // holding must keep its subnet on show, on the picker as on the positions screen.
        expect(getEligibleStakePositionsForNetuid([NULL_PRICE_POS], 1, MIN_STAKE_RAO)).toEqual([NULL_PRICE_POS]);
        expect(getEligiblePositionCountForNetuid([NULL_PRICE_POS, DUST_POS], 1, MIN_STAKE_RAO)).toBe(1);
    });

    it('returns false when minStakeRao is null (pre-sync)', () => {
        expect(isDustPosition(DUST_POS, null)).toBe(false);
    });
});

describe('eligible stake position helpers', () => {
    it('excludes dust positions', () => {
        const mixed = [DUST_POS, NORMAL_POS, ZERO_TAO_POS];
        expect(getEligibleStakePositionsForNetuid(mixed, 1, MIN_STAKE_RAO)).toEqual([NORMAL_POS]);
        expect(getEligiblePositionCountForNetuid(mixed, 1, MIN_STAKE_RAO)).toBe(1);
        expect(getEligibleStakeForNetuid(mixed, 1, MIN_STAKE_RAO)).toBe(100);
    });

    it('excludes the destination hotkey for same-subnet moveStake batches', () => {
        expect(getEligibleStakePositionsForNetuid(POSITIONS, 1, MIN_STAKE_RAO, '5Hk1')).toEqual([POSITIONS[1]]);
        expect(getEligiblePositionCountForNetuid(POSITIONS, 1, MIN_STAKE_RAO, '5Hk1')).toBe(1);
        expect(getEligibleStakeForNetuid(POSITIONS, 1, MIN_STAKE_RAO, '5Hk1')).toBe(200);
    });

    it('matches buildBatchEntries output', () => {
        const eligible = getEligibleStakePositionsForNetuid(POSITIONS, 1, MIN_STAKE_RAO, '5Hk2');
        expect(buildBatchEntries(POSITIONS, 1, MIN_STAKE_RAO, '5Hk2')).toEqual(
            eligible.map((position) => ({
                hotkey: position.hotkey,
                amountRao: position.alphaAmountRao,
            })),
        );
    });

    it('returns empty values when no position is eligible', () => {
        const positions = [DUST_POS, ZERO_TAO_POS];
        expect(getEligibleStakePositionsForNetuid(positions, 1, MIN_STAKE_RAO)).toEqual([]);
        expect(getEligiblePositionCountForNetuid(positions, 1, MIN_STAKE_RAO)).toBe(0);
        expect(getEligibleStakeForNetuid(positions, 1, MIN_STAKE_RAO)).toBe(0);
        expect(buildBatchEntries(positions, 1, MIN_STAKE_RAO)).toEqual([]);
    });

    it('includes all matching positions when minStakeRao is null', () => {
        const mixed = [DUST_POS, NORMAL_POS];
        expect(getEligibleStakePositionsForNetuid(mixed, 1, null)).toEqual(mixed);
        expect(getEligibleStakeForNetuid(mixed, 1, null)).toBe(100.00003);
    });

    it('includes positions with null taoValue when alphaAmountRao is above threshold', () => {
        const pos: StakePositionEntry = {
            netuid: 1,
            hotkey: '5NullLarge',
            alphaAmount: 10,
            taoValue: null,
            alphaAmountRao: '10000000000',
        };
        expect(getEligibleStakePositionsForNetuid([pos], 1, MIN_STAKE_RAO)).toEqual([pos]);
        expect(getEligibleStakeForNetuid([pos], 1, MIN_STAKE_RAO)).toBe(10);
    });
});

describe('leastOrderRao', () => {
    const order = { operation: 'stake' as const, staysOnSubnet: false, sellsWhole: false };
    it.each([
        ['a purchase, its fee on top', order, 33, 2_001_007n],
        ['a stake on root, without a fee', order, 0, 2_000_000n],
        ['a sale', { ...order, operation: 'unstake' as const }, 0, 2_000_000n],
        ['a swap, which must pass it', { ...order, operation: 'swap' as const }, 0, 2_000_001n],
        ['a whole stake on root', { ...order, operation: 'unstake' as const, sellsWhole: true }, 0, null],
        ['a position sold whole', { ...order, operation: 'unstake' as const, sellsWhole: true }, 33, 1_986n],
        ['a move within a subnet', { ...order, operation: 'swap' as const, staysOnSubnet: true }, 0, null],
        ['a transfer', { ...order, operation: 'transfer' as const }, 0, null],
    ])('holds %s to the minimum of the runtime', (_, asked, feeRate, least) => {
        expect(leastOrderRao(asked, '2000000', feeRate)).toBe(least);
        expect(leastOrderRao(asked, null, feeRate)).toBeNull();
    });
});

describe('findFallbackSoftwareStakingCandidate', () => {
    it('selects the first selectable software account when no account is selected', () => {
        expect(
            findFallbackSoftwareStakingCandidate({
                candidates: [selectableLedgerCandidate, selectableSoftwareCandidate],
                selectedAccount: null,
            }),
        ).toBe(SOFTWARE_ACCOUNT);
    });

    it('selects the first selectable software account when selected account is unavailable', () => {
        expect(
            findFallbackSoftwareStakingCandidate({
                candidates: [disabledCandidate, selectableSoftwareCandidate],
                selectedAccount: UNAVAILABLE_ACCOUNT,
            }),
        ).toBe(SOFTWARE_ACCOUNT);
    });

    it('does not replace a valid selected account', () => {
        expect(
            findFallbackSoftwareStakingCandidate({
                candidates: [selectableSoftwareCandidate],
                selectedAccount: SOFTWARE_ACCOUNT,
            }),
        ).toBeNull();
    });

    it('does not fall back to non-software accounts', () => {
        expect(
            findFallbackSoftwareStakingCandidate({
                candidates: [selectableLedgerCandidate],
                selectedAccount: null,
            }),
        ).toBeNull();
    });
});

describe('operationRefusesDustPosition', () => {
    it('refuses a dust position for a swap and nothing else', () => {
        // Subtensor waives its minimum on a sell that empties the position, so the wallet warns
        // there instead of blocking, and a transfer answers to a lower bound of its own. Blocking
        // a sell would take away the one way out of a dust position.
        expect(operationRefusesDustPosition('swap')).toBe(true);
        expect(operationRefusesDustPosition('unstake')).toBe(false);
        expect(operationRefusesDustPosition('transfer')).toBe(false);
        expect(operationRefusesDustPosition('stake')).toBe(false);
    });
});
