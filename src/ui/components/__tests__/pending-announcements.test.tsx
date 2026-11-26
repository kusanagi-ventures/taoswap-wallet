// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/preact';

vi.mock('../OperationDetailsSheet', () => ({
    OperationDetailsSheet: ({ open }: { open: boolean }) => (open ? <div data-testid="decode-sheet" /> : null),
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: () => null,
}));

vi.mock('../../lib/api', () => ({
    sendMessage: vi.fn(() => Promise.resolve(null)),
}));

import { initLanguage } from '../../../i18n';
import { PendingAnnouncements } from '../PendingAnnouncements';
import type { PendingAnnouncement } from '../../../shared/types';
import { DEFAULT_BLOCK_TIME_SECONDS } from '../../../shared/constants';
import {
    PENDING_ANNOUNCEMENT_CONFIRMING_LABEL,
    PENDING_ANNOUNCEMENT_COUNTDOWN_SYNCING_LABEL,
    PENDING_ANNOUNCEMENT_SYNCING_LABEL,
} from '../../../shared/proxy-timelock';

beforeAll(async () => {
    await initLanguage();
});

const TEST_ANNOUNCEMENT: PendingAnnouncement = {
    id: 'ann-1',
    realAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    delegateAddress: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    proxyType: 'Any',
    delay: 100,
    announcedAtBlock: 1000,
    callHash: '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    callDataHex: '0x040300abcdef',
    status: 'pending',
    description: 'proxy.announce',
    createdAt: '2025-01-01T00:00:00.000Z',
    decodedArgs: [],
};

afterEach(cleanup);

function expandFirstCard() {
    fireEvent.click(screen.getByText(/More/));
}

describe('PendingAnnouncements — inspect call data', () => {
    const noop = () => {};

    it('renders inspect button only for Call Data row (after expanding)', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={noop}
                onCancel={noop}
            />,
        );

        expandFirstCard();

        expect(screen.getByLabelText('Inspect call data')).toBeDefined();
        expect(screen.queryByLabelText('Inspect call hash')).toBeNull();
    });

    it('does not render inspect button when callDataHex is empty', () => {
        const ann = { ...TEST_ANNOUNCEMENT, callDataHex: '' };
        render(
            <PendingAnnouncements
                announcements={[ann]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={noop}
                onCancel={noop}
            />,
        );

        expandFirstCard();

        expect(screen.queryByLabelText('Inspect call data')).toBeNull();
        const warning = screen.getByText('Call data unavailable');
        expect(warning.classList.contains('badge--warning')).toBe(true);
        expect(screen.queryByText('Unknown call')).toBeNull();
    });

    it('opens OperationDetailsSheet on inspect click', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={noop}
                onCancel={noop}
            />,
        );

        expandFirstCard();
        fireEvent.click(screen.getByLabelText('Inspect call data'));

        expect(screen.getByTestId('decode-sheet')).toBeDefined();
    });
});

describe('PendingAnnouncements — compact card', () => {
    const noop = () => {};

    it('shows delegateAddress with Caller role label', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={noop}
                onCancel={noop}
            />,
        );

        expect(screen.getByText('Caller:')).toBeDefined();
        expect(screen.getByText(/5FHneW46\.\.\.M694ty/)).toBeDefined();
        expect(screen.getByText('Pure Proxy:')).toBeDefined();
    });

    it('shows ANNOUNCEMENT badge', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={noop}
                onCancel={noop}
            />,
        );

        expect(screen.getByText('ANNOUNCEMENT')).toBeDefined();
    });

    it('hides details until More is clicked', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={noop}
                onCancel={noop}
            />,
        );

        expect(screen.queryByText('Call Hash')).toBeNull();

        expandFirstCard();

        expect(screen.getByText('Call Hash')).toBeDefined();
    });
});

