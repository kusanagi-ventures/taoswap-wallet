import { describe, expect, it } from 'vitest';
import { ROOT_SUBNET } from '../../../../../shared/constants';
import { buildStakingRouteFromWizard } from '../stakeLimitPrice';
import {
    FREE_TAO_SIDE,
    applyStakeSideSelection,
    defaultSwapDest,
    deriveOperation,
    flipSides,
    getDestNetuid,
    getSelectedNetuid,
    getSourceNetuid,
    isAllPositionsMode,
    largestPositionNetuid,
    netuidSide,
    operationFromSides,
    operationTypeForMultisig,
    reconcileSidesAfterLoad,
    reconcileSidesAfterSenderPositions,
    sidesFromPrefill,
    smartFlipSides,
    taoAppDefaultSides,
    toWizardRouteInput,
} from '../stakeSides';

describe('operationFromSides / isAllPositionsMode', () => {
    it('falls back to entryIntent when sides are under-specified', () => {
        expect(operationFromSides(FREE_TAO_SIDE, FREE_TAO_SIDE, 'unstake')).toBe('unstake');
        expect(operationFromSides(FREE_TAO_SIDE, FREE_TAO_SIDE, null)).toBe('stake');
    });

    it('keeps transfer explicit for netuid sides that otherwise derive as swap', () => {
        expect(operationFromSides(netuidSide(5), netuidSide(5), 'transfer')).toBe('transfer');
        expect(operationFromSides(netuidSide(5), netuidSide(7), 'transfer')).toBe('transfer');
    });

    it('keeps the transfer mount sentinel explicit while waiting for a source position', () => {
        expect(operationFromSides(FREE_TAO_SIDE, netuidSide(ROOT_SUBNET.netuid), 'transfer')).toBe('transfer');
        expect(operationFromSides(FREE_TAO_SIDE, netuidSide(7), 'transfer')).toBe('transfer');
        expect(getSelectedNetuid(FREE_TAO_SIDE, netuidSide(7), 'transfer')).toBeNull();
    });

    it('applies all-positions preference only on sell/swap', () => {
        expect(isAllPositionsMode('stake', true, 2)).toBe(false);
        expect(isAllPositionsMode('unstake', true, 2)).toBe(true);
        expect(isAllPositionsMode('swap', true, 2)).toBe(true);
        expect(isAllPositionsMode('unstake', false, 2)).toBe(false);
        expect(isAllPositionsMode('unstake', true, 1)).toBe(false);
        expect(isAllPositionsMode('swap', true, 1)).toBe(false);
    });
});

describe('deriveOperation', () => {
    it('maps freeTao → netuid to stake', () => {
        expect(deriveOperation(FREE_TAO_SIDE, netuidSide(12))).toBe('stake');
        expect(deriveOperation(FREE_TAO_SIDE, netuidSide(ROOT_SUBNET.netuid))).toBe('stake');
    });

    it('maps netuid → freeTao to unstake', () => {
        expect(deriveOperation(netuidSide(12), FREE_TAO_SIDE)).toBe('unstake');
        expect(deriveOperation(netuidSide(ROOT_SUBNET.netuid), FREE_TAO_SIDE)).toBe('unstake');
    });

    it('maps netuid → netuid to swap (including same netuid moveStake)', () => {
        expect(deriveOperation(netuidSide(12), netuidSide(13))).toBe('swap');
        expect(deriveOperation(netuidSide(ROOT_SUBNET.netuid), netuidSide(12))).toBe('swap');
        expect(deriveOperation(netuidSide(5), netuidSide(5))).toBe('swap');
    });

    it('returns null for freeTao → freeTao', () => {
        expect(deriveOperation(FREE_TAO_SIDE, FREE_TAO_SIDE)).toBeNull();
    });
});

