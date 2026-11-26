/**
 * Stable DOM target ids for product tours.
 */
export const TOUR_TARGETS = {
    firstLaunch: {
        preferences: 'firstLaunch.preferences',
        createWallet: 'firstLaunch.createWallet',
        importWallet: 'firstLaunch.importWallet',
        externalSigners: 'firstLaunch.externalSigners',
        restoreBackup: 'firstLaunch.restoreBackup',
    },
    homeFirstAccount: {
        accountControls: 'home.accountControls',
        balance: 'home.balance',
        primaryActions: 'home.primaryActions',
        accountOverview: 'home.accountOverview',
        navigation: 'home.navigation',
        savant: 'home.savant',
    },
    discover: {
        overview: 'discover.overview',
    },
    pending: {
        overview: 'pending.overview',
    },
    settings: {
        overview: 'settings.overview',
        reference: 'settings.reference',
    },
} as const;
