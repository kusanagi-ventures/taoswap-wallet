/**
 * Smoke tests for OperationResultScreen rendering and actions.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { OperationResultScreen } from '../OperationResultScreen';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { buildSingleResult, buildStakeResultProps } from '../../lib/result-builders';
import { screenStack } from '../../lib/navigate';
import type { TxOperationStatus } from '../../../shared/types';

const { openOperationDetailsTab, sendMessage } = vi.hoisted(() => ({
    openOperationDetailsTab: vi.fn(),
    sendMessage: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ sendMessage }));
vi.mock('../../lib/operation-details-tab', () => ({ openOperationDetailsTab }));

vi.mock('../Header', () => ({
    Header: ({ title, showBack }: { title: string; showBack?: boolean }) => (
        <header data-testid="header" data-show-back={String(showBack ?? false)}>
            {title}
        </header>
    ),
}));

afterEach(cleanup);

beforeEach(() => {
    screenStack.value = ['welcome'];
});

const NETWORK = {
    genesisHash: FINNEY_GENESIS_HASH,
    rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443',
};

const TX_HASH = '0xabc123def4567890123456789012345678901234567890123456789012345678';

describe('OperationResultScreen', () => {
    it('renders Finney tx as explorer link with copy control', () => {
        const { container } = render(
            <OperationResultScreen
                {...buildSingleResult({
                    headerTitle: 'Send',
                    tone: 'success',
                    title: 'Complete',
                    txHash: TX_HASH,
                    network: NETWORK,
                })}
            />,
        );
        expect(container.querySelector('a.op-result-tx-link')).not.toBeNull();
        expect(container.querySelector('button[aria-label="Copy transaction hash"]')).not.toBeNull();
    });

    it.each([
        ['unknown', true],
        ['failure', undefined],
    ] as const)('hands an outcome read as %s to the details page', async (dispatchOutcome, innerUnknown) => {
        openOperationDetailsTab.mockClear();
        render(
            <OperationResultScreen
                txOperation={{ dispatchOutcome } as TxOperationStatus}
                {...buildSingleResult({
                    headerTitle: 'Send',
                    tone: 'error',
                    title: 'Failed',
                    txHash: TX_HASH,
                    blockHash: TX_HASH,
                    innerTxHash: TX_HASH,
                    error: 'Not found.',
                    network: NETWORK,
                })}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'View block details' }));
        await vi.waitFor(() => expect(openOperationDetailsTab).toHaveBeenCalled());
        expect(openOperationDetailsTab.mock.calls[0][0].innerUnknown).toBe(innerUnknown);
    });

    it.each([
        ['success', undefined, ''],
        ['failure', 'NotEnoughStake', 'NotEnoughStake'],
        ['unknown', 'accounts:messageAuthority.verificationUnknown', 'The transaction outcome is unknown.'],
    ] as const)('hands over the outcome it has just read again: %s', async (dispatchOutcome, error, told) => {
        openOperationDetailsTab.mockClear();
        const operation = {
            operationId: 'op',
            dispatchOutcome: 'unknown',
            txHash: TX_HASH,
            verificationContext: NETWORK,
        } as TxOperationStatus;
        sendMessage.mockResolvedValue({ ...operation, dispatchOutcome, error });
        render(
            <OperationResultScreen
                txOperation={operation}
                {...buildSingleResult({
                    headerTitle: 'Send',
                    tone: 'error',
                    title: 'Failed',
                    txHash: TX_HASH,
                    blockHash: TX_HASH,
                    innerTxHash: TX_HASH,
                    error: 'Not found.',
                    network: NETWORK,
                })}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Verify transaction again' }));
        await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
        await vi.waitFor(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'View block details' }));
            await vi.waitFor(() => expect(openOperationDetailsTab).toHaveBeenCalled());
            const params = openOperationDetailsTab.mock.lastCall![0];
            expect(params.innerUnknown).toBe(dispatchOutcome === 'unknown' || undefined);
            expect(params.innerError).toContain(told);
            expect(params.innerError).not.toBe('Not found.');
        });
    });

    it('fires primary action onClick', () => {
        const onDone = vi.fn();
        render(
            <OperationResultScreen
                {...buildSingleResult({
                    headerTitle: 'Send',
                    tone: 'success',
                    title: 'Complete',
                    network: NETWORK,
                    primaryAction: { label: 'Done', onClick: onDone },
                })}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(onDone).toHaveBeenCalledOnce();
    });

    it('renders a deterministic cancellation translation key as localized tx result copy', () => {
        render(
            <OperationResultScreen
                {...buildSingleResult({
                    headerTitle: 'Cancel announcement',
                    tone: 'error',
                    title: 'Cancellation failed',
                    txHash: TX_HASH,
                    network: NETWORK,
                    error: 'common:announcement.cancellationStateMismatch',
                })}
            />,
        );
        expect(screen.getByText('The announcement is still present on chain.')).toBeDefined();
        expect(screen.queryByText('common:announcement.cancellationStateMismatch')).toBeNull();
    });

    it('defaults Header showBack to false for terminal results', () => {
        render(
            <OperationResultScreen
                {...buildSingleResult({
                    headerTitle: 'Send',
                    tone: 'success',
                    title: 'Complete',
                    network: NETWORK,
                })}
            />,
        );
        expect(screen.getByTestId('header').getAttribute('data-show-back')).toBe('false');
    });

    it('uses canGoBack when useNavStackBack is set (stake wizard)', () => {
        screenStack.value = ['home', 'swap'];
        render(
            <OperationResultScreen
                {...buildStakeResultProps({
                    headerTitle: 'Stake',
                    viaMevShield: false,
                    viaProxy: false,
                    proxyDelay: 0,
                    blockTimeSeconds: 12,
                    network: NETWORK,
                    announceTitle: 'Announced',
                    successTitle: 'Done',
                    doneLabel: 'Done',
                    onBack: () => {},
                    onDone: () => {},
                })}
            />,
        );
        expect(screen.getByTestId('header').getAttribute('data-show-back')).toBe('true');
    });

    it('hides Header back for stake wizard when nav stack is empty', () => {
        screenStack.value = ['home'];
        render(
            <OperationResultScreen
                {...buildStakeResultProps({
                    headerTitle: 'Stake',
                    viaMevShield: false,
                    viaProxy: false,
                    proxyDelay: 0,
                    blockTimeSeconds: 12,
                    network: NETWORK,
                    announceTitle: 'Announced',
                    successTitle: 'Done',
                    doneLabel: 'Done',
                    onBack: () => {},
                    onDone: () => {},
                })}
            />,
        );
        expect(screen.getByTestId('header').getAttribute('data-show-back')).toBe('false');
    });
});
