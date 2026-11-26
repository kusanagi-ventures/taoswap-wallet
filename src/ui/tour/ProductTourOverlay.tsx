/**
 * Product tour overlay.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ProductTourStep, ProductTourRect } from './tourTypes';
import { calculateTourPlacement } from './calculateTourPlacement';
import { keepFocusInside } from '../lib/focusTrap';
import {
    TOUR_EXIT_MS,
    TOUR_INTRO_EXIT_MS,
    TOUR_TARGET_LOOKUP_INTERVAL_MS,
    TOUR_TARGET_LOOKUP_RETRY_MS,
} from './tourTiming';
import { Button } from '../components/ui';

const TARGET_PADDING = 6;
const DEFAULT_POPOVER_WIDTH = 280;
const DEFAULT_POPOVER_HEIGHT = 178;
const SCROLL_LISTENER_OPTIONS = { capture: true, passive: true } as const;
const TOUR_TARGET_LOOKUP_ATTEMPTS = Math.ceil(TOUR_TARGET_LOOKUP_RETRY_MS / TOUR_TARGET_LOOKUP_INTERVAL_MS);

interface ProductTourOverlayProps {
    step: ProductTourStep | null;
    title: string;
    body: string;
    isIntro: boolean;
    introLogoSrc: string;
    introLogoAlt: string;
    currentIndex: number;
    totalSteps: number;
    skipLabel: string;
    startLabel: string;
    backLabel: string;
    nextLabel: string;
    doneLabel: string;
    onBack: () => void;
    onNext: () => void;
    onSkip: () => void;
    onMissingTarget: () => void;
    onIntroDone: () => void;
}

interface OverlayGeometry {
    target: ProductTourRect;
    popover: ProductTourRect;
}

function getTargetRect(target: HTMLElement): ProductTourRect | null {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
        top: rect.top - TARGET_PADDING,
        left: rect.left - TARGET_PADDING,
        width: rect.width + TARGET_PADDING * 2,
        height: rect.height + TARGET_PADDING * 2,
    };
}

function isTargetOutsideViewport(target: HTMLElement): boolean {
    const rect = target.getBoundingClientRect();
    return rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth;
}

export function ProductTourOverlay({
    step,
    title,
    body,
    isIntro,
    introLogoSrc,
    introLogoAlt,
    currentIndex,
    totalSteps,
    skipLabel,
    startLabel,
    backLabel,
    nextLabel,
    doneLabel,
    onBack,
    onNext,
    onSkip,
    onMissingTarget,
    onIntroDone,
}: ProductTourOverlayProps) {
    const overlayRef = useRef<HTMLDivElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const introRef = useRef<HTMLDivElement>(null);
    const exitTimerRef = useRef<number | null>(null);
    const introTimerRef = useRef<number | null>(null);
    const previouslyFocusedRef = useRef<HTMLElement | null>(null);
    const [geometry, setGeometry] = useState<OverlayGeometry | null>(null);
    const [introExiting, setIntroExiting] = useState(false);
    const [tourExiting, setTourExiting] = useState(false);
    const isLastStep = currentIndex === totalSteps - 1;
    const contentKey = isIntro ? 'intro' : step?.id;

    const finishAfterExit = useCallback(
        (finish: () => void) => {
            if (tourExiting || exitTimerRef.current !== null) return;
            setTourExiting(true);
            exitTimerRef.current = window.setTimeout(finish, TOUR_EXIT_MS);
        },
        [tourExiting],
    );

    const handleSkip = useCallback(() => {
        finishAfterExit(onSkip);
    }, [finishAfterExit, onSkip]);

    const handleNext = useCallback(() => {
        if (!isLastStep) {
            onNext();
            return;
        }
        finishAfterExit(onNext);
    }, [finishAfterExit, isLastStep, onNext]);

    useLayoutEffect(() => {
        if (!step || isIntro) {
            setGeometry(null);
            return undefined;
        }

        let retryTimer: number | null = null;
        let measurementFrame: number | null = null;
        let remainingLookupAttempts = TOUR_TARGET_LOOKUP_ATTEMPTS;

        const clearRetryTimer = () => {
            if (retryTimer === null) return;
            window.clearTimeout(retryTimer);
            retryTimer = null;
        };

        const clearMeasurementFrame = () => {
            if (measurementFrame === null) return;
            window.cancelAnimationFrame(measurementFrame);
            measurementFrame = null;
        };

        const measure = () => {
            clearRetryTimer();
            clearMeasurementFrame();
            const targetElement = document.querySelector<HTMLElement>(`[data-tour-id="${step.targetId}"]`);
            if (targetElement && isTargetOutsideViewport(targetElement)) {
                targetElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                setGeometry(null);
                if (remainingLookupAttempts <= 0) {
                    onMissingTarget();
                    return;
                }
                remainingLookupAttempts -= 1;
                measurementFrame = window.requestAnimationFrame(() => {
                    measurementFrame = null;
                    measure();
                });
                return;
            }
            const target = targetElement ? getTargetRect(targetElement) : null;
            if (!target) {
                setGeometry(null);
                if (remainingLookupAttempts <= 0) {
                    onMissingTarget();
                    return;
                }
                remainingLookupAttempts -= 1;
                retryTimer = window.setTimeout(measure, TOUR_TARGET_LOOKUP_INTERVAL_MS);
                return;
            }
            remainingLookupAttempts = TOUR_TARGET_LOOKUP_ATTEMPTS;
            const popoverRect = popoverRef.current?.getBoundingClientRect();
            const popoverSize = {
                width: popoverRect?.width || DEFAULT_POPOVER_WIDTH,
                height: popoverRect?.height || DEFAULT_POPOVER_HEIGHT,
            };
            const popover = calculateTourPlacement({
                targetRect: target,
                popoverRect: popoverSize,
                viewport: { width: window.innerWidth, height: window.innerHeight },
                preferredPlacement: step.preferredPlacement,
            });
            setGeometry({
                target,
                popover: {
                    ...popover,
                    width: popoverSize.width,
                    height: popoverSize.height,
                },
            });
        };

        measure();
        window.addEventListener('resize', measure);
        window.addEventListener('scroll', measure, SCROLL_LISTENER_OPTIONS);
        return () => {
            clearRetryTimer();
            clearMeasurementFrame();
            window.removeEventListener('resize', measure);
            window.removeEventListener('scroll', measure, SCROLL_LISTENER_OPTIONS);
        };
    }, [isIntro, onMissingTarget, step]);

    const handleKeyDown = useCallback(
        (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                handleSkip();
                return;
            }
            if (event.key === 'Tab') {
                keepFocusInside(overlayRef.current, event);
            }
        },
        [handleSkip],
    );

    useEffect(() => {
        const active = document.activeElement;
        previouslyFocusedRef.current = active instanceof HTMLElement ? active : null;
        return () => {
            if (introTimerRef.current !== null) {
                window.clearTimeout(introTimerRef.current);
            }
            if (exitTimerRef.current !== null) {
                window.clearTimeout(exitTimerRef.current);
            }
            previouslyFocusedRef.current?.focus({ preventScroll: true });
            previouslyFocusedRef.current = null;
        };
    }, []);

    useEffect(() => {
        if (isIntro) {
            introRef.current?.focus({ preventScroll: true });
            return;
        }
        popoverRef.current?.focus({ preventScroll: true });
    }, [contentKey, isIntro]);

    useEffect(() => {
        if (!isIntro) {
            setIntroExiting(false);
        }
    }, [isIntro]);

    const handleIntroDone = useCallback(() => {
        if (introExiting || introTimerRef.current !== null) return;
        setIntroExiting(true);
        introTimerRef.current = window.setTimeout(onIntroDone, TOUR_INTRO_EXIT_MS);
    }, [introExiting, onIntroDone]);

    return (
        <div
            ref={overlayRef}
            class={`product-tour${isIntro ? ' product-tour--intro' : ' product-tour--steps'}${introExiting ? ' product-tour--intro-exiting' : ''}${tourExiting ? ' product-tour--exiting' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-tour-title"
            aria-describedby="product-tour-body"
            tabIndex={-1}
            onKeyDown={handleKeyDown}
        >
            <div class="product-tour__scrim" />
            {geometry && (
                <div
                    class="product-tour__spotlight"
                    style={{
                        top: `${geometry.target.top}px`,
                        left: `${geometry.target.left}px`,
                        width: `${geometry.target.width}px`,
                        height: `${geometry.target.height}px`,
                    }}
                />
            )}
            {geometry && (
                <div
                    class="product-tour__focus-frame"
                    aria-hidden="true"
                    style={{
                        top: `${geometry.target.top}px`,
                        left: `${geometry.target.left}px`,
                        width: `${geometry.target.width}px`,
                        height: `${geometry.target.height}px`,
                    }}
                />
            )}
            {isIntro ? (
                <div ref={introRef} class="product-tour__intro" tabIndex={-1}>
                    <div class="product-tour__intro-glow" aria-hidden="true" />
                    <img
                        src={introLogoSrc}
                        alt={introLogoAlt}
                        width={72}
                        height={72}
                        class="product-tour__intro-logo"
                    />
                    <div key={contentKey} class="product-tour__content product-tour__content--intro">
                        <div id="product-tour-title" class="product-tour__intro-title">
                            {title}
                        </div>
                        <div id="product-tour-body" class="product-tour__intro-body">
                            {body}
                        </div>
                        <Button class="product-tour__intro-cta" onClick={handleIntroDone}>
                            {startLabel}
                        </Button>
                    </div>
                </div>
            ) : (
                <div
                    ref={popoverRef}
                    class="product-tour__popover"
                    tabIndex={-1}
                    style={
                        geometry
                            ? {
                                  top: `${geometry.popover.top}px`,
                                  left: `${geometry.popover.left}px`,
                              }
                            : { visibility: 'hidden' }
                    }
                >
                    <div key={contentKey} class="product-tour__content product-tour__content--step">
                        <div class="product-tour__meta">
                            <span>{`${currentIndex + 1} / ${totalSteps}`}</span>
                            <div class="product-tour__dots" aria-hidden="true">
                                {Array.from({ length: totalSteps }).map((_, index) => (
                                    <span
                                        key={index}
                                        class={`product-tour__dot${index === currentIndex ? ' product-tour__dot--active' : ''}`}
                                    />
                                ))}
                            </div>
                        </div>
                        <div id="product-tour-title" class="product-tour__title">
                            {title}
                        </div>
                        <div id="product-tour-body" class="product-tour__body">
                            {body}
                        </div>
                        <div class="product-tour__actions">
                            <Button variant="secondary" disabled={tourExiting} onClick={handleSkip}>
                                {skipLabel}
                            </Button>
                            <div class="product-tour__nav">
                                {currentIndex > 0 && (
                                    <Button variant="secondary" disabled={tourExiting} onClick={onBack}>
                                        {backLabel}
                                    </Button>
                                )}
                                <Button disabled={tourExiting} onClick={handleNext}>
                                    {isLastStep ? doneLabel : nextLabel}
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
