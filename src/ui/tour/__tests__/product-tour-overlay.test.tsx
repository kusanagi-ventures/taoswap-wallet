// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductTourOverlay } from '../ProductTourOverlay';
import type { ProductTourStep } from '../tourTypes';
import {
    TOUR_EXIT_MS,
    TOUR_INTRO_EXIT_MS,
    TOUR_TARGET_LOOKUP_INTERVAL_MS,
    TOUR_TARGET_LOOKUP_RETRY_MS,
} from '../tourTiming';
import { TOUR_TARGETS } from '../tourTargets';

const BASE_STEP: ProductTourStep = {
    id: 'create-wallet',
    targetId: TOUR_TARGETS.firstLaunch.createWallet,
    titleKey: 'firstLaunch.create.title',
    bodyKey: 'firstLaunch.create.body',
    preferredPlacement: 'bottom',
};

function renderOverlay(step: ProductTourStep = BASE_STEP, onMissingTarget = vi.fn()) {
    return render(
        <ProductTourOverlay
            step={step}
            title="Create your account"
            body="Generate a new account."
            isIntro={false}
            introLogoSrc="/mock-icon.png"
            introLogoAlt="Taoswap Wallet"
            currentIndex={0}
            totalSteps={3}
            skipLabel="Skip"
            startLabel="Get Started"
            backLabel="Back"
            nextLabel="Next"
            doneLabel="Done"
            onBack={vi.fn()}
            onNext={vi.fn()}
            onSkip={vi.fn()}
            onMissingTarget={onMissingTarget}
            onIntroDone={vi.fn()}
        />,
    );
}

afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('ProductTourOverlay', () => {
    it('positions the spotlight and popover around the target', async () => {
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        document.body.append(target);
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: 170,
                    x: 40,
                    y: 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );

        const { container } = renderOverlay();

        await waitFor(() => {
            expect(container.querySelector('.product-tour__spotlight')).toBeTruthy();
        });
        expect(container.querySelector('.product-tour__focus-frame')).toBeTruthy();
        expect(container.querySelector('.product-tour__popover')?.getAttribute('style')).toContain('top:');
        expect(container.querySelector('.product-tour__arrow')).toBeNull();
    });

    it('renders a partially overflowing target without scrolling or reporting it missing', async () => {
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        const scrollIntoView = vi.fn();
        target.scrollIntoView = scrollIntoView;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: -20,
                    left: -10,
                    width: window.innerWidth + 20,
                    height: 80,
                    right: window.innerWidth + 10,
                    bottom: 60,
                    x: -10,
                    y: -20,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);
        const onMissingTarget = vi.fn();

        const view = renderOverlay(BASE_STEP, onMissingTarget);

        await waitFor(() => expect(view.getByRole('button', { name: 'Next' })).toBeTruthy());
        expect(view.getByRole('dialog', { name: 'Create your account' })).toBeTruthy();
        expect(scrollIntoView).not.toHaveBeenCalled();
        expect(onMissingTarget).not.toHaveBeenCalled();
    });

    it('waits for a target that appears during screen transition', async () => {
        vi.useFakeTimers();
        const onMissingTarget = vi.fn();
        const { container } = renderOverlay(BASE_STEP, onMissingTarget);

        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: 170,
                    x: 40,
                    y: 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(TOUR_TARGET_LOOKUP_INTERVAL_MS);
        });

        expect(container.querySelector('.product-tour__spotlight')).toBeTruthy();
        expect(onMissingTarget).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    it('reports missing targets after the lookup retry window', async () => {
        vi.useFakeTimers();
        const onMissingTarget = vi.fn();

        renderOverlay(BASE_STEP, onMissingTarget);

        expect(onMissingTarget).not.toHaveBeenCalled();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(TOUR_TARGET_LOOKUP_RETRY_MS + TOUR_TARGET_LOOKUP_INTERVAL_MS);
        });

        expect(onMissingTarget).toHaveBeenCalled();
        vi.useRealTimers();
    });

    it('scrolls an off-screen target and remeasures it on the next frame', async () => {
        let frameCallback: FrameRequestCallback | undefined;
        vi.stubGlobal(
            'requestAnimationFrame',
            vi.fn((callback: FrameRequestCallback) => {
                frameCallback = callback;
                return 1;
            }),
        );
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        const scrollIntoView = vi.fn();
        target.scrollIntoView = scrollIntoView;
        let offscreen = true;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: offscreen ? window.innerHeight + 20 : 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: offscreen ? window.innerHeight + 70 : 170,
                    x: 40,
                    y: offscreen ? window.innerHeight + 20 : 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);
        const onMissingTarget = vi.fn();

        const view = renderOverlay(BASE_STEP, onMissingTarget);

        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
        expect(view.queryByRole('button', { name: 'Next' })).toBeNull();
        expect(frameCallback).toBeTypeOf('function');

        offscreen = false;
        act(() => frameCallback!(0));

        await waitFor(() => expect(view.getByRole('button', { name: 'Next' })).toBeTruthy());
        expect(view.getByRole('dialog', { name: 'Create your account' })).toBeTruthy();
        expect(target.getBoundingClientRect).toHaveBeenCalledTimes(3);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
        expect(onMissingTarget).not.toHaveBeenCalled();
    });

    it('bounds frame-based off-screen remeasurements and reports the missing target', () => {
        const queuedFrames: FrameRequestCallback[] = [];
        const requestFrame = vi.fn((callback: FrameRequestCallback) => {
            queuedFrames.push(callback);
            return queuedFrames.length;
        });
        vi.stubGlobal('requestAnimationFrame', requestFrame);
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        const scrollIntoView = vi.fn();
        target.scrollIntoView = scrollIntoView;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: window.innerHeight + 20,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: window.innerHeight + 70,
                    x: 40,
                    y: window.innerHeight + 20,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);
        const onMissingTarget = vi.fn();

        renderOverlay(BASE_STEP, onMissingTarget);

        let executedFrames = 0;
        while (queuedFrames.length > 0 && executedFrames < 20) {
            const callback = queuedFrames.shift()!;
            act(() => callback(executedFrames));
            executedFrames += 1;
        }

        const expectedFrames = Math.ceil(TOUR_TARGET_LOOKUP_RETRY_MS / TOUR_TARGET_LOOKUP_INTERVAL_MS);
        expect(executedFrames).toBe(expectedFrames);
        expect(requestFrame).toHaveBeenCalledTimes(expectedFrames);
        expect(scrollIntoView).toHaveBeenCalledTimes(expectedFrames + 1);
        expect(queuedFrames).toHaveLength(0);
        expect(onMissingTarget).toHaveBeenCalledTimes(1);
    });

    it('renders the intro scene without measuring a target', () => {
        const onMissingTarget = vi.fn();
        const { container } = render(
            <ProductTourOverlay
                step={null}
                title="Welcome to Taoswap Wallet"
                body="Set up your wallet."
                isIntro={true}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={0}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={vi.fn()}
                onSkip={vi.fn()}
                onMissingTarget={onMissingTarget}
                onIntroDone={vi.fn()}
            />,
        );

        expect(container.querySelector('.product-tour__intro')).toBeTruthy();
        expect(container.querySelector('.product-tour__spotlight')).toBeNull();
        expect(container.querySelector('.product-tour__focus-frame')).toBeNull();
        expect(container.textContent).toContain('Welcome to Taoswap Wallet');
        expect(container.textContent).toContain('Get Started');
        expect(onMissingTarget).not.toHaveBeenCalled();
    });

    it('leaves the intro through the intro action button', () => {
        vi.useFakeTimers();
        const onIntroDone = vi.fn();
        const { getByText } = render(
            <ProductTourOverlay
                step={null}
                title="Welcome to Taoswap Wallet"
                body="Set up your wallet."
                isIntro={true}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={0}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={vi.fn()}
                onSkip={vi.fn()}
                onMissingTarget={vi.fn()}
                onIntroDone={onIntroDone}
            />,
        );

        fireEvent.click(getByText('Get Started'));
        expect(onIntroDone).not.toHaveBeenCalled();
        vi.advanceTimersByTime(TOUR_INTRO_EXIT_MS);
        expect(onIntroDone).toHaveBeenCalled();
        vi.useRealTimers();
    });

    it('clears the intro exit timer when unmounted', () => {
        vi.useFakeTimers();
        const onIntroDone = vi.fn();
        const { getByText, unmount } = render(
            <ProductTourOverlay
                step={null}
                title="Welcome to Taoswap Wallet"
                body="Set up your wallet."
                isIntro={true}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={0}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={vi.fn()}
                onSkip={vi.fn()}
                onMissingTarget={vi.fn()}
                onIntroDone={onIntroDone}
            />,
        );

        fireEvent.click(getByText('Get Started'));
        unmount();
        vi.advanceTimersByTime(TOUR_INTRO_EXIT_MS);

        expect(onIntroDone).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    it('advances through the primary action button', () => {
        const onNext = vi.fn();
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: 170,
                    x: 40,
                    y: 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);

        const { getByText } = render(
            <ProductTourOverlay
                step={BASE_STEP}
                title="Create your account"
                body="Generate a new account."
                isIntro={false}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={0}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={onNext}
                onSkip={vi.fn()}
                onMissingTarget={vi.fn()}
                onIntroDone={vi.fn()}
            />,
        );

        fireEvent.click(getByText('Next'));

        expect(onNext).toHaveBeenCalled();
    });

    it('exits gently before skipping the tour', () => {
        vi.useFakeTimers();
        const onSkip = vi.fn();
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: 170,
                    x: 40,
                    y: 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);

        const { container, getByText } = render(
            <ProductTourOverlay
                step={BASE_STEP}
                title="Create your account"
                body="Generate a new account."
                isIntro={false}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={0}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={vi.fn()}
                onSkip={onSkip}
                onMissingTarget={vi.fn()}
                onIntroDone={vi.fn()}
            />,
        );

        fireEvent.click(getByText('Skip'));

        expect(container.querySelector('.product-tour')?.className).toContain('product-tour--exiting');
        expect(onSkip).not.toHaveBeenCalled();
        vi.advanceTimersByTime(TOUR_EXIT_MS);
        expect(onSkip).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });

    it('exits gently before completing the final step', () => {
        vi.useFakeTimers();
        const onNext = vi.fn();
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: 170,
                    x: 40,
                    y: 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);

        const { container, getByText } = render(
            <ProductTourOverlay
                step={BASE_STEP}
                title="Create your account"
                body="Generate a new account."
                isIntro={false}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={2}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={onNext}
                onSkip={vi.fn()}
                onMissingTarget={vi.fn()}
                onIntroDone={vi.fn()}
            />,
        );

        fireEvent.click(getByText('Done'));

        expect(container.querySelector('.product-tour')?.className).toContain('product-tour--exiting');
        expect(onNext).not.toHaveBeenCalled();
        vi.advanceTimersByTime(TOUR_EXIT_MS);
        expect(onNext).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });

    it('keeps keyboard tab focus inside the step dialog', async () => {
        const target = document.createElement('button');
        target.dataset.tourId = BASE_STEP.targetId;
        target.getBoundingClientRect = vi.fn(
            () =>
                ({
                    top: 120,
                    left: 40,
                    width: 300,
                    height: 50,
                    right: 340,
                    bottom: 170,
                    x: 40,
                    y: 120,
                    toJSON: () => undefined,
                }) as DOMRect,
        );
        document.body.append(target);

        const { container, getByText } = render(
            <ProductTourOverlay
                step={BASE_STEP}
                title="Create your account"
                body="Generate a new account."
                isIntro={false}
                introLogoSrc="/mock-icon.png"
                introLogoAlt="Taoswap Wallet"
                currentIndex={1}
                totalSteps={3}
                skipLabel="Skip"
                startLabel="Get Started"
                backLabel="Back"
                nextLabel="Next"
                doneLabel="Done"
                onBack={vi.fn()}
                onNext={vi.fn()}
                onSkip={vi.fn()}
                onMissingTarget={vi.fn()}
                onIntroDone={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('.product-tour__popover')).toBeTruthy();
        });

        const dialog = container.querySelector<HTMLElement>('.product-tour');
        const skip = getByText('Skip') as HTMLButtonElement;
        const next = getByText('Next') as HTMLButtonElement;

        next.focus();
        fireEvent.keyDown(dialog!, { key: 'Tab' });
        expect(document.activeElement).toBe(skip);

        skip.focus();
        fireEvent.keyDown(dialog!, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(next);
    });
});