describe('PendingAnnouncements — countdown and labels', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('calls onCountdownReached once per announcement when drift hits zero', () => {
        const onCountdownReached = vi.fn();
        const ann = { ...TEST_ANNOUNCEMENT, announcedAtBlock: 1000, delay: 10, status: 'pending' as const };

        render(
            <PendingAnnouncements
                announcements={[ann]}
                currentBlock={1010}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={() => {}}
                onCancel={() => {}}
                onCountdownReached={onCountdownReached}
            />,
        );

        expect(onCountdownReached).not.toHaveBeenCalled();
        act(() => {
            vi.advanceTimersByTime(DEFAULT_BLOCK_TIME_SECONDS * 1000);
        });
        expect(onCountdownReached).toHaveBeenCalledOnce();
        act(() => {
            vi.advanceTimersByTime(DEFAULT_BLOCK_TIME_SECONDS * 1000);
        });
        expect(onCountdownReached).toHaveBeenCalledOnce();
    });

    it('shows confirming label from SSOT when remaining is zero and status is pending', () => {
        render(
            <PendingAnnouncements
                announcements={[{ ...TEST_ANNOUNCEMENT, announcedAtBlock: 1000, delay: 10, status: 'pending' }]}
                currentBlock={1011}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={() => {}}
                onCancel={() => {}}
            />,
        );

        expandFirstCard();
        expect(screen.getByText(PENDING_ANNOUNCEMENT_CONFIRMING_LABEL())).toBeDefined();
    });

    it('shows list syncing label from SSOT when loading and empty', () => {
        render(
            <PendingAnnouncements
                announcements={[]}
                currentBlock={1010}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={() => {}}
                onCancel={() => {}}
                loading
            />,
        );

        expect(screen.getByText(PENDING_ANNOUNCEMENT_SYNCING_LABEL())).toBeDefined();
    });

    it('shows per-card countdown syncing label from SSOT when currentBlock is null', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={null}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={() => {}}
                onCancel={() => {}}
            />,
        );

        expandFirstCard();
        expect(screen.getByText(PENDING_ANNOUNCEMENT_COUNTDOWN_SYNCING_LABEL())).toBeDefined();
    });

    it('shows MEV Shield badge when announcement has mevShield: true', () => {
        const ann = { ...TEST_ANNOUNCEMENT, mevShield: true };
        render(
            <PendingAnnouncements
                announcements={[ann]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={() => {}}
                onCancel={() => {}}
            />,
        );

        expandFirstCard();
        expect(screen.getByText('MEV Shield')).toBeDefined();
        expect(screen.getByText('Enabled')).toBeDefined();
    });

    it('does not show MEV Shield badge when mevShield is not set', () => {
        render(
            <PendingAnnouncements
                announcements={[TEST_ANNOUNCEMENT]}
                currentBlock={1050}
                blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
                onExecute={() => {}}
                onCancel={() => {}}
            />,
        );

        expandFirstCard();
        expect(screen.queryByText('Enabled')).toBeNull();
    });
});

it('shows invalidation, disables execution, preserves cancellation and stops the countdown', () => {
    const onExecute = vi.fn();
    const onCancel = vi.fn();
    const onCountdownReached = vi.fn();
    render(
        <PendingAnnouncements
            announcements={[{ ...TEST_ANNOUNCEMENT, status: 'invalidated' }]}
            currentBlock={2000}
            blockTimeSeconds={DEFAULT_BLOCK_TIME_SECONDS}
            onExecute={onExecute}
            onCancel={onCancel}
            onCountdownReached={onCountdownReached}
        />,
    );
    expect(screen.getByText('Invalidated')).toBeDefined();
    const execute = screen.getByRole('button', { name: 'Execute' }) as HTMLButtonElement;
    expect(execute.disabled).toBe(true);
    expect(onExecute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledWith(TEST_ANNOUNCEMENT.id);
    expect(onCountdownReached).not.toHaveBeenCalled();
    expandFirstCard();
    expect(screen.getByText('Invalidated by a network upgrade. Cancel to recover the reserved deposit.')).toBeDefined();
});