describe('netuid accessors', () => {
    it('reads source/dest netuids only from netuid sides', () => {
        expect(getSourceNetuid(FREE_TAO_SIDE)).toBeNull();
        expect(getSourceNetuid(netuidSide(7))).toBe(7);
        expect(getDestNetuid(FREE_TAO_SIDE)).toBeNull();
        expect(getDestNetuid(netuidSide(0))).toBe(0);
    });

    it('selectedNetuid is dest for stake and source for unstake/swap', () => {
        expect(getSelectedNetuid(FREE_TAO_SIDE, netuidSide(5))).toBe(5);
        expect(getSelectedNetuid(netuidSide(9), FREE_TAO_SIDE)).toBe(9);
        expect(getSelectedNetuid(netuidSide(1), netuidSide(2))).toBe(1);
    });
});

describe('taoAppDefaultSides', () => {
    it('is Available TAO → Root stake (netuid 0)', () => {
        const { source, dest } = taoAppDefaultSides();
        expect(source).toEqual(FREE_TAO_SIDE);
        expect(dest).toEqual(netuidSide(ROOT_SUBNET.netuid));
        expect(deriveOperation(source, dest)).toBe('stake');
    });
});

describe('defaultSwapDest', () => {
    it('always returns Root (concrete; Root→Root allowed)', () => {
        expect(defaultSwapDest()).toEqual(netuidSide(ROOT_SUBNET.netuid));
    });
});

describe('sidesFromPrefill', () => {
    it('Buy without netuid → Available TAO → Root (never empty To)', () => {
        expect(sidesFromPrefill('stake', null)).toEqual({
            source: FREE_TAO_SIDE,
            dest: netuidSide(ROOT_SUBNET.netuid),
        });
    });

    it('Buy with netuid → Available TAO → N', () => {
        expect(sidesFromPrefill('stake', 19)).toEqual({
            source: FREE_TAO_SIDE,
            dest: netuidSide(19),
        });
    });

    it('Sell with netuid → N → Available TAO', () => {
        expect(sidesFromPrefill('unstake', 3)).toEqual({
            source: netuidSide(3),
            dest: FREE_TAO_SIDE,
        });
    });

    it('Sell without netuid → Available TAO → Root (upgrade later after load)', () => {
        expect(sidesFromPrefill('unstake', null)).toEqual(taoAppDefaultSides());
    });

    it('Swap with netuid → N → Root', () => {
        expect(sidesFromPrefill('swap', 11)).toEqual({
            source: netuidSide(11),
            dest: netuidSide(ROOT_SUBNET.netuid),
        });
    });

    it('Swap without netuid → Available TAO → Root', () => {
        expect(sidesFromPrefill('swap', null)).toEqual(taoAppDefaultSides());
    });

    it('Transfer with netuid retains the subnet on both sides', () => {
        expect(sidesFromPrefill('transfer', 11)).toEqual({
            source: netuidSide(11),
            dest: netuidSide(11),
        });
    });

    it('Transfer without netuid mounts temporarily on concrete default sides', () => {
        expect(sidesFromPrefill('transfer', null)).toEqual(taoAppDefaultSides());
    });
});

