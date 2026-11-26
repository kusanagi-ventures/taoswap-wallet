/**
 * Pending screen race regression: when the executed multisig op disappears from
 * the backend snapshot before the tx-op status poll delivers the result, the
 * screen must keep the operation section mounted (no empty state) until the
 * result is delivered, so OperationResultScreen is never skipped.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/preact';
import {
    KIND,
    type PendingAnnouncement,
    type PendingMultisigOp,
    type PopupState,
    type VaultAccountPublicInfo,
} from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { walletState } from '../../../lib/store';
import { initLanguage } from '../../../../i18n';
import { TOUR_TARGETS } from '../../../tour/tourTargets';

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(async (..._args: unknown[]) => null),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    replace: vi.fn(),
}));

vi.mock('../../../lib/account-navigation', () => ({
    navigateToAccount: vi.fn(),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, dataTourId }: { title: string; dataTourId?: string }) => (
        <div data-testid="header" data-tour-id={dataTourId}>
            {title}
        </div>
    ),
}));

interface StubAnnouncementSectionProps {
    accountAddress: string;
    announcementIds?: string[];
    onResult: (result: unknown) => void;
    onCountChange?: (count: number) => void;
    onActionInFlightChange?: (active: boolean) => void;
}

vi.mock('../../../components/AnnouncementSection', () => ({
    AnnouncementSection: (props: StubAnnouncementSectionProps) => (
        <div data-testid={`announcement-section-${props.accountAddress}`} data-ids={props.announcementIds?.join(',')}>
            <button
                type="button"
                data-testid={`announcement-start-${props.accountAddress}`}
                onClick={() => props.onActionInFlightChange?.(true)}
            />
            <button
                type="button"
                data-testid={`announcement-release-${props.accountAddress}`}
                onClick={() => props.onActionInFlightChange?.(false)}
            />
            <button
                type="button"
                data-testid={`announcement-result-${props.accountAddress}`}
                onClick={() =>
                    props.onResult({
                        status: 'success',
                        title: 'Announcement executed',
                        txHash: '0xannouncement',
                        blockHash: '0xblock',
                    })
                }
            />
            <button
                type="button"
                data-testid={`announcement-count-${props.accountAddress}`}
                onClick={() => props.onCountChange?.(props.announcementIds?.length ?? 0)}
            />
        </div>
    ),
}));

vi.mock('../../../components/OperationResultScreen', () => ({
    OperationResultScreen: (props: { primaryAction?: { onClick: () => void } }) => (
        <div data-testid="operation-result-screen">
            <button type="button" data-testid="result-done" onClick={() => props.primaryAction?.onClick()} />
        </div>
    ),
}));

interface StubSectionProps {
    onExecuteResult: (result: unknown) => void;
    onActionInFlightChange?: (active: boolean) => void;
}

vi.mock('../../../components/MultisigOperationSection', () => ({
    MULTISIG_OP_COPY: {
        multisigOperationTitle: 'Multisig Operation',
        operationExecuted: 'Operation executed',
        operationCancelled: 'Operation cancelled',
        operationApproved: 'Operation approved',
        operationFailed: 'Operation failed',
        done: 'Done',
    },
    MultisigOperationSection: (props: StubSectionProps) => (
        <div data-testid="multisig-section">
            <button
                type="button"
                data-testid="trigger-in-flight"
                onClick={() => props.onActionInFlightChange?.(true)}
            />
            <button
                type="button"
                data-testid="trigger-result"
                onClick={() => {
                    props.onExecuteResult({ status: 'success', kind: 'execute', txHash: '0x1' });
                    props.onActionInFlightChange?.(false);
                }}
            />
        </div>
    ),
}));

import { Pending } from '../Pending';

beforeAll(async () => {
    await initLanguage();
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

const MULTISIG_ADDRESS = 'MSIG_ADDR';

function makeOp(): PendingMultisigOp {
    return {
        callHash: '0xhash1',
        when: { height: 100, index: 1 },
        depositRao: '1000000000',
        depositor: 'ADDR_B',
        approvals: ['ADDR_B'],
        callDataHex: '0x0400',
        decodedCall: { palletName: 'balances', callName: 'transferKeepAlive' },
    };
}

function makeMultisigState(ops: PendingMultisigOp[]): PopupState {
    const base = makePopupState({
        pendingVerified: true,
        pendingMultisigOps: { [MULTISIG_ADDRESS]: ops },
    });
    return {
        ...base,
        accounts: [
            ...base.accounts,
            {
                id: 'acct_msig',
                label: 'Treasury',
                address: MULTISIG_ADDRESS,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, threshold: 2, signatories: ['ADDR_A', 'ADDR_B'] },
            },
        ],
    };
}

function makeAccount(address: string, label: string): VaultAccountPublicInfo {
    return {
        id: `acct_${address}`,
        label,
        address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
}

function makeMultisigAccount(): VaultAccountPublicInfo {
    return {
        id: 'acct_msig',
        label: 'Treasury',
        address: MULTISIG_ADDRESS,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.multisig, threshold: 2, signatories: ['ADDR_A', 'ADDR_B'] },
    };
}
function makeAnnouncement(id: string, realAddress: string, delegateAddress: string): PendingAnnouncement {
    return {
        id,
        realAddress,
        delegateAddress,
        proxyType: 'Any',
        delay: 10,
        announcedAtBlock: 1000,
        callHash: `0x${id}`,
        callDataHex: '0x0400',
        status: 'ready',
        description: 'balances.transferKeepAlive',
        createdAt: '2025-01-01T00:00:00.000Z',
        decodedArgs: [],
    };
}

function makeAnnouncementState(
    announcements: PendingAnnouncement[],
    extraAccounts: VaultAccountPublicInfo[] = [],
): PopupState {
    const base = makePopupState({
        pendingVerified: true,
        pendingAnnouncements: announcements,
        pendingMultisigOps: {},
    });
    return { ...base, accounts: [...base.accounts, ...extraAccounts] };
}

describe('Pending action-in-flight gate', () => {
    it('keeps the overview target mounted in loading, empty, and populated states', () => {
        const states = [
            makePopupState({ pendingVerified: false }),
            makeMultisigState([]),
            makeMultisigState([makeOp()]),
        ];

        for (const state of states) {
            walletState.value = state;
            const view = render(<Pending />);
            expect(screen.getByTestId('header').getAttribute('data-tour-id')).toBe(TOUR_TARGETS.pending.overview);
            view.unmount();
        }
    });

    it('keeps the section mounted after ops disappear while an action is in flight, then shows the result', async () => {
        walletState.value = makeMultisigState([makeOp()]);
        render(<Pending />);

        expect(screen.getByTestId('multisig-section')).toBeTruthy();

        // The user submits an action; the section reports it as in flight.
        fireEvent.click(screen.getByTestId('trigger-in-flight'));

        // Backend reconcile removes the executed op before the status poll sees `done`.
        await act(async () => {
            walletState.value = makeMultisigState([]);
        });

        // Regression: without the gate the empty state would unmount the section here.
        expect(screen.getByTestId('multisig-section')).toBeTruthy();
        expect(screen.queryByTestId('operation-result-screen')).toBeNull();

        // The status poll delivers the result; the result screen must render.
        fireEvent.click(screen.getByTestId('trigger-result'));
        expect(screen.getByTestId('operation-result-screen')).toBeTruthy();
    });

    it('shows the empty state when nothing is pending and no action is in flight', () => {
        walletState.value = makeMultisigState([]);
        render(<Pending />);

        expect(screen.queryByTestId('multisig-section')).toBeNull();
        expect(screen.queryByTestId('operation-result-screen')).toBeNull();
    });
});

describe('Pending announcement action-in-flight retention', () => {
    it('keeps the same ordinary owner section mounted after its last live announcement is removed', async () => {
        const announcement = makeAnnouncement('ann-a', 'ADDR_A', 'ADDR_B');
        walletState.value = makeAnnouncementState([announcement]);
        render(<Pending />);

        const section = screen.getByTestId('announcement-section-ADDR_A');
        fireEvent.click(screen.getByTestId('announcement-start-ADDR_A'));

        await act(async () => {
            walletState.value = makeAnnouncementState([]);
        });

        expect(screen.getByTestId('announcement-section-ADDR_A')).toBe(section);
        fireEvent.click(screen.getByTestId('announcement-result-ADDR_A'));
        expect(screen.getByTestId('operation-result-screen')).toBeTruthy();
    });

    it('injects retained IDs when a stable multisig owner remains live with zero announcement IDs', async () => {
        const announcement = makeAnnouncement('ann-msig', 'ADDR_A', MULTISIG_ADDRESS);
        walletState.value = makeAnnouncementState([announcement], [makeMultisigAccount()]);
        render(<Pending />);

        fireEvent.click(screen.getByTestId(`announcement-start-${MULTISIG_ADDRESS}`));
        await act(async () => {
            walletState.value = makeAnnouncementState([], [makeMultisigAccount()]);
        });

        expect(screen.getByTestId(`announcement-section-${MULTISIG_ADDRESS}`).getAttribute('data-ids')).toBe(
            'ann-msig',
        );
    });

    it('prefers a same-owner live ID instead of resurrecting the consumed retained ID', async () => {
        const consumed = makeAnnouncement('ann-consumed', 'ADDR_A', 'ADDR_B');
        const remaining = makeAnnouncement('ann-remaining', 'ADDR_A', 'ADDR_B');
        walletState.value = makeAnnouncementState([consumed, remaining]);
        render(<Pending />);

        const section = screen.getByTestId('announcement-section-ADDR_A');
        fireEvent.click(screen.getByTestId('announcement-start-ADDR_A'));
        await act(async () => {
            walletState.value = makeAnnouncementState([remaining]);
        });

        expect(screen.getByTestId('announcement-section-ADDR_A')).toBe(section);
        expect(section.getAttribute('data-ids')).toBe('ann-remaining');
    });

    it('keeps retained owners isolated and preserves keyed sections across owner reorder', async () => {
        const ownerC = makeAccount('ADDR_C', 'Third');
        const ownerD = makeAccount('ADDR_D', 'Fourth');
        const annA = makeAnnouncement('ann-a', 'ADDR_A', 'ADDR_C');
        const annB = makeAnnouncement('ann-b', 'ADDR_B', 'ADDR_D');
        walletState.value = makeAnnouncementState([annA, annB], [ownerC, ownerD]);
        render(<Pending />);

        const sectionA = screen.getByTestId('announcement-section-ADDR_A');
        const sectionB = screen.getByTestId('announcement-section-ADDR_B');
        fireEvent.click(screen.getByTestId('announcement-start-ADDR_A'));
        fireEvent.click(screen.getByTestId('announcement-start-ADDR_B'));

        await act(async () => {
            walletState.value = makeAnnouncementState([annB, annA], [ownerC, ownerD]);
        });
        expect(screen.getByTestId('announcement-section-ADDR_A')).toBe(sectionA);
        expect(screen.getByTestId('announcement-section-ADDR_B')).toBe(sectionB);

        await act(async () => {
            walletState.value = makeAnnouncementState([], [ownerC, ownerD]);
        });
        fireEvent.click(screen.getByTestId('announcement-release-ADDR_A'));

        expect(screen.queryByTestId('announcement-section-ADDR_A')).toBeNull();
        expect(screen.getByTestId('announcement-section-ADDR_B')).toBe(sectionB);
    });

    it('atomically releases the owner with its terminal result and ignores its stale count after Done', async () => {
        const announcement = makeAnnouncement('ann-a', 'ADDR_A', 'ADDR_B');
        walletState.value = makeAnnouncementState([announcement]);
        render(<Pending />);

        fireEvent.click(screen.getByTestId('announcement-count-ADDR_A'));
        fireEvent.click(screen.getByTestId('announcement-start-ADDR_A'));
        await act(async () => {
            walletState.value = makeAnnouncementState([]);
        });

        fireEvent.click(screen.getByTestId('announcement-result-ADDR_A'));
        expect(screen.getByTestId('operation-result-screen')).toBeTruthy();
        fireEvent.click(screen.getByTestId('result-done'));

        expect(screen.queryByTestId('announcement-section-ADDR_A')).toBeNull();
        expect(screen.getByText('No pending items')).toBeTruthy();
    });
});
