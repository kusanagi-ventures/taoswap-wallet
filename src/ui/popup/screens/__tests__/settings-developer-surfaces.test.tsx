/** Behavioral tests for developer settings surface cards. */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../../i18n';
import { DevAccounts } from '../DevAccounts';
import { SettingsDeveloper } from '../SettingsDeveloper';

const { walletStateSig } = vi.hoisted(() => {
    const { signal: sig } = require('@preact/signals') as typeof import('@preact/signals');
    return {
        walletStateSig: sig({
            developerMode: false,
            devModeAutoDisableHours: 4,
            verboseLogging: false,
            network: {
                rpcEndpoint: 'wss://test.finney.opentensor.ai:443',
                genesisHash: '0xabc',
                name: 'Finney',
            },
        }),
    };
});

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    updateState: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: vi.fn(),
}));

vi.mock('../../../lib/navigate', () => ({
    push: vi.fn(),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div data-testid="header">{title}</div>,
}));

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    walletStateSig.value = {
        developerMode: false,
        devModeAutoDisableHours: 4,
        verboseLogging: false,
        network: {
            rpcEndpoint: 'wss://test.finney.opentensor.ai:443',
            genesisHash: '0xabc',
            name: 'Finney',
        },
    };
});

afterEach(() => {
    cleanup();
});

describe('SettingsDeveloper surfaces', () => {
    it('renders developer accounts as semantic row surfaces', () => {
        render(<DevAccounts />);

        const alice = screen.getByRole('button', { name: /Alice/ });
        expect(alice.getAttribute('data-surface')).toBe('row');
        expect(alice.getAttribute('data-interactive')).toBe('true');
        expect(alice.getAttribute('aria-pressed')).toBe('false');
    });

    it('renders developer setting blocks with dev-surface-card classes', () => {
        const { container } = render(<SettingsDeveloper />);

        const mainToggle = screen.getByText('Disabled').closest('.dev-surface-card');
        expect(mainToggle).toBeTruthy();
        expect(mainToggle?.className).toContain('dev-surface-card--interactive');
        expect(mainToggle?.getAttribute('role')).toBe('switch');
        expect(mainToggle?.getAttribute('aria-checked')).toBe('false');
        expect(mainToggle?.querySelector('.toggle-switch')).toBeTruthy();

        const featureCards = container.querySelectorAll('.dev-surface-card');
        expect(featureCards.length).toBeGreaterThan(0);
    });

    it('renders auto-disable panel with dev-surface-card when developer mode is enabled', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            developerMode: true,
        };

        render(<SettingsDeveloper />);

        const autoDisableLabel = screen.getByText('Auto-disable after');
        expect(autoDisableLabel.closest('.dev-surface-card')).toBeTruthy();
    });
});
