import { describe, expect, it } from 'vitest';
import {
    DISCOVER_TOUR,
    FIRST_LAUNCH_TOUR,
    HOME_FIRST_ACCOUNT_TOUR,
    PENDING_TOUR,
    PRODUCT_TOURS,
    SETTINGS_TOUR,
    WALLET_REFERENCE_TOURS,
} from '../tourRegistry';
import { TOUR_TARGETS } from '../tourTargets';

describe('tourRegistry', () => {
    it('defines the first launch tour as stable data', () => {
        expect(FIRST_LAUNCH_TOUR.id).toBe('firstLaunch');
        expect(FIRST_LAUNCH_TOUR.version).toBe(1);
        expect(FIRST_LAUNCH_TOUR.intro).toMatchObject({
            titleKey: 'firstLaunch.intro.title',
            bodyKey: 'firstLaunch.intro.body',
        });
        expect(FIRST_LAUNCH_TOUR.steps.map((step) => step.targetId)).toEqual([
            TOUR_TARGETS.firstLaunch.preferences,
            TOUR_TARGETS.firstLaunch.createWallet,
            TOUR_TARGETS.firstLaunch.importWallet,
            TOUR_TARGETS.firstLaunch.externalSigners,
            TOUR_TARGETS.firstLaunch.restoreBackup,
        ]);
        expect(FIRST_LAUNCH_TOUR.steps[0]?.preferredPlacement).toBe('bottom');
        expect(FIRST_LAUNCH_TOUR.steps.every((step) => step.titleKey.startsWith('firstLaunch.'))).toBe(true);
        expect(FIRST_LAUNCH_TOUR.steps.every((step) => step.bodyKey.startsWith('firstLaunch.'))).toBe(true);
    });

    it('defines the home first account tour after navigation and before Savant', () => {
        expect(PRODUCT_TOURS.homeFirstAccount).toBe(HOME_FIRST_ACCOUNT_TOUR);
        expect(HOME_FIRST_ACCOUNT_TOUR.id).toBe('homeFirstAccount');
        expect(HOME_FIRST_ACCOUNT_TOUR.version).toBe(1);
        expect(HOME_FIRST_ACCOUNT_TOUR.intro).toBeUndefined();
        expect(HOME_FIRST_ACCOUNT_TOUR.steps.map((step) => step.targetId)).toEqual([
            TOUR_TARGETS.homeFirstAccount.accountControls,
            TOUR_TARGETS.homeFirstAccount.balance,
            TOUR_TARGETS.homeFirstAccount.primaryActions,
            TOUR_TARGETS.homeFirstAccount.accountOverview,
            TOUR_TARGETS.homeFirstAccount.navigation,
            TOUR_TARGETS.homeFirstAccount.savant,
        ]);
        expect(HOME_FIRST_ACCOUNT_TOUR.steps.at(-1)?.id).toBe('savant');
    });

    it('defines the exact versioned root tours and ordered targets', () => {
        expect(Object.keys(PRODUCT_TOURS)).toEqual([
            'firstLaunch',
            'homeFirstAccount',
            'discover',
            'pending',
            'settings',
        ]);
        expect([DISCOVER_TOUR, PENDING_TOUR, SETTINGS_TOUR].map(({ id, version }) => ({ id, version }))).toEqual([
            { id: 'discover', version: 1 },
            { id: 'pending', version: 1 },
            { id: 'settings', version: 1 },
        ]);
        expect(DISCOVER_TOUR.steps).toEqual([
            {
                id: 'overview',
                targetId: 'discover.overview',
                titleKey: 'discover.overview.title',
                bodyKey: 'discover.overview.body',
                preferredPlacement: 'bottom',
            },
        ]);
        expect(PENDING_TOUR.steps).toEqual([
            {
                id: 'overview',
                targetId: 'pending.overview',
                titleKey: 'pending.overview.title',
                bodyKey: 'pending.overview.body',
                preferredPlacement: 'bottom',
            },
        ]);
        expect(SETTINGS_TOUR.steps).toEqual([
            {
                id: 'overview',
                targetId: 'settings.overview',
                titleKey: 'settings.overview.title',
                bodyKey: 'settings.overview.body',
                preferredPlacement: 'bottom',
            },
            {
                id: 'reference',
                targetId: 'settings.reference',
                titleKey: 'settings.reference.title',
                bodyKey: 'settings.reference.body',
                preferredPlacement: 'top',
            },
        ]);
        expect(TOUR_TARGETS).toMatchObject({
            discover: { overview: 'discover.overview' },
            pending: { overview: 'pending.overview' },
            settings: { overview: 'settings.overview', reference: 'settings.reference' },
        });
    });

    it('defines the exact wallet reference tour order and root metadata', () => {
        expect(WALLET_REFERENCE_TOURS).toEqual([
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
        ]);
    });
});
