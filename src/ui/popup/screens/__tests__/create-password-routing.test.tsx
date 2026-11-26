/**
 * Unit tests for create-password-routingx (src/ui/popup/screens/__tests__/create-password-routing.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { CreatePassword } from '../CreatePassword';
import { clearOnboarding, onboardingIntent, onboardingPassword, startOnboarding } from '../../lib/onboardingFlow';
import { initLanguage } from '../../../../i18n';
import { screenStack } from '../../../lib/navigate';

const { pushMock, replaceMock } = vi.hoisted(() => ({
    pushMock: vi.fn(),
    replaceMock: vi.fn(),
}));

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...actual,
        push: (...args: unknown[]) => pushMock(...args),
        replace: (...args: unknown[]) => replaceMock(...args),
    };
});

describe('CreatePassword routing by onboarding intent', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    beforeEach(() => {
        clearOnboarding();
        screenStack.value = ['welcome', 'create-password'];
        pushMock.mockReset();
        replaceMock.mockReset();
    });

    afterEach(cleanup);

    it('redirects to welcome if intent is missing', async () => {
        onboardingIntent.value = null;
        render(<CreatePassword />);

        await waitFor(() => {
            expect(replaceMock).toHaveBeenCalledWith('welcome');
        });
    });

    it('routes to create-seed for create intent', async () => {
        startOnboarding('create');
        render(<CreatePassword />);

        fireEvent.input(screen.getByPlaceholderText('Min 8 chars, uppercase, number, special'), {
            target: { value: 'Abcd1234!' },
        });
        fireEvent.input(screen.getByPlaceholderText('Repeat password'), { target: { value: 'Abcd1234!' } });
        fireEvent.click(screen.getByText('Continue'));

        await waitFor(() => {
            expect(pushMock).toHaveBeenCalledWith('create-seed');
        });
    });

    it('routes to import-seed for import intent', async () => {
        startOnboarding('import');
        render(<CreatePassword />);

        fireEvent.input(screen.getByPlaceholderText('Min 8 chars, uppercase, number, special'), {
            target: { value: 'Abcd1234!' },
        });
        fireEvent.input(screen.getByPlaceholderText('Repeat password'), { target: { value: 'Abcd1234!' } });
        fireEvent.click(screen.getByText('Continue'));

        await waitFor(() => {
            expect(pushMock).toHaveBeenCalledWith('import-seed');
        });
    });

    it('routes to onboard-ledger for ledger intent', async () => {
        startOnboarding('ledger');
        render(<CreatePassword />);

        fireEvent.input(screen.getByPlaceholderText('Min 8 chars, uppercase, number, special'), {
            target: { value: 'Abcd1234!' },
        });
        fireEvent.input(screen.getByPlaceholderText('Repeat password'), { target: { value: 'Abcd1234!' } });
        fireEvent.click(screen.getByText('Continue'));

        await waitFor(() => {
            expect(pushMock).toHaveBeenCalledWith('onboard-ledger');
        });
    });

    it('renders the title in the header and the wizard stepper in the content', () => {
        startOnboarding('create');
        const { container } = render(<CreatePassword />);

        expect(container.querySelector('.screen-header__title')?.textContent).toBe('Set password');
        expect(container.querySelectorAll('.wizard-step-dot').length).toBeGreaterThan(0);
        expect(container.querySelector('.onboarding-progress__count')).toBeNull();
    });

    it('renders centered password intro copy from existing onboarding keys', () => {
        startOnboarding('create');
        const { container } = render(<CreatePassword />);

        expect(container.textContent).toContain('Protect this wallet on your current device.');
        expect(container.textContent).toContain(
            "This password encrypts your wallet on this device. Choose a strong password you'll remember.",
        );
        const hero = container.querySelector('.onboarding-hero-icon');
        expect(hero).toBeTruthy();
        expect(hero?.classList.contains('onboarding-hero-icon--accent')).toBe(true);
        expect(container.querySelector('.onboarding-titleblock')).toBeNull();
        expect(container.querySelector('.sheet-text')).toBeNull();

        const intro = container.querySelector('.u-text-center');
        expect(intro?.textContent).toContain('Protect this wallet on your current device.');
        expect(intro?.querySelector('.u-text-lg')?.textContent).toBe('Protect this wallet on your current device.');
    });

    it('routes to onboard-vault for vault intent', async () => {
        startOnboarding('vault');
        render(<CreatePassword />);

        fireEvent.input(screen.getByPlaceholderText('Min 8 chars, uppercase, number, special'), {
            target: { value: 'Abcd1234!' },
        });
        fireEvent.input(screen.getByPlaceholderText('Repeat password'), { target: { value: 'Abcd1234!' } });
        fireEvent.click(screen.getByText('Continue'));

        await waitFor(() => {
            expect(pushMock).toHaveBeenCalledWith('onboard-vault');
        });
    });

    it('shows back button while onboarding intent is set', () => {
        startOnboarding('create');
        const { container } = render(<CreatePassword />);

        expect(container.querySelector('.screen-header__back')).toBeTruthy();
    });

    it('pops to welcome when navigation stack still contains welcome', () => {
        startOnboarding('create');
        screenStack.value = ['welcome', 'create-password'];
        const { container } = render(<CreatePassword />);

        fireEvent.click(container.querySelector('.screen-header__back') as HTMLButtonElement);

        expect(screenStack.value).toEqual(['welcome']);
        expect(replaceMock).not.toHaveBeenCalledWith('welcome');
    });

    it('returns to welcome when stack was reset to a single create-password screen', () => {
        startOnboarding('create');
        screenStack.value = ['create-password'];
        const { container } = render(<CreatePassword />);

        fireEvent.click(container.querySelector('.screen-header__back') as HTMLButtonElement);

        expect(replaceMock).toHaveBeenCalledWith('welcome');
        expect(onboardingIntent.value).toBeNull();
        expect(onboardingPassword.value).toBeNull();
    });
});
