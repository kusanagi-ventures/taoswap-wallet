// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';
import { MIN_RELAY_BALANCE_RAO } from '../../../../../shared/constants';
import { RelayAccountPicker } from '../RelayAccountPicker';

const SIGNER = '5Signer';
const RELAY_LOW = '5RelayLow';
const RELAY_OK = '5RelayOk';

const ACCOUNTS: VaultAccountPublicInfo[] = [
    {
        id: 'relay-low',
        label: 'Relay Low',
        address: RELAY_LOW,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    },
    {
        id: 'relay-ok',
        label: 'Relay Ok',
        address: RELAY_OK,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    },
];

const sendMessageMock = vi.fn();

vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../../components/BottomSheet', () => ({
    BottomSheet: ({ children, title }: { children: preact.ComponentChildren; title: string }) => (
        <div data-testid="sheet">
            <h1>{title}</h1>
            {children}
        </div>
    ),
}));

vi.mock('../../../../components/ui', () => ({
    AccountListItem: ({
        account,
        disabled,
        trailing,
        onClick,
    }: {
        account: VaultAccountPublicInfo;
        disabled?: boolean;
        trailing?: preact.ComponentChildren;
        onClick?: () => void;
    }) => (
        <button type="button" data-testid={`row-${account.address}`} disabled={disabled} onClick={onClick}>
            {account.label}
            {trailing}
        </button>
    ),
    Badge: ({ children }: { children: preact.ComponentChildren }) => <span data-testid="badge">{children}</span>,
    Tooltip: ({ children }: { children: preact.ComponentChildren }) => <span>{children}</span>,
}));

vi.mock('../../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="spinner" />,
}));

vi.mock('../../../../components/icons', () => ({
    CheckIcon: () => null,
}));

afterEach(() => {
    cleanup();
    sendMessageMock.mockReset();
});

describe('RelayAccountPicker balanceThresholdRao', () => {
    it('marks accounts below custom threshold as insufficient', async () => {
        sendMessageMock.mockResolvedValue({
            [RELAY_LOW]: '100000000',
            [RELAY_OK]: '2000000000',
        });

        render(
            <RelayAccountPicker
                open
                onClose={vi.fn()}
                onSelect={vi.fn()}
                accounts={ACCOUNTS}
                signerAddress={SIGNER}
                balanceThresholdRao="1500000000"
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId(`row-${RELAY_LOW}`).hasAttribute('disabled')).toBe(true);
            expect(screen.getByTestId(`row-${RELAY_OK}`).hasAttribute('disabled')).toBe(false);
        });
        expect(screen.getByText('Insufficient balance')).toBeDefined();
    });

    it('falls back to MIN_RELAY_BALANCE_RAO when threshold omitted', async () => {
        const belowMin = (BigInt(MIN_RELAY_BALANCE_RAO) - 1n).toString();
        sendMessageMock.mockResolvedValue({
            [RELAY_LOW]: belowMin,
            [RELAY_OK]: MIN_RELAY_BALANCE_RAO,
        });

        render(
            <RelayAccountPicker open onClose={vi.fn()} onSelect={vi.fn()} accounts={ACCOUNTS} signerAddress={SIGNER} />,
        );

        await waitFor(() => {
            expect(screen.getByTestId(`row-${RELAY_LOW}`).hasAttribute('disabled')).toBe(true);
            expect(screen.getByTestId(`row-${RELAY_OK}`).hasAttribute('disabled')).toBe(false);
        });
    });
});
