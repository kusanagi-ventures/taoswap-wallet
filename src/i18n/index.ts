/**
 * i18n core: i18next instance, initialization, language management.
 * All locale resources are bundled statically — no async loading at runtime.
 * Language changes are broadcast via a DOM CustomEvent for Preact reactivity.
 */
import i18next, { type i18n as I18nInstance } from 'i18next';
import { STORAGE_KEYS } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import { DEFAULT_LANGUAGE, isSupportedLanguage, resolveLanguage } from './languages';

import enCommon from './locales/en/common.json';
import enWelcome from './locales/en/welcome.json';
import enApproval from './locales/en/approval.json';
import enHome from './locales/en/home.json';
import enOnboarding from './locales/en/onboarding.json';
import enStaking from './locales/en/staking.json';
import enSend from './locales/en/send.json';
import enLock from './locales/en/lock.json';
import enSettings from './locales/en/settings.json';
import enAccounts from './locales/en/accounts.json';
import enAuth from './locales/en/auth.json';
import enTx from './locales/en/tx.json';
import enTour from './locales/en/tour.json';
import zhCommon from './locales/zh/common.json';
import zhWelcome from './locales/zh/welcome.json';
import zhApproval from './locales/zh/approval.json';
import zhHome from './locales/zh/home.json';
import zhOnboarding from './locales/zh/onboarding.json';
import zhStaking from './locales/zh/staking.json';
import zhSend from './locales/zh/send.json';
import zhLock from './locales/zh/lock.json';
import zhSettings from './locales/zh/settings.json';
import zhAccounts from './locales/zh/accounts.json';
import zhAuth from './locales/zh/auth.json';
import zhTx from './locales/zh/tx.json';
import zhTour from './locales/zh/tour.json';
import koCommon from './locales/ko/common.json';
import koWelcome from './locales/ko/welcome.json';
import koApproval from './locales/ko/approval.json';
import koHome from './locales/ko/home.json';
import koOnboarding from './locales/ko/onboarding.json';
import koStaking from './locales/ko/staking.json';
import koSend from './locales/ko/send.json';
import koLock from './locales/ko/lock.json';
import koSettings from './locales/ko/settings.json';
import koAccounts from './locales/ko/accounts.json';
import koAuth from './locales/ko/auth.json';
import koTx from './locales/ko/tx.json';
import koTour from './locales/ko/tour.json';
import frCommon from './locales/fr/common.json';
import frWelcome from './locales/fr/welcome.json';
import frApproval from './locales/fr/approval.json';
import frHome from './locales/fr/home.json';
import frOnboarding from './locales/fr/onboarding.json';
import frStaking from './locales/fr/staking.json';
import frSend from './locales/fr/send.json';
import frLock from './locales/fr/lock.json';
import frSettings from './locales/fr/settings.json';
import frAccounts from './locales/fr/accounts.json';
import frAuth from './locales/fr/auth.json';
import frTx from './locales/fr/tx.json';
import frTour from './locales/fr/tour.json';
import esCommon from './locales/es/common.json';
import esWelcome from './locales/es/welcome.json';
import esApproval from './locales/es/approval.json';
import esHome from './locales/es/home.json';
import esOnboarding from './locales/es/onboarding.json';
import esStaking from './locales/es/staking.json';
import esSend from './locales/es/send.json';
import esLock from './locales/es/lock.json';
import esSettings from './locales/es/settings.json';
import esAccounts from './locales/es/accounts.json';
import esAuth from './locales/es/auth.json';
import esTx from './locales/es/tx.json';
import esTour from './locales/es/tour.json';
import jaCommon from './locales/ja/common.json';
import jaWelcome from './locales/ja/welcome.json';
import jaApproval from './locales/ja/approval.json';
import jaHome from './locales/ja/home.json';
import jaOnboarding from './locales/ja/onboarding.json';
import jaStaking from './locales/ja/staking.json';
import jaSend from './locales/ja/send.json';
import jaLock from './locales/ja/lock.json';
import jaSettings from './locales/ja/settings.json';
import jaAccounts from './locales/ja/accounts.json';
import jaAuth from './locales/ja/auth.json';
import jaTx from './locales/ja/tx.json';
import jaTour from './locales/ja/tour.json';
import ptBRCommon from './locales/pt-BR/common.json';
import ptBRWelcome from './locales/pt-BR/welcome.json';
import ptBRApproval from './locales/pt-BR/approval.json';
import ptBRHome from './locales/pt-BR/home.json';
import ptBROnboarding from './locales/pt-BR/onboarding.json';
import ptBRStaking from './locales/pt-BR/staking.json';
import ptBRSend from './locales/pt-BR/send.json';
import ptBRLock from './locales/pt-BR/lock.json';
import ptBRSettings from './locales/pt-BR/settings.json';
import ptBRAccounts from './locales/pt-BR/accounts.json';
import ptBRAuth from './locales/pt-BR/auth.json';
import ptBRTx from './locales/pt-BR/tx.json';
import ptBRTour from './locales/pt-BR/tour.json';
import ruCommon from './locales/ru/common.json';
import ruWelcome from './locales/ru/welcome.json';
import ruApproval from './locales/ru/approval.json';
import ruHome from './locales/ru/home.json';
import ruOnboarding from './locales/ru/onboarding.json';
import ruStaking from './locales/ru/staking.json';
import ruSend from './locales/ru/send.json';
import ruLock from './locales/ru/lock.json';
import ruSettings from './locales/ru/settings.json';
import ruAccounts from './locales/ru/accounts.json';
import ruAuth from './locales/ru/auth.json';
import ruTx from './locales/ru/tx.json';
import ruTour from './locales/ru/tour.json';
import enDiscover from './locales/en/discover.json';
import zhDiscover from './locales/zh/discover.json';
import koDiscover from './locales/ko/discover.json';
import frDiscover from './locales/fr/discover.json';
import esDiscover from './locales/es/discover.json';
import jaDiscover from './locales/ja/discover.json';
import ptBRDiscover from './locales/pt-BR/discover.json';
import ruDiscover from './locales/ru/discover.json';
import enSubnetDetail from './locales/en/subnetDetail.json';
import zhSubnetDetail from './locales/zh/subnetDetail.json';
import koSubnetDetail from './locales/ko/subnetDetail.json';
import frSubnetDetail from './locales/fr/subnetDetail.json';
import esSubnetDetail from './locales/es/subnetDetail.json';
import jaSubnetDetail from './locales/ja/subnetDetail.json';
import ptBRSubnetDetail from './locales/pt-BR/subnetDetail.json';
import ruSubnetDetail from './locales/ru/subnetDetail.json';

