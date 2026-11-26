import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (err: unknown) => (err instanceof Error ? err.message : err),
}));

const storageMock = {
    get: vi.fn(),
    set: vi.fn(),
};

const WALLET_TOUR_RESOURCE_KEYS = [
    'discover.overview.title',
    'discover.overview.body',
    'pending.overview.title',
    'pending.overview.body',
    'settings.overview.title',
    'settings.overview.body',
    'settings.reference.title',
    'settings.reference.body',
    'reference.title',
    'reference.subtitle',
    'reference.home.label',
    'reference.home.description',
    'reference.discover.label',
    'reference.discover.description',
    'reference.pending.label',
    'reference.pending.description',
    'reference.settings.label',
    'reference.settings.description',
    'common.close',
] as const;

const ENGLISH_WALLET_TOUR_COPY: Readonly<Record<(typeof WALLET_TOUR_RESOURCE_KEYS)[number], string>> = {
    'discover.overview.title': 'Discover subnets',
    'discover.overview.body': 'Compare subnet prices, activity, and emissions from one place.',
    'pending.overview.title': 'Review pending activity',
    'pending.overview.body': 'Track delayed proxy announcements and multisig operations that still need attention.',
    'settings.overview.title': 'Wallet settings',
    'settings.overview.body': 'Manage accounts, security, appearance, network preferences, and advanced options.',
    'settings.reference.title': 'Guided tours',
    'settings.reference.body': 'Replay a tour whenever you need a quick refresher.',
    'reference.title': 'Guided tours',
    'reference.subtitle': 'Choose a wallet screen to review.',
    'reference.home.label': 'Wallet',
    'reference.home.description': 'Review balances, account controls, actions, and navigation.',
    'reference.discover.label': 'Discover',
    'reference.discover.description': 'Review subnet search, filters, and market data.',
    'reference.pending.label': 'Pending',
    'reference.pending.description': 'Review announcements and multisig operations.',
    'reference.settings.label': 'Settings',
    'reference.settings.description': 'Review wallet preferences and security options.',
    'common.close': 'Close guided tours',
};

beforeEach(() => {
    vi.stubGlobal('chrome', {
        storage: { local: storageMock },
        i18n: { getUILanguage: () => 'en-US' },
    });
    storageMock.get.mockResolvedValue({});
    storageMock.set.mockResolvedValue(undefined);
});

afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
});

describe('initLanguage', () => {
    it('initializes i18next and detects browser language', async () => {
        const { initLanguage, i18n } = await import('../index');

        await initLanguage();

        expect(i18n.isInitialized).toBe(true);
        expect(i18n.language).toBe('en');
    });

    it('loads every new wallet tour and reference key into all eight runtime locale resources', async () => {
        const { initLanguage, i18n } = await import('../index');
        const { SUPPORTED_LANGUAGES } = await import('../languages');

        await initLanguage();

        expect(SUPPORTED_LANGUAGES.map(({ code }) => code)).toEqual([
            'en',
            'zh',
            'ko',
            'fr',
            'es',
            'ja',
            'pt-BR',
            'ru',
        ]);
        for (const [key, value] of Object.entries(ENGLISH_WALLET_TOUR_COPY)) {
            expect(i18n.getResource('en', 'tour', key)).toBe(value);
        }
        for (const { code } of SUPPORTED_LANGUAGES) {
            for (const key of WALLET_TOUR_RESOURCE_KEYS) {
                const value = i18n.getResource(code, 'tour', key);
                expect(value, `${code}/tour:${key} is missing from the runtime resource`).toBeTypeOf('string');
                expect((value as string).trim(), `${code}/tour:${key} is empty`).not.toBe('');
            }
        }
    });

    it('loads stored language when available', async () => {
        storageMock.get.mockResolvedValue({ tao_wallet_language: 'ko' });

        const { initLanguage, i18n } = await import('../index');
        await initLanguage();

        expect(i18n.language).toBe('ko');
    });

    it('is idempotent — second call is a no-op', async () => {
        const { initLanguage, i18n } = await import('../index');

        await initLanguage();
        const langAfterFirst = i18n.language;
        await initLanguage();

        expect(i18n.language).toBe(langAfterFirst);
    });

    it('auto-detects and persists browser language when no stored value', async () => {
        vi.stubGlobal('chrome', {
            storage: { local: storageMock },
            i18n: { getUILanguage: () => 'fr-CA' },
        });

        const { initLanguage, i18n } = await import('../index');
        await initLanguage();

        expect(i18n.language).toBe('fr');
        expect(storageMock.set).toHaveBeenCalledWith({ tao_wallet_language: 'fr' });
    });
});

describe('setLanguage', () => {
    it('changes language and persists to storage', async () => {
        const { initLanguage, setLanguage, i18n } = await import('../index');
        await initLanguage();

        setLanguage('ko');

        expect(i18n.language).toBe('ko');
        expect(storageMock.set).toHaveBeenCalledWith({ tao_wallet_language: 'ko' });
    });

    it('ignores unsupported language codes', async () => {
        const { initLanguage, setLanguage, i18n } = await import('../index');
        await initLanguage();
        const originalLang = i18n.language;

        setLanguage('xx-invalid');

        expect(i18n.language).toBe(originalLang);
    });

    it('does not throw without document (non-DOM env)', async () => {
        const { initLanguage, setLanguage, i18n } = await import('../index');
        await initLanguage();

        setLanguage('ru');

        expect(i18n.language).toBe('ru');
    });
});

describe('getLanguage', () => {
    it('returns current language', async () => {
        const { initLanguage, getLanguage } = await import('../index');
        await initLanguage();

        expect(getLanguage()).toBe('en');
    });
});
