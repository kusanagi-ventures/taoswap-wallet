import { signal } from '@preact/signals';
import { REVIEW_PROMPT_STORAGE_KEY, REVIEW_PROMPT_SUCCESS_INTERVAL } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import type { TxOperationStatus } from '../../shared/types';

interface ReviewPromptState {
    successes: number;
    disabled: boolean;
}

export const reviewPromptVisible = signal(false);

function readReviewPromptState(): ReviewPromptState {
    const empty: ReviewPromptState = { successes: 0, disabled: false };
    try {
        const raw = localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY);
        if (!raw) return empty;
        const stored = JSON.parse(raw) as Partial<ReviewPromptState> | null;
        return {
            successes:
                typeof stored?.successes === 'number' &&
                Number.isSafeInteger(stored.successes) &&
                stored.successes >= 0 &&
                stored.successes < REVIEW_PROMPT_SUCCESS_INTERVAL
                    ? stored.successes
                    : 0,
            disabled: stored?.disabled === true,
        };
    } catch (err) {
        debug('[review-prompt]', 'read preference failed', errDetail(err));
        return { ...empty, disabled: true };
    }
}

function writeReviewPromptState(state: ReviewPromptState): boolean {
    try {
        localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify(state));
        return true;
    } catch (err) {
        debug('[review-prompt]', 'save preference failed', errDetail(err));
        return false;
    }
}

export function setReviewPromptDisabled(disabled: boolean): void {
    writeReviewPromptState({ ...readReviewPromptState(), disabled });
}

export function dismissReviewPrompt(): void {
    reviewPromptVisible.value = false;
}

export function syncReviewPromptPreference(): void {
    if (readReviewPromptState().disabled) dismissReviewPrompt();
}

/** Uses the existing operation outcome; announcements are excluded by the calling screens. */
export function isSuccessfulReviewOperation(operation: TxOperationStatus | null): boolean {
    return Boolean(
        operation?.phase === 'done' &&
        operation.txHash &&
        operation.blockHash &&
        !operation.error &&
        !operation.innerError &&
        (!operation.viaMevShield || operation.innerTxHash),
    );
}

/** Called only after leaving a successful Send TAO or swap result. */
export function recordReviewPromptSuccess(): void {
    const state = readReviewPromptState();
    if (state.disabled || reviewPromptVisible.peek()) return;
    const successes = state.successes + 1;
    const show = successes === REVIEW_PROMPT_SUCCESS_INTERVAL;
    if (writeReviewPromptState({ ...state, successes: show ? 0 : successes }) && show) {
        reviewPromptVisible.value = true;
    }
}

/** A failed attempt breaks the run, so its immediate recovery cannot trigger an invitation. */
export function resetReviewPromptProgress(): void {
    const state = readReviewPromptState();
    if (!state.disabled && state.successes > 0) writeReviewPromptState({ ...state, successes: 0 });
}