describe('applyStakeSideSelection', () => {
    it('updates dest without touching source when tokens differ', () => {
        const base = { source: FREE_TAO_SIDE, dest: netuidSide(1) };
        expect(applyStakeSideSelection(base, 'dest', netuidSide(2))).toEqual({
            source: FREE_TAO_SIDE,
            dest: netuidSide(2),
        });
    });

    it('no-ops when selecting the token already on that side', () => {
        const base = { source: FREE_TAO_SIDE, dest: netuidSide(1) };
        expect(applyStakeSideSelection(base, 'source', FREE_TAO_SIDE)).toBe(base);
        expect(applyStakeSideSelection(base, 'dest', netuidSide(1))).toBe(base);
    });

    it('displaces freeTao collision: To=TAO while From=TAO → Root→TAO', () => {
        const before = { source: FREE_TAO_SIDE, dest: netuidSide(ROOT_SUBNET.netuid) };
        expect(applyStakeSideSelection(before, 'dest', FREE_TAO_SIDE)).toEqual({
            source: netuidSide(ROOT_SUBNET.netuid),
            dest: FREE_TAO_SIDE,
        });
    });

    it('displaces freeTao collision: From=TAO while To=TAO → TAO→SN5', () => {
        const before = { source: netuidSide(5), dest: FREE_TAO_SIDE };
        expect(applyStakeSideSelection(before, 'source', FREE_TAO_SIDE)).toEqual({
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
        });
    });

    it('allows same netuid both sides (moveStake) without displace', () => {
        const before = { source: netuidSide(5), dest: netuidSide(7) };
        expect(applyStakeSideSelection(before, 'dest', netuidSide(5))).toEqual({
            source: netuidSide(5),
            dest: netuidSide(5),
        });
    });

    it('allows Root→Root when selecting Root as From while To is Root', () => {
        const before = { source: FREE_TAO_SIDE, dest: netuidSide(ROOT_SUBNET.netuid) };
        expect(applyStakeSideSelection(before, 'source', netuidSide(ROOT_SUBNET.netuid))).toEqual({
            source: netuidSide(ROOT_SUBNET.netuid),
            dest: netuidSide(ROOT_SUBNET.netuid),
        });
    });
});

describe('largestPositionNetuid', () => {
    it('returns null for empty positions', () => {
        expect(largestPositionNetuid([])).toBeNull();
    });

    it('picks netuid with largest aggregated alpha', () => {
        expect(
            largestPositionNetuid([
                { netuid: 1, alphaAmount: 10 },
                { netuid: 2, alphaAmount: 50 },
                { netuid: 1, alphaAmount: 5 },
            ]),
        ).toBe(2);
    });
});

