/**
 * Viewport-aware tour popover placement.
 */
import type { ProductTourPlacement, ProductTourPlacementResult, ProductTourRect } from './tourTypes';

const VIEWPORT_PADDING = 12;
const TARGET_GAP = 12;

const FALLBACK_PLACEMENTS: readonly ProductTourPlacement[] = ['bottom', 'top', 'right', 'left'];

interface ProductTourPlacementInput {
    targetRect: ProductTourRect;
    popoverRect: Pick<ProductTourRect, 'width' | 'height'>;
    viewport: Pick<ProductTourRect, 'width' | 'height'>;
    preferredPlacement: ProductTourPlacement;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function uniquePlacements(preferred: ProductTourPlacement): ProductTourPlacement[] {
    return [preferred, ...FALLBACK_PLACEMENTS.filter((placement) => placement !== preferred)];
}

function positionForPlacement(
    placement: ProductTourPlacement,
    targetRect: ProductTourRect,
    popoverRect: Pick<ProductTourRect, 'width' | 'height'>,
): ProductTourPlacementResult {
    const targetCenterX = targetRect.left + targetRect.width / 2;
    const targetCenterY = targetRect.top + targetRect.height / 2;
    if (placement === 'top') {
        return {
            placement,
            top: targetRect.top - popoverRect.height - TARGET_GAP,
            left: targetCenterX - popoverRect.width / 2,
        };
    }
    if (placement === 'right') {
        return {
            placement,
            top: targetCenterY - popoverRect.height / 2,
            left: targetRect.left + targetRect.width + TARGET_GAP,
        };
    }
    if (placement === 'left') {
        return {
            placement,
            top: targetCenterY - popoverRect.height / 2,
            left: targetRect.left - popoverRect.width - TARGET_GAP,
        };
    }
    return {
        placement,
        top: targetRect.top + targetRect.height + TARGET_GAP,
        left: targetCenterX - popoverRect.width / 2,
    };
}

function fitsViewport(
    position: ProductTourPlacementResult,
    popoverRect: Pick<ProductTourRect, 'width' | 'height'>,
    viewport: Pick<ProductTourRect, 'width' | 'height'>,
): boolean {
    return (
        position.top >= VIEWPORT_PADDING &&
        position.left >= VIEWPORT_PADDING &&
        position.top + popoverRect.height <= viewport.height - VIEWPORT_PADDING &&
        position.left + popoverRect.width <= viewport.width - VIEWPORT_PADDING
    );
}

export function calculateTourPlacement({
    targetRect,
    popoverRect,
    viewport,
    preferredPlacement,
}: ProductTourPlacementInput): ProductTourPlacementResult {
    const placements = uniquePlacements(preferredPlacement);
    const firstPosition = positionForPlacement(placements[0], targetRect, popoverRect);
    const rawPosition =
        placements
            .map((placement) => positionForPlacement(placement, targetRect, popoverRect))
            .find((position) => fitsViewport(position, popoverRect, viewport)) ?? firstPosition;

    return {
        placement: rawPosition.placement,
        top: clamp(
            rawPosition.top,
            VIEWPORT_PADDING,
            Math.max(VIEWPORT_PADDING, viewport.height - popoverRect.height - VIEWPORT_PADDING),
        ),
        left: clamp(
            rawPosition.left,
            VIEWPORT_PADDING,
            Math.max(VIEWPORT_PADDING, viewport.width - popoverRect.width - VIEWPORT_PADDING),
        ),
    };
}
