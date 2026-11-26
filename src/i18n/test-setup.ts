/**
 * Test helper: initializes i18next with bundled EN resources (no backend plugin).
 * Call in beforeAll/beforeEach of tests that render i18n-aware components.
 */
import i18next from 'i18next';
import common from './locales/en/common.json';
import welcome from './locales/en/welcome.json';
import approval from './locales/en/approval.json';
import home from './locales/en/home.json';
import onboarding from './locales/en/onboarding.json';
import staking from './locales/en/staking.json';
import send from './locales/en/send.json';
import lock from './locales/en/lock.json';
import settings from './locales/en/settings.json';
import accounts from './locales/en/accounts.json';
import auth from './locales/en/auth.json';
import tx from './locales/en/tx.json';
import tour from './locales/en/tour.json';

let initialized = false;

export async function setupI18nForTests(): Promise<void> {
    if (initialized) return;

    const { i18n } = await import('./index');

    if (i18n.isInitialized) {
        initialized = true;
        return;
    }

    await i18n.init({
        lng: 'en',
        fallbackLng: 'en',
        defaultNS: 'common',
        ns: [
            'common',
            'welcome',
            'approval',
            'home',
            'onboarding',
            'staking',
            'send',
            'lock',
            'settings',
            'accounts',
            'auth',
            'tx',
            'tour',
        ],
        resources: {
            en: {
                common,
                welcome,
                approval,
                home,
                onboarding,
                staking,
                send,
                lock,
                settings,
                accounts,
                auth,
                tx,
                tour,
            },
        },
        interpolation: { escapeValue: false },
    });

    initialized = true;
}

export function resetI18nForTests(): void {
    initialized = false;
    i18next.createInstance();
}
