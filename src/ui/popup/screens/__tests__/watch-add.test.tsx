/**
 * Unit tests for WatchAdd component navigation.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';

const VALID_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const { sendMessageMock, navigateToAccountByAddressMock, walletStateSig } = vi.hoisted(() => {
    const { signal: sig } = require('@preact/signals') as typeof import('@preact/signals');
    return {
        sendMessageMock: vi.fn(),
        navigateToAccountByAddressMock: vi.fn(),
        walletStateSig: sig({ accounts: [] as unknown[], network: {} }),
    };
});

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
}));

vi.mock('../../../lib/account-navigation', () => ({
    navigateToAccountByAddress: (...args: unknown[]) => navigateToAccountByAddressMock(...args),
}));

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { WatchAdd } from '../WatchAdd';

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    walletStateSig.value = { accounts: [] as unknown[], network: {} };
});

describe('WatchAdd', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    it('activates the new watch-only account and routes home after adding', async () => {
        sendMessageMock.mockImplementation((type: string) => {
            if (type === 'add_watch_only_account') {
                return Promise.resolve({ accounts: [{ address: VALID_ADDRESS }], network: {} });
            }
            return Promise.resolve({});
        });

        render(<WatchAdd />);

        fireEvent.input(screen.getByPlaceholderText('5...'), { target: { value: VALID_ADDRESS } });

        fireEvent.click(screen.getByRole('button', { name: 'Add Watch Only' }));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('add_watch_only_account', {
                address: VALID_ADDRESS,
                label: undefined,
            });
        });

        await vi.waitFor(() => {
            expect(navigateToAccountByAddressMock).toHaveBeenCalledWith([{ address: VALID_ADDRESS }], VALID_ADDRESS);
        });
    });
});
