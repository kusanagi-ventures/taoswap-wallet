/**
 * Shared product tour contracts.
 */

export type ProductTourId = 'firstLaunch' | 'homeFirstAccount' | 'discover' | 'pending' | 'settings';

export type ProductTourRunMode = 'automatic' | 'replay';

export type ProductTourPlacement = 'top' | 'right' | 'bottom' | 'left';

export type ProductTourBodyVariant = 'homeAccountControls' | 'homeAccountOverview' | 'homePrimaryActions';

export interface ProductTourStep {
    id: string;
    targetId: string;
    titleKey: string;
    bodyKey: string;
    bodyVariant?: ProductTourBodyVariant;
    preferredPlacement: ProductTourPlacement;
}

export interface ProductTourIntro {
    titleKey: string;
    bodyKey: string;
}

export interface ProductTourDefinition<TId extends ProductTourId = ProductTourId> {
    id: TId;
    version: number;
    intro?: ProductTourIntro;
    steps: readonly ProductTourStep[];
}

export interface ProductTourRect {
    top: number;
    left: number;
    width: number;
    height: number;
}

export interface ProductTourPlacementResult {
    top: number;
    left: number;
    placement: ProductTourPlacement;
}
