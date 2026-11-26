import { createInitialState, type StakeWizardState } from '../stakeReducer';

/** Build test state directly from the current source/destination model. */
export function buildStakeWizardState(overrides: Partial<StakeWizardState> = {}): StakeWizardState {
    const base = createInitialState();
    return {
        ...base,
        ...overrides,
        source: overrides.source ?? base.source,
        dest: overrides.dest ?? base.dest,
    };
}
