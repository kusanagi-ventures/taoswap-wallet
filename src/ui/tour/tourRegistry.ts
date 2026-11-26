/**
 * Data-only product tour registry.
 */
import type { ProductTourDefinition, ProductTourId } from './tourTypes';
import type { ScreenName } from '../lib/navigate';
import { TOUR_TARGETS } from './tourTargets';

export const FIRST_LAUNCH_TOUR: ProductTourDefinition<'firstLaunch'> = {
    id: 'firstLaunch',
    version: 1,
    intro: {
        titleKey: 'firstLaunch.intro.title',
        bodyKey: 'firstLaunch.intro.body',
    },
    steps: [
        {
            id: 'preferences',
            targetId: TOUR_TARGETS.firstLaunch.preferences,
            titleKey: 'firstLaunch.preferences.title',
            bodyKey: 'firstLaunch.preferences.body',
            preferredPlacement: 'bottom',
        },
        {
            id: 'create-wallet',
            targetId: TOUR_TARGETS.firstLaunch.createWallet,
            titleKey: 'firstLaunch.create.title',
            bodyKey: 'firstLaunch.create.body',
            preferredPlacement: 'bottom',
        },
        {
            id: 'import-wallet',
            targetId: TOUR_TARGETS.firstLaunch.importWallet,
            titleKey: 'firstLaunch.import.title',
            bodyKey: 'firstLaunch.import.body',
            preferredPlacement: 'bottom',
        },
        {
            id: 'external-signers',
            targetId: TOUR_TARGETS.firstLaunch.externalSigners,
            titleKey: 'firstLaunch.external.title',
            bodyKey: 'firstLaunch.external.body',
            preferredPlacement: 'top',
        },
        {
            id: 'restore-backup',
            targetId: TOUR_TARGETS.firstLaunch.restoreBackup,
            titleKey: 'firstLaunch.restore.title',
            bodyKey: 'firstLaunch.restore.body',
            preferredPlacement: 'top',
        },
    ],
};

export const HOME_FIRST_ACCOUNT_TOUR: ProductTourDefinition<'homeFirstAccount'> = {
    id: 'homeFirstAccount',
    version: 1,
    steps: [
        {
            id: 'account-controls',
            targetId: TOUR_TARGETS.homeFirstAccount.accountControls,
            titleKey: 'homeFirstAccount.controls.title',
            bodyKey: 'homeFirstAccount.controls.body.software',
            bodyVariant: 'homeAccountControls',
            preferredPlacement: 'bottom',
        },
        {
            id: 'balance',
            targetId: TOUR_TARGETS.homeFirstAccount.balance,
            titleKey: 'homeFirstAccount.balance.title',
            bodyKey: 'homeFirstAccount.balance.body',
            preferredPlacement: 'bottom',
        },
        {
            id: 'primary-actions',
            targetId: TOUR_TARGETS.homeFirstAccount.primaryActions,
            titleKey: 'homeFirstAccount.actions.title',
            bodyKey: 'homeFirstAccount.actions.body.default',
            bodyVariant: 'homePrimaryActions',
            preferredPlacement: 'top',
        },
        {
            id: 'account-overview',
            targetId: TOUR_TARGETS.homeFirstAccount.accountOverview,
            titleKey: 'homeFirstAccount.overview.title',
            bodyKey: 'homeFirstAccount.overview.body.base',
            bodyVariant: 'homeAccountOverview',
            preferredPlacement: 'top',
        },
        {
            id: 'navigation',
            targetId: TOUR_TARGETS.homeFirstAccount.navigation,
            titleKey: 'homeFirstAccount.navigation.title',
            bodyKey: 'homeFirstAccount.navigation.body',
            preferredPlacement: 'top',
        },
        {
            id: 'savant',
            targetId: TOUR_TARGETS.homeFirstAccount.savant,
            titleKey: 'homeFirstAccount.savant.title',
            bodyKey: 'homeFirstAccount.savant.body',
            preferredPlacement: 'top',
        },
    ],
};

export const DISCOVER_TOUR: ProductTourDefinition<'discover'> = {
    id: 'discover',
    version: 1,
    steps: [
        {
            id: 'overview',
            targetId: TOUR_TARGETS.discover.overview,
            titleKey: 'discover.overview.title',
            bodyKey: 'discover.overview.body',
            preferredPlacement: 'bottom',
        },
    ],
};

export const PENDING_TOUR: ProductTourDefinition<'pending'> = {
    id: 'pending',
    version: 1,
    steps: [
        {
            id: 'overview',
            targetId: TOUR_TARGETS.pending.overview,
            titleKey: 'pending.overview.title',
            bodyKey: 'pending.overview.body',
            preferredPlacement: 'bottom',
        },
    ],
};

export const SETTINGS_TOUR: ProductTourDefinition<'settings'> = {
    id: 'settings',
    version: 1,
    steps: [
        {
            id: 'overview',
            targetId: TOUR_TARGETS.settings.overview,
            titleKey: 'settings.overview.title',
            bodyKey: 'settings.overview.body',
            preferredPlacement: 'bottom',
        },
        {
            id: 'reference',
            targetId: TOUR_TARGETS.settings.reference,
            titleKey: 'settings.reference.title',
            bodyKey: 'settings.reference.body',
            preferredPlacement: 'top',
        },
    ],
};

export const PRODUCT_TOURS = {
    firstLaunch: FIRST_LAUNCH_TOUR,
    homeFirstAccount: HOME_FIRST_ACCOUNT_TOUR,
    discover: DISCOVER_TOUR,
    pending: PENDING_TOUR,
    settings: SETTINGS_TOUR,
} as const satisfies Record<ProductTourId, ProductTourDefinition>;

export interface WalletReferenceTour {
    tourId: Exclude<ProductTourId, 'firstLaunch'>;
    rootScreen: ScreenName;
    labelKey: string;
    descriptionKey: string;
}

export const WALLET_REFERENCE_TOURS = [
    {
        tourId: 'homeFirstAccount',
        rootScreen: 'home',
        labelKey: 'reference.home.label',
        descriptionKey: 'reference.home.description',
    },
    {
        tourId: 'discover',
        rootScreen: 'discover',
        labelKey: 'reference.discover.label',
        descriptionKey: 'reference.discover.description',
    },
    {
        tourId: 'pending',
        rootScreen: 'announcements',
        labelKey: 'reference.pending.label',
        descriptionKey: 'reference.pending.description',
    },
    {
        tourId: 'settings',
        rootScreen: 'settings',
        labelKey: 'reference.settings.label',
        descriptionKey: 'reference.settings.description',
    },
] as const satisfies readonly WalletReferenceTour[];
