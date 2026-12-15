import { RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../shared/constants';
import type { StakingOperation } from './stakeSides';

export interface DestinationValidatorQuery {
    netuid: number;
    networkGenesisHash: string;
    rpcEndpoint: string;
}

export type DestinationValidatorResource =
    | { status: 'idle' }
    | { status: 'loading'; query: DestinationValidatorQuery }
    | { status: 'ready'; query: DestinationValidatorQuery; validators: readonly string[] }
    | { status: 'error'; query: DestinationValidatorQuery };

export type RecommendedValidatorResolution =
    | { status: 'not_required' }
    | { status: 'loading' }
    | { status: 'unavailable'; reason: 'load_failed' | 'no_candidates' }
    | { status: 'resolved'; hotkey: string; label: string };

export function destinationValidatorQueriesEqual(
    left: DestinationValidatorQuery | null,
    right: DestinationValidatorQuery | null,
): boolean {
    if (left === right) return true;
    if (!left || !right) return false;
    return (
        left.netuid === right.netuid &&
        left.networkGenesisHash === right.networkGenesisHash &&
        left.rpcEndpoint === right.rpcEndpoint
    );
}

export function shouldLoadDestinationValidators(args: {
    destinationNetuid: number | null;
    isFinney: boolean;
    useRecommendedValidator: boolean;
}): boolean {
    if (args.destinationNetuid === null) return false;
    return !args.isFinney || !args.useRecommendedValidator;
}

export function resolveRecommendedValidator(args: {
    enabled: boolean;
    isFinney: boolean;
    operation: StakingOperation;
    sourceNetuid: number | null;
    destinationNetuid: number | null;
    sourceHotkey: string;
    query: DestinationValidatorQuery | null;
    resource: DestinationValidatorResource;
    validatorNames: Readonly<Record<string, string>>;
}): RecommendedValidatorResolution {
    if (!args.enabled || args.operation === 'unstake' || args.destinationNetuid === null) {
        return { status: 'not_required' };
    }

    if (args.isFinney) {
        return {
            status: 'resolved',
            hotkey: RECOMMENDED_VALIDATOR,
            label: RECOMMENDED_VALIDATOR_LABEL,
        };
    }

    if (
        !args.query ||
        args.resource.status === 'idle' ||
        !destinationValidatorQueriesEqual(args.resource.query, args.query)
    ) {
        return { status: 'loading' };
    }
    if (args.resource.status === 'loading') return { status: 'loading' };
    if (args.resource.status === 'error') return { status: 'unavailable', reason: 'load_failed' };

    const sourceHotkey = args.sourceHotkey.trim();
    const excludeSource =
        args.operation === 'swap' &&
        args.sourceNetuid !== null &&
        args.sourceNetuid === args.destinationNetuid &&
        sourceHotkey.length > 0;
    const hotkey = args.resource.validators.find((candidate) => !excludeSource || candidate !== sourceHotkey);
    if (!hotkey) return { status: 'unavailable', reason: 'no_candidates' };

    return {
        status: 'resolved',
        hotkey,
        label: hotkey === RECOMMENDED_VALIDATOR ? RECOMMENDED_VALIDATOR_LABEL : args.validatorNames[hotkey] || '',
    };
}

export function requireRecommendedValidatorSelection(
    resolution: RecommendedValidatorResolution,
    operation: StakingOperation,
    hotkey: string,
    destHotkey: string,
): RecommendedValidatorResolution {
    if (resolution.status !== 'resolved') return resolution;
    const selectedHotkey = operation === 'swap' ? destHotkey.trim() : hotkey.trim();
    return selectedHotkey === resolution.hotkey ? resolution : { status: 'loading' };
}
