/**
 * Product tour state machine.
 */
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { ProductTourDefinition, ProductTourId, ProductTourRunMode, ProductTourStep } from './tourTypes';
import { PRODUCT_TOURS } from './tourRegistry';
import { consumeProductTourReplayRequest, productTourReplayRequest } from './tourReplay';
import { hasSeenProductTour, markProductTourSeen } from './tourStorage';

type ProductTourPhase = 'idle' | 'intro' | 'steps';

interface ProductTourState {
    active: boolean;
    isIntro: boolean;
    currentStep: ProductTourStep | null;
    currentIndex: number;
    totalSteps: number;
    introTitleKey: string | null;
    introBodyKey: string | null;
    runMode: ProductTourRunMode | null;
    next: () => void;
    back: () => void;
    skip: () => void;
    skipMissingTarget: () => void;
    completeIntro: () => void;
}

interface ProductTourRunState {
    tourId: ProductTourId;
    phase: ProductTourPhase;
    runMode: ProductTourRunMode | null;
}

function getInitialRunState(
    tour: ProductTourDefinition,
    enabled: boolean,
    startEligible: boolean,
    hasMatchingReplayRequest: boolean,
): ProductTourRunState {
    const startsAutomatically =
        !hasMatchingReplayRequest && enabled && startEligible && tour.steps.length > 0 && !hasSeenProductTour(tour);
    return {
        tourId: tour.id,
        phase: startsAutomatically ? (tour.intro ? 'intro' : 'steps') : 'idle',
        runMode: startsAutomatically ? 'automatic' : null,
    };
}

export function useProductTour(
    tourId: ProductTourId,
    enabled: boolean,
    startEligible: boolean = enabled,
): ProductTourState {
    const tour = PRODUCT_TOURS[tourId];
    const replayRequest = productTourReplayRequest.value;
    const [run, setRun] = useState<ProductTourRunState>(() =>
        getInitialRunState(tour, enabled, startEligible, replayRequest?.tourId === tourId),
    );
    const [currentIndex, setCurrentIndex] = useState(0);
    const totalSteps = tour.steps.length;
    const active = run.tourId === tourId && run.phase !== 'idle';
    const isIntro = active && run.phase === 'intro';

    useEffect(() => {
        if (run.tourId !== tourId) {
            setCurrentIndex(0);
            setRun({ tourId, phase: 'idle', runMode: null });
            return;
        }
        if (!enabled) {
            if (run.phase !== 'idle' || run.runMode !== null) {
                setRun({ tourId, phase: 'idle', runMode: null });
            }
            return;
        }
        if (run.phase !== 'idle' || !startEligible || totalSteps === 0) return;

        if (replayRequest?.tourId === tourId) {
            const runMode: ProductTourRunMode = hasSeenProductTour(tour) ? 'replay' : 'automatic';
            setCurrentIndex(0);
            setRun({ tourId, phase: tour.intro ? 'intro' : 'steps', runMode });
            consumeProductTourReplayRequest(replayRequest);
            return;
        }

        if (hasSeenProductTour(tour)) return;
        setCurrentIndex(0);
        setRun({ tourId, phase: tour.intro ? 'intro' : 'steps', runMode: 'automatic' });
    }, [enabled, replayRequest, run.phase, run.runMode, run.tourId, startEligible, totalSteps, tour, tourId]);

    const next = useCallback(() => {
        setCurrentIndex((index) => {
            const nextIndex = index + 1;
            if (nextIndex >= totalSteps) {
                if (run.runMode === 'automatic') markProductTourSeen(tour);
                setRun({ tourId, phase: 'idle', runMode: null });
                return index;
            }
            return nextIndex;
        });
    }, [run.runMode, totalSteps, tour, tourId]);

    const back = useCallback(() => {
        setCurrentIndex((index) => Math.max(0, index - 1));
    }, []);

    const skip = useCallback(() => {
        if (run.runMode === 'automatic') markProductTourSeen(tour);
        setRun({ tourId, phase: 'idle', runMode: null });
    }, [run.runMode, tour, tourId]);

    const skipMissingTarget = useCallback(() => {
        setCurrentIndex((index) => {
            const nextIndex = index + 1;
            if (nextIndex >= totalSteps) {
                if (run.runMode === 'automatic') markProductTourSeen(tour);
                setRun({ tourId, phase: 'idle', runMode: null });
                return index;
            }
            return nextIndex;
        });
    }, [run.runMode, totalSteps, tour, tourId]);

    const completeIntro = useCallback(() => {
        setRun((current) => ({ ...current, phase: 'steps' }));
    }, []);

    return useMemo(
        () => ({
            active,
            isIntro,
            currentStep: active && run.phase === 'steps' ? (tour.steps[currentIndex] ?? null) : null,
            currentIndex,
            totalSteps,
            introTitleKey: tour.intro?.titleKey ?? null,
            introBodyKey: tour.intro?.bodyKey ?? null,
            runMode: active ? run.runMode : null,
            next,
            back,
            skip,
            skipMissingTarget,
            completeIntro,
        }),
        [
            active,
            back,
            currentIndex,
            isIntro,
            next,
            run.phase,
            run.runMode,
            skip,
            skipMissingTarget,
            completeIntro,
            totalSteps,
            tour.intro,
            tour.steps,
        ],
    );
}