export const LANGUAGE_CHANGED_EVENT = 'tao-i18n-language-changed';
export { STORAGE_KEYS };
export { isSupportedLanguage };

export const i18n: I18nInstance = i18next.createInstance();

/**
 * Initialize i18next with all bundled resources.
 * Must be awaited before first render in every UI entrypoint.
 * Idempotent — safe to call multiple times.
 */
export async function initLanguage(): Promise<void> {
    if (i18n.isInitialized) {
        debug('[i18n]', 'initLanguage: already initialized', { language: i18n.language });
        return;
    }

    await i18n.init({
        lng: DEFAULT_LANGUAGE,
        fallbackLng: DEFAULT_LANGUAGE,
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
            'discover',
            'subnetDetail',
            'tour',
        ],
        interpolation: { escapeValue: false },
        resources: {
            en: {
                common: enCommon,
                welcome: enWelcome,
                approval: enApproval,
                home: enHome,
                onboarding: enOnboarding,
                staking: enStaking,
                send: enSend,
                lock: enLock,
                settings: enSettings,
                accounts: enAccounts,
                auth: enAuth,
                tx: enTx,
                discover: enDiscover,
                subnetDetail: enSubnetDetail,
                tour: enTour,
            },
            zh: {
                common: zhCommon,
                welcome: zhWelcome,
                approval: zhApproval,
                home: zhHome,
                onboarding: zhOnboarding,
                staking: zhStaking,
                send: zhSend,
                lock: zhLock,
                settings: zhSettings,
                accounts: zhAccounts,
                auth: zhAuth,
                tx: zhTx,
                discover: zhDiscover,
                subnetDetail: zhSubnetDetail,
                tour: zhTour,
            },
            ko: {
                common: koCommon,
                welcome: koWelcome,
                approval: koApproval,
                home: koHome,
                onboarding: koOnboarding,
                staking: koStaking,
                send: koSend,
                lock: koLock,
                settings: koSettings,
                accounts: koAccounts,
                auth: koAuth,
                tx: koTx,
                discover: koDiscover,
                subnetDetail: koSubnetDetail,
                tour: koTour,
            },
            fr: {
                common: frCommon,
                welcome: frWelcome,
                approval: frApproval,
                home: frHome,
                onboarding: frOnboarding,
                staking: frStaking,
                send: frSend,
                lock: frLock,
                settings: frSettings,
                accounts: frAccounts,
                auth: frAuth,
                tx: frTx,
                discover: frDiscover,
                subnetDetail: frSubnetDetail,
                tour: frTour,
            },
            es: {
                common: esCommon,
                welcome: esWelcome,
                approval: esApproval,
                home: esHome,
                onboarding: esOnboarding,
                staking: esStaking,
                send: esSend,
                lock: esLock,
                settings: esSettings,
                accounts: esAccounts,
                auth: esAuth,
                tx: esTx,
                discover: esDiscover,
                subnetDetail: esSubnetDetail,
                tour: esTour,
            },
            ja: {
                common: jaCommon,
                welcome: jaWelcome,
                approval: jaApproval,
                home: jaHome,
                onboarding: jaOnboarding,
                staking: jaStaking,
                send: jaSend,
                lock: jaLock,
                settings: jaSettings,
                accounts: jaAccounts,
                auth: jaAuth,
                tx: jaTx,
                discover: jaDiscover,
                subnetDetail: jaSubnetDetail,
                tour: jaTour,
            },
            'pt-BR': {
                common: ptBRCommon,
                welcome: ptBRWelcome,
                approval: ptBRApproval,
                home: ptBRHome,
                onboarding: ptBROnboarding,
                staking: ptBRStaking,
                send: ptBRSend,
                lock: ptBRLock,
                settings: ptBRSettings,
                accounts: ptBRAccounts,
                auth: ptBRAuth,
                tx: ptBRTx,
                discover: ptBRDiscover,
                subnetDetail: ptBRSubnetDetail,
                tour: ptBRTour,
            },
            ru: {
                common: ruCommon,
                welcome: ruWelcome,
                approval: ruApproval,
                home: ruHome,
                onboarding: ruOnboarding,
                staking: ruStaking,
                send: ruSend,
                lock: ruLock,
                settings: ruSettings,
                accounts: ruAccounts,
                auth: ruAuth,
                tx: ruTx,
                discover: ruDiscover,
                subnetDetail: ruSubnetDetail,
                tour: ruTour,
            },
        },
    });

    debug('[i18n]', 'initLanguage: i18next initialized', { default: i18n.language });

    try {
        const stored = await chrome.storage.local.get(STORAGE_KEYS.language);
        const storedLang = stored[STORAGE_KEYS.language] as string | undefined;
        debug('[i18n]', 'initLanguage: stored language', { storedLang });

        if (storedLang && isSupportedLanguage(storedLang)) {
            if (storedLang !== i18n.language) {
                await i18n.changeLanguage(storedLang);
                debug('[i18n]', 'initLanguage: applied stored language', { language: i18n.language });
            }
            return;
        }
    } catch (err) {
        debug('[i18n]', 'read stored language failed', errDetail(err));
    }

    try {
        const browserLang =
            typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage
                ? chrome.i18n.getUILanguage()
                : navigator.language;
        const detected = resolveLanguage(browserLang);
        debug('[i18n]', 'initLanguage: detected browser language', { browserLang, detected });

        if (detected !== i18n.language) {
            await i18n.changeLanguage(detected);
        }
        await chrome.storage.local.set({ [STORAGE_KEYS.language]: detected });
    } catch (err) {
        debug('[i18n]', 'auto-detect language failed', errDetail(err));
    }
}

/**
 * Change application language. Validates, persists, updates i18next,
 * and dispatches a DOM event so all useTranslation hooks re-render.
 */
export function setLanguage(code: string): void {
    debug('[i18n]', 'setLanguage called', { code, current: i18n.language });
    if (!isSupportedLanguage(code)) {
        debug('[i18n]', 'setLanguage rejected: unsupported', { code });
        return;
    }
    if (code === i18n.language) {
        debug('[i18n]', 'setLanguage rejected: already set', { code });
        return;
    }

    i18n.changeLanguage(code);
    debug('[i18n]', 'changeLanguage applied', { language: i18n.language });

    if (typeof document !== 'undefined') {
        document.dispatchEvent(new Event(LANGUAGE_CHANGED_EVENT));
        debug('[i18n]', 'DOM event dispatched', { language: code });
    }

    chrome.storage.local.set({ [STORAGE_KEYS.language]: code }).catch((err) => {
        debug('[i18n]', 'persist language failed', errDetail(err));
    });
}

export function getLanguage(): string {
    return i18n.language ?? DEFAULT_LANGUAGE;
}