describe('reconcileSidesAfterLoad', () => {
    const defaults = taoAppDefaultSides();

    it('no-ops when sidesTouched', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'unstake',
                ...defaults,
                sidesTouched: true,
                positions: [{ netuid: 5, alphaAmount: 1 }],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toBeNull();
    });

    it('no-ops for stake / null entryIntent', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'stake',
                ...defaults,
                sidesTouched: false,
                positions: [{ netuid: 5, alphaAmount: 1 }],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toBeNull();
    });

    it('no-ops while positions are still loading (prefill race)', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'unstake',
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                sidesTouched: false,
                positions: [],
                positionsLoaded: false,
                hadPrefillNetuid: true,
            }),
        ).toBeNull();
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'swap',
                source: netuidSide(5),
                dest: netuidSide(ROOT_SUBNET.netuid),
                sidesTouched: false,
                positions: [],
                positionsLoaded: false,
                hadPrefillNetuid: true,
            }),
        ).toBeNull();
    });

    it('upgrades Sell mount default to largest → Available TAO', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'unstake',
                ...defaults,
                sidesTouched: false,
                positions: [
                    { netuid: 3, alphaAmount: 1 },
                    { netuid: 9, alphaAmount: 99 },
                ],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toEqual({ source: netuidSide(9), dest: FREE_TAO_SIDE });
    });

    it('upgrades Swap mount default to largest → Root', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'swap',
                ...defaults,
                sidesTouched: false,
                positions: [{ netuid: 4, alphaAmount: 2 }],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toEqual({ source: netuidSide(4), dest: netuidSide(ROOT_SUBNET.netuid) });
    });

    it('upgrades Transfer mount default to the largest position on the same subnet', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'transfer',
                ...defaults,
                sidesTouched: false,
                positions: [
                    { netuid: 4, alphaAmount: 2 },
                    { netuid: 7, alphaAmount: 3 },
                ],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toEqual({ source: netuidSide(7), dest: netuidSide(7) });
    });

    it('keeps prefilled netuid Sell/Swap', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'unstake',
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                sidesTouched: false,
                positions: [{ netuid: 9, alphaAmount: 99 }],
                positionsLoaded: true,
                hadPrefillNetuid: true,
            }),
        ).toBeNull();
    });

    it('keeps prefilled From when positions loaded empty', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'unstake',
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                sidesTouched: false,
                positions: [],
                positionsLoaded: true,
                hadPrefillNetuid: true,
            }),
        ).toBeNull();
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'swap',
                source: netuidSide(5),
                dest: netuidSide(ROOT_SUBNET.netuid),
                sidesTouched: false,
                positions: [],
                positionsLoaded: true,
                hadPrefillNetuid: true,
            }),
        ).toBeNull();
    });

    it('falls back to default when From netuid has zero positions and no prefill', () => {
        expect(
            reconcileSidesAfterLoad({
                entryIntent: 'unstake',
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                sidesTouched: false,
                positions: [],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toEqual(taoAppDefaultSides());
    });
});

describe('reconcileSidesAfterSenderPositions', () => {
    it('resets when From netuid missing from new account positions', () => {
        expect(
            reconcileSidesAfterSenderPositions({
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                positions: [{ netuid: 1, alphaAmount: 1 }],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toEqual(taoAppDefaultSides());
    });

    it('keeps prefilled From when netuid missing from positions', () => {
        expect(
            reconcileSidesAfterSenderPositions({
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                positions: [{ netuid: 1, alphaAmount: 1 }],
                positionsLoaded: true,
                hadPrefillNetuid: true,
            }),
        ).toBeNull();
    });

    it('keeps sides when From netuid still present', () => {
        expect(
            reconcileSidesAfterSenderPositions({
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                positions: [{ netuid: 5, alphaAmount: 1 }],
                positionsLoaded: true,
                hadPrefillNetuid: false,
            }),
        ).toBeNull();
    });
});

describe('flipSides', () => {
    it('swaps source and dest without mutating inputs', () => {
        const source = netuidSide(1);
        const dest = netuidSide(2);
        expect(flipSides(source, dest)).toEqual({ source: dest, dest: source });
        expect(source).toEqual(netuidSide(1));
    });
});

describe('smartFlipSides', () => {
    it('uses naive reverse when dest netuid has a position', () => {
        expect(
            smartFlipSides({
                source: FREE_TAO_SIDE,
                dest: netuidSide(0),
                positions: [{ netuid: 0, alphaAmount: 2 }],
                hasFreeTao: true,
            }),
        ).toEqual({ source: netuidSide(0), dest: FREE_TAO_SIDE });
    });

    it('Buy Root with 0 Root stake picks largest position → Available TAO', () => {
        expect(
            smartFlipSides({
                source: FREE_TAO_SIDE,
                dest: netuidSide(ROOT_SUBNET.netuid),
                positions: [
                    { netuid: 3, alphaAmount: 1 },
                    { netuid: 5, alphaAmount: 99 },
                ],
                hasFreeTao: true,
            }),
        ).toEqual({ source: netuidSide(5), dest: FREE_TAO_SIDE });
    });

    it('swap A→B with no B stake and only A falls back to A→A moveStake', () => {
        expect(
            smartFlipSides({
                source: netuidSide(5),
                dest: netuidSide(7),
                positions: [{ netuid: 5, alphaAmount: 10 }],
                hasFreeTao: false,
            }),
        ).toEqual({ source: netuidSide(5), dest: netuidSide(5) });
    });

    it('swap A→B with no B stake prefers larger other position → A', () => {
        expect(
            smartFlipSides({
                source: netuidSide(5),
                dest: netuidSide(7),
                positions: [
                    { netuid: 5, alphaAmount: 1 },
                    { netuid: 9, alphaAmount: 50 },
                ],
                hasFreeTao: false,
            }),
        ).toEqual({ source: netuidSide(9), dest: netuidSide(5) });
    });

    it('returns current sides when no positions and no free TAO (no-op)', () => {
        const source = FREE_TAO_SIDE;
        const dest = netuidSide(0);
        expect(
            smartFlipSides({
                source,
                dest,
                positions: [],
                hasFreeTao: false,
            }),
        ).toEqual({ source, dest });
    });
});

describe('toWizardRouteInput ↔ buildStakingRouteFromWizard', () => {
    it('maps stake into root (freeTao → netuid 0)', () => {
        const input = toWizardRouteInput({
            source: FREE_TAO_SIDE,
            dest: netuidSide(ROOT_SUBNET.netuid),
            hotkey: '5Hk',
            destHotkey: '',
            unstakeAll: false,
            allPositions: false,
        });
        expect(input).toEqual({
            operation: 'stake',
            selectedNetuid: ROOT_SUBNET.netuid,
            destNetuid: null,
            hotkey: '5Hk',
            destHotkey: '',
            unstakeAll: false,
            allPositions: false,
        });
        expect(buildStakingRouteFromWizard(input)).toEqual({
            operation: 'stake',
            selectedNetuid: ROOT_SUBNET.netuid,
        });
    });

    it('maps unstake with flags', () => {
        const input = toWizardRouteInput({
            source: netuidSide(8),
            dest: FREE_TAO_SIDE,
            hotkey: '5Src',
            destHotkey: 'ignored',
            unstakeAll: true,
            allPositions: true,
        });
        expect(input.operation).toBe('unstake');
        expect(input.selectedNetuid).toBe(8);
        expect(input.unstakeAll).toBe(true);
        expect(input.allPositions).toBe(true);
        expect(buildStakingRouteFromWizard(input)).toMatchObject({
            operation: 'unstake',
            selectedNetuid: 8,
            unstakeAll: true,
            allPositions: true,
        });
    });

    it('maps swap and preserves moveStake via hotkeys', () => {
        const input = toWizardRouteInput({
            source: netuidSide(5),
            dest: netuidSide(5),
            hotkey: '5A',
            destHotkey: '5B',
            unstakeAll: false,
            allPositions: false,
        });
        expect(buildStakingRouteFromWizard(input).usesMoveStake).toBe(true);
    });

    it('maps same-hotkey swap without moveStake', () => {
        const input = toWizardRouteInput({
            source: netuidSide(5),
            dest: netuidSide(7),
            hotkey: '5Same',
            destHotkey: '5Same',
            unstakeAll: false,
            allPositions: false,
        });
        expect(buildStakingRouteFromWizard(input).usesMoveStake).toBe(false);
    });

    it('maps explicit transfer without inventing a destination hotkey', () => {
        const input = toWizardRouteInput({
            source: netuidSide(5),
            dest: netuidSide(7),
            entryIntent: 'transfer',
            hotkey: '5Retained',
            destHotkey: '5Ignored',
            unstakeAll: false,
            allPositions: true,
        });

        expect(input).toMatchObject({
            operation: 'transfer',
            selectedNetuid: 5,
            destNetuid: 7,
            hotkey: '5Retained',
            destHotkey: '',
            allPositions: false,
        });
        expect(buildStakingRouteFromWizard(input)).toEqual({
            operation: 'transfer',
            selectedNetuid: 5,
            destinationNetuid: 7,
        });
    });

    it('keeps the transfer mount sentinel incomplete in route payloads', () => {
        expect(
            toWizardRouteInput({
                source: FREE_TAO_SIDE,
                dest: netuidSide(ROOT_SUBNET.netuid),
                entryIntent: 'transfer',
                hotkey: '5IgnoredUntilSourceSelection',
                destHotkey: '5Ignored',
                unstakeAll: false,
                allPositions: true,
            }),
        ).toMatchObject({
            operation: 'transfer',
            selectedNetuid: null,
            destNetuid: null,
            destHotkey: '',
            allPositions: false,
        });
    });
});

describe('operationTypeForMultisig', () => {
    it('maps swap to swapStake', () => {
        expect(operationTypeForMultisig('swap')).toBe('swapStake');
        expect(operationTypeForMultisig('stake')).toBe('stake');
        expect(operationTypeForMultisig('unstake')).toBe('unstake');
        expect(operationTypeForMultisig('transfer')).toBe('transferStake');
    });
});
