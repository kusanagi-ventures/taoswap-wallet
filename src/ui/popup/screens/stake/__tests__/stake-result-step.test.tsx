// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { StakeResultStep } from '../StakeResultStep';
import { createInitialState } from '../stakeReducer';
import { DEFAULT_NETWORK, REVIEW_PROMPT_STORAGE_KEY } from '../../../../../shared/constants';
import { reviewPromptVisible } from '../../../../lib/review-prompt';
import { screenStack } from '../../../../lib/navigate';
import type { StakingOperation } from '../stakeSides';
import type { TxOperationStatus } from '../../../../../shared/types';

let context: ReturnType<typeof makeContext>;
vi.mock('../StakeWizardContext', () => ({ useStakeWizard: () => context }));

function makeContext(operation: StakingOperation = 'swap', proxyDelay = 0) {
    return {
        state: {
            ...createInitialState(),
            stage: 'result',
            activeOperationId: 'swap-op',
            txHash: '0xtx',
            blockHash: '0xblock',
        },
        derived: { operation, viaProxy: proxyDelay > 0, proxyDelay },
        walletState: { network: DEFAULT_NETWORK, blockTimeSeconds: 12 },
        txOperation: {
            operationId: 'swap-op',
            kind: 'stake',
            signerKind: 'software',
            phase: 'done',
            txHash: '0xtx',
            blockHash: '0xblock',
            createdAt: 0,
            updatedAt: 0,
        } as TxOperationStatus,
    };
}

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify({ successes: 2, disabled: false }));
    reviewPromptVisible.value = false;
    screenStack.value = ['stakes', 'swap'];
    context = makeContext();
});
afterEach(cleanup);

describe('swap review invitation trigger', () => {
    it('waits for Done; opening the explorer does not count a success', () => {
        render(<StakeResultStep />);
        expect(reviewPromptVisible.value).toBe(false);
        fireEvent.click(screen.getByRole('link'));
        expect(reviewPromptVisible.value).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(screenStack.value).toEqual(['stakes']);
        expect(reviewPromptVisible.value).toBe(true);
    });

    it('also counts closing the successful result with Back, only once', () => {
        render(<StakeResultStep />);
        fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(screenStack.value).toEqual(['stakes']);
        expect(JSON.parse(localStorage.getItem(REVIEW_PROMPT_STORAGE_KEY)!)).toMatchObject({ successes: 0 });
    });

    it.each<StakingOperation>(['stake', 'unstake', 'transfer'])(
        'does not include the unrelated %s result',
        (operation) => {
            context = makeContext(operation);
            render(<StakeResultStep />);
            fireEvent.click(screen.getByRole('button', { name: 'Done' }));
            expect(reviewPromptVisible.value).toBe(false);
        },
    );

    it('excludes a delayed-proxy announcement', () => {
        context = makeContext('swap', 12);
        render(<StakeResultStep />);
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(reviewPromptVisible.value).toBe(false);
    });

    it('excludes failed inner execution and stale operation status', () => {
        context.txOperation.innerError = 'inner failed';
        const view = render(<StakeResultStep />);
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(reviewPromptVisible.value).toBe(false);
        view.unmount();
        context = makeContext();
        context.txOperation.operationId = 'previous-operation';
        render(<StakeResultStep />);
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(reviewPromptVisible.value).toBe(false);
    });
});
