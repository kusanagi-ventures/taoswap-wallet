// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REVIEW_PROMPT_STORAGE_KEY } from '../../../shared/constants';
import type { TxOperationStatus } from '../../../shared/types';
import {
    dismissReviewPrompt,
    isSuccessfulReviewOperation,
    recordReviewPromptSuccess,
    resetReviewPromptProgress,
    reviewPromptVisible,
    setReviewPromptDisabled,
} from '../review-prompt';

beforeEach(() => {
    localStorage.clear();
    dismissReviewPrompt();
});
afterEach(() => vi.restoreAllMocks());

describe('review invitation progress', () => {
    it('shows on every third successful result closure and restarts after dismissal', () => {
        for (let batch = 0; batch < 2; batch++) {
            recordReviewPromptSuccess();
            recordReviewPromptSuccess();
            expect(reviewPromptVisible.value).toBe(false);
            recordReviewPromptSuccess();
            expect(reviewPromptVisible.value).toBe(true);
            expect(JSON.parse(localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY)!)).toEqual({
                successes: 0,
                disabled: false,
            });
            dismissReviewPrompt();
        }
    });

    it('resumes persisted progress after a popup closes', () => {
        localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify({ successes: 2, disabled: false }));
        recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(true);
    });

    it('does not prompt on recovery immediately following a failed operation', () => {
        recordReviewPromptSuccess();
        recordReviewPromptSuccess();
        resetReviewPromptProgress();
        recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(false);
        recordReviewPromptSuccess();
        recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(true);
    });

    it('keeps an already visible invitation when a later operation fails', () => {
        recordReviewPromptSuccess();
        recordReviewPromptSuccess();
        recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(true);

        resetReviewPromptProgress();

        expect(reviewPromptVisible.value).toBe(true);
        expect(JSON.parse(localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY)!)).toMatchObject({ successes: 0 });
        dismissReviewPrompt();
        recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(false);
    });

    it('keeps the opt-out under a stable, unversioned key', () => {
        expect(REVIEW_PROMPT_STORAGE_KEY).toBe('tao_wallet_review_prompt');
        setReviewPromptDisabled(true);
        dismissReviewPrompt();
        for (let i = 0; i < 9; i++) recordReviewPromptSuccess();
        resetReviewPromptProgress();
        expect(reviewPromptVisible.value).toBe(false);
        expect(JSON.parse(localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY)!)).toMatchObject({ disabled: true });
    });

    it('does not collect more progress while an invitation is already visible', () => {
        for (let i = 0; i < 5; i++) recordReviewPromptSuccess();
        dismissReviewPrompt();
        recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(false);
    });

    it('stays quiet when storage is corrupt or unavailable', () => {
        localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, '{');
        for (let i = 0; i < 3; i++) recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(false);
        localStorage.clear();
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('unavailable');
        });
        for (let i = 0; i < 3; i++) recordReviewPromptSuccess();
        expect(reviewPromptVisible.value).toBe(false);
    });
});

describe('existing operation outcome eligibility', () => {
    const done: TxOperationStatus = {
        operationId: 'operation',
        kind: 'transfer',
        signerKind: 'software',
        phase: 'done',
        createdAt: 0,
        updatedAt: 0,
        txHash: '0xtx',
        blockHash: '0xblock',
    };

    it('accepts a completed operation with transaction and block hashes', () => {
        expect(isSuccessfulReviewOperation(done)).toBe(true);
    });

    it.each<Partial<TxOperationStatus>>([
        { phase: 'in_block' },
        { phase: 'error' },
        { txHash: undefined },
        { blockHash: undefined },
        { error: 'failed' },
        { innerError: 'failed' },
        { viaMevShield: true },
    ])('rejects incomplete or failed outcomes: %j', (patch) => {
        expect(isSuccessfulReviewOperation({ ...done, ...patch })).toBe(false);
    });

    it('requires the inner result for MEV operations', () => {
        expect(isSuccessfulReviewOperation({ ...done, viaMevShield: true, innerTxHash: '0xinner' })).toBe(true);
        expect(isSuccessfulReviewOperation(null)).toBe(false);
    });
});
