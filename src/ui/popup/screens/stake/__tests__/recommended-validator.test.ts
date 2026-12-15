// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../../shared/constants';
import {
    destinationValidatorQueriesEqual,
    requireRecommendedValidatorSelection,
    resolveRecommendedValidator,
    shouldLoadDestinationValidators,
    type DestinationValidatorQuery,
    type DestinationValidatorResource,
} from '../recommendedValidator';

const FIRST = '5FirstValidatorAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const SECOND = '5SecondValidatorAAAAAAAAAAAAAAAAAAAAAAAAAA';
const QUERY: DestinationValidatorQuery = {
    netuid: 7,
    networkGenesisHash: '0xnetwork-a',
    rpcEndpoint: 'wss://network-a',
};

function resolve(
    resource: DestinationValidatorResource,
    overrides: Partial<Parameters<typeof resolveRecommendedValidator>[0]> = {},
) {
    return resolveRecommendedValidator({
        enabled: true,
        isFinney: false,
        operation: 'stake',
        sourceNetuid: null,
        destinationNetuid: QUERY.netuid,
        sourceHotkey: '',
        query: QUERY,
        resource,
        validatorNames: { [FIRST]: 'First' },
        ...overrides,
    });
}

describe('resolveRecommendedValidator', () => {
    it('resolves Kusanagi on Finney without waiting for the validator request', () => {
        expect(
            resolve({ status: 'loading', query: QUERY }, { isFinney: true, query: null, destinationNetuid: 12 }),
        ).toEqual({
            status: 'resolved',
            hotkey: RECOMMENDED_VALIDATOR,
            label: RECOMMENDED_VALIDATOR_LABEL,
        });
    });

    it('does not require a recommendation when the user disabled Recommended', () => {
        expect(resolve({ status: 'loading', query: QUERY }, { enabled: false })).toEqual({ status: 'not_required' });
    });

    it('keeps the recommendation loading when the resource belongs to another query', () => {
        const staleQuery = { ...QUERY, networkGenesisHash: '0xnetwork-old' };
        expect(resolve({ status: 'ready', query: staleQuery, validators: [FIRST] })).toEqual({ status: 'loading' });
    });

    it('reports a recoverable load failure for the current query', () => {
        expect(resolve({ status: 'error', query: QUERY })).toEqual({
            status: 'unavailable',
            reason: 'load_failed',
        });
    });

    it('reports a recoverable empty result for the current query', () => {
        expect(resolve({ status: 'ready', query: QUERY, validators: [] })).toEqual({
            status: 'unavailable',
            reason: 'no_candidates',
        });
    });

    it('selects the first validator returned by the current chain query outside Finney', () => {
        expect(resolve({ status: 'ready', query: QUERY, validators: [FIRST, SECOND] })).toEqual({
            status: 'resolved',
            hotkey: FIRST,
            label: 'First',
        });
    });

    it('excludes the source validator for a same-subnet swap before selecting the first candidate', () => {
        expect(
            resolve(
                { status: 'ready', query: QUERY, validators: [FIRST, SECOND] },
                {
                    operation: 'swap',
                    sourceNetuid: QUERY.netuid,
                    destinationNetuid: QUERY.netuid,
                    sourceHotkey: FIRST,
                },
            ),
        ).toEqual({ status: 'resolved', hotkey: SECOND, label: '' });
    });

    it('reports no candidates when same-subnet exclusion removes the only validator', () => {
        expect(
            resolve(
                { status: 'ready', query: QUERY, validators: [FIRST] },
                {
                    operation: 'swap',
                    sourceNetuid: QUERY.netuid,
                    destinationNetuid: QUERY.netuid,
                    sourceHotkey: FIRST,
                },
            ),
        ).toEqual({ status: 'unavailable', reason: 'no_candidates' });
    });
});

describe('destinationValidatorQueriesEqual', () => {
    it('compares all resource provenance fields', () => {
        expect(destinationValidatorQueriesEqual(QUERY, { ...QUERY })).toBe(true);
        expect(destinationValidatorQueriesEqual(QUERY, { ...QUERY, netuid: 8 })).toBe(false);
        expect(destinationValidatorQueriesEqual(QUERY, { ...QUERY, networkGenesisHash: '0xnetwork-b' })).toBe(false);
        expect(destinationValidatorQueriesEqual(QUERY, { ...QUERY, rpcEndpoint: 'wss://network-b' })).toBe(false);
    });
});

describe('shouldLoadDestinationValidators', () => {
    it('does not load validators for a Finney recommendation because Kusanagi is resolved locally', () => {
        expect(
            shouldLoadDestinationValidators({
                destinationNetuid: 7,
                isFinney: true,
                useRecommendedValidator: true,
            }),
        ).toBe(false);
    });

    it('loads validators for manual selection on Finney', () => {
        expect(
            shouldLoadDestinationValidators({
                destinationNetuid: 7,
                isFinney: true,
                useRecommendedValidator: false,
            }),
        ).toBe(true);
    });

    it('loads validators for both recommended and manual selection outside Finney', () => {
        expect(
            shouldLoadDestinationValidators({
                destinationNetuid: 7,
                isFinney: false,
                useRecommendedValidator: true,
            }),
        ).toBe(true);
        expect(
            shouldLoadDestinationValidators({
                destinationNetuid: 7,
                isFinney: false,
                useRecommendedValidator: false,
            }),
        ).toBe(true);
    });

    it('does not load validators before a destination subnet is selected', () => {
        expect(
            shouldLoadDestinationValidators({
                destinationNetuid: null,
                isFinney: false,
                useRecommendedValidator: true,
            }),
        ).toBe(false);
    });
});

describe('requireRecommendedValidatorSelection', () => {
    const resolved = { status: 'resolved' as const, hotkey: FIRST, label: 'First' };

    it('keeps Stake blocked until the resolved recommendation is committed to the stake hotkey', () => {
        expect(requireRecommendedValidatorSelection(resolved, 'stake', '', '')).toEqual({ status: 'loading' });
        expect(requireRecommendedValidatorSelection(resolved, 'stake', FIRST, '')).toEqual(resolved);
    });

    it('keeps Swap blocked until the resolved recommendation is committed to the destination hotkey', () => {
        expect(requireRecommendedValidatorSelection(resolved, 'swap', FIRST, '')).toEqual({ status: 'loading' });
        expect(requireRecommendedValidatorSelection(resolved, 'swap', FIRST, FIRST)).toEqual(resolved);
    });

    it('does not add a selection requirement to unresolved or disabled recommendations', () => {
        expect(requireRecommendedValidatorSelection({ status: 'not_required' }, 'unstake', '', '')).toEqual({
            status: 'not_required',
        });
        expect(
            requireRecommendedValidatorSelection({ status: 'unavailable', reason: 'load_failed' }, 'stake', '', ''),
        ).toEqual({
            status: 'unavailable',
            reason: 'load_failed',
        });
    });
});
