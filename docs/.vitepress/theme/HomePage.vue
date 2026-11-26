<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { trackChromeInstallClick } from '../analytics';
import { homepageDocumentationGroups } from '../documentation';
import {
    carouselPolicy,
    carouselSlides,
    decodeCarouselImage,
    getActiveMediaIndex,
    getHighPreloadSlideIndices,
    getRenderedImageIds,
    positiveModulo,
    selectCarouselImageVariant,
} from './carousel/runtime';

const storeUrl = import.meta.env.VITE_DOCS_EXTENSION_STORE_URL?.trim() || '';

const rotationAngle = ref(0);
const activeIndex = ref(0);
const isDragging = ref(false);
const reducedMotion = ref(false);
const mediaTick = ref(0);
const decodedAssetIds = ref(new Set());
const highReadyAssetIds = ref(new Set());
const highFailedAssetIds = ref(new Set());
const highLoadingAssetIds = new Set();
let animationFrame;
let mediaInterval;
let lastFrameTime = 0;
let lastPointerX = 0;
let lastPointerTime = 0;
let pointerVelocity = 0;
let inertiaActive = false;
let resumeAutoplayAt = 0;
let isMounted = false;

const slideStep = 360 / carouselSlides.length;
const autoplayVelocity = -8;
const dragSensitivity = 0.22;
const activeSlide = computed(() => carouselSlides[activeIndex.value]);
const carouselStyle = computed(() => ({
    transform: `rotateX(-10deg) rotateY(${rotationAngle.value}deg)`,
}));

function addToReactiveSet(target, value) {
    if (target.value.has(value)) return;
    target.value = new Set(target.value).add(value);
}

function removeFromReactiveSet(target, value) {
    if (!target.value.has(value)) return;
    const nextValues = new Set(target.value);
    nextValues.delete(value);
    target.value = nextValues;
}

function isActiveFirstAsset(assetId) {
    return activeSlide.value.images[0].id === assetId;
}

function preloadHighAsset(asset) {
    if (
        highReadyAssetIds.value.has(asset.id) ||
        highFailedAssetIds.value.has(asset.id) ||
        highLoadingAssetIds.has(asset.id)
    ) {
        return;
    }

    highLoadingAssetIds.add(asset.id);
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'low';
    image.src = asset.high.src;
    decodeCarouselImage(
        image,
        () => handleHighDecode(asset.id),
        () => handleHighFailure(asset.id),
    );
}

function preloadActiveContext() {
    const activeSlideValue = activeSlide.value;
    for (const asset of activeSlideValue.images) preloadHighAsset(asset);

    const adjacentIndices = getHighPreloadSlideIndices(
        activeIndex.value,
        carouselSlides.length,
        carouselPolicy.adjacentHighPreloadRadius,
    );
    for (const index of adjacentIndices) preloadHighAsset(carouselSlides[index].images[0]);
}

function ensureActiveHigh() {
    const firstAsset = activeSlide.value.images[0];
    if (highReadyAssetIds.value.has(firstAsset.id)) {
        preloadActiveContext();
        return;
    }
    preloadHighAsset(firstAsset);
}

function handleHighDecode(assetId) {
    highLoadingAssetIds.delete(assetId);
    removeFromReactiveSet(highFailedAssetIds, assetId);
    addToReactiveSet(highReadyAssetIds, assetId);
    addToReactiveSet(decodedAssetIds, assetId);
    if (isMounted && isActiveFirstAsset(assetId)) preloadActiveContext();
}

function handleHighFailure(assetId) {
    highLoadingAssetIds.delete(assetId);
    addToReactiveSet(highFailedAssetIds, assetId);
}

function handleRenderedImageLoad(event, asset, variantName) {
    const image = event.currentTarget;
    decodeCarouselImage(
        image,
        () => {
            addToReactiveSet(decodedAssetIds, asset.id);
            if (variantName === 'high') handleHighDecode(asset.id);
        },
        () => {
            if (variantName === 'high') handleHighFailure(asset.id);
        },
    );
}

function handleRenderedImageError(asset, variantName) {
    if (variantName === 'high') handleHighFailure(asset.id);
}

function getRenderedImages(slide, slideIndex) {
    return getRenderedImageIds(slide.images, slideIndex === activeIndex.value);
}

function getImageVariantName(asset, slideIndex) {
    const isInitialActiveAsset =
        activeIndex.value === 0 && slideIndex === 0 && carouselSlides[0].images[0].id === asset.id;
    return selectCarouselImageVariant({
        isActive: slideIndex === activeIndex.value,
        isInitialActive: isInitialActiveAsset,
        isHighReady: highReadyAssetIds.value.has(asset.id),
        isHighFailed: highFailedAssetIds.value.has(asset.id),
    });
}

function getImageVariant(asset, slideIndex) {
    return asset[getImageVariantName(asset, slideIndex)];
}

function isVisibleImage(slide, slideIndex, imageIndex) {
    if (slideIndex !== activeIndex.value) return imageIndex === 0;
    return imageIndex === activeMediaIndex(slide);
}

function updateActiveSlide() {
    const nextActiveIndex = positiveModulo(Math.round(-rotationAngle.value / slideStep), carouselSlides.length);
    if (nextActiveIndex === activeIndex.value) return;
    activeIndex.value = nextActiveIndex;
    if (isMounted) ensureActiveHigh();
}

function animateCarousel(now) {
    if (!lastFrameTime) lastFrameTime = now;
    const deltaSeconds = Math.min((now - lastFrameTime) / 1000, 0.05);
    lastFrameTime = now;

    if (!reducedMotion.value && !isDragging.value) {
        if (inertiaActive) {
            rotationAngle.value += pointerVelocity * deltaSeconds;
            pointerVelocity *= Math.exp(-deltaSeconds * 2.4);

            if (Math.abs(pointerVelocity) < 1.2) {
                inertiaActive = false;
                pointerVelocity = 0;
                resumeAutoplayAt = now + 500;
            }
        } else if (now >= resumeAutoplayAt) {
            rotationAngle.value += autoplayVelocity * deltaSeconds;
        }
    }

    updateActiveSlide();
    animationFrame = window.requestAnimationFrame(animateCarousel);
}

function nextSlide() {
    inertiaActive = true;
    pointerVelocity = -120;
}

function previousSlide() {
    inertiaActive = true;
    pointerVelocity = 120;
}

function goToSlide(index) {
    rotationAngle.value = -index * slideStep;
    inertiaActive = false;
    pointerVelocity = 0;
    resumeAutoplayAt = performance.now() + 900;
    mediaTick.value = 0;
    updateActiveSlide();
}

function startMediaRotation() {
    if (mediaInterval) window.clearInterval(mediaInterval);
    if (reducedMotion.value) return;

    mediaInterval = window.setInterval(() => {
        const slide = activeSlide.value;
        if (slide.images.length <= 1) return;
        const nextMediaIndex = positiveModulo(activeMediaIndex(slide) + 1, slide.images.length);
        if (!decodedAssetIds.value.has(slide.images[nextMediaIndex].id)) return;
        mediaTick.value += 1;
    }, carouselPolicy.mediaRotationIntervalMs);
}

function activeMediaIndex(slide) {
    const desiredIndex = getActiveMediaIndex(mediaTick.value, slide.images.length, reducedMotion.value);
    if (desiredIndex === 0 || decodedAssetIds.value.has(slide.images[desiredIndex].id)) return desiredIndex;
    return 0;
}

function handlePointerDown(event) {
    isDragging.value = true;
    inertiaActive = false;
    pointerVelocity = 0;
    lastPointerX = event.clientX;
    lastPointerTime = performance.now();
    event.currentTarget.setPointerCapture?.(event.pointerId);
}

function handlePointerMove(event) {
    if (!isDragging.value) return;

    const now = performance.now();
    const deltaX = event.clientX - lastPointerX;
    const deltaTime = Math.max((now - lastPointerTime) / 1000, 0.016);
    const deltaAngle = deltaX * dragSensitivity;

    rotationAngle.value += deltaAngle;
    pointerVelocity = deltaAngle / deltaTime;
    lastPointerX = event.clientX;
    lastPointerTime = now;
    updateActiveSlide();
}

function finishDrag(event) {
    if (!isDragging.value) return;
    isDragging.value = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);

    if (Math.abs(pointerVelocity) > 4) {
        inertiaActive = true;
    } else {
        resumeAutoplayAt = performance.now() + 600;
    }
}

onMounted(() => {
    reducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    isMounted = true;
    updateActiveSlide();
    ensureActiveHigh();
    animationFrame = window.requestAnimationFrame(animateCarousel);
    startMediaRotation();
});

onBeforeUnmount(() => {
    isMounted = false;
    if (animationFrame) window.cancelAnimationFrame(animationFrame);
    if (mediaInterval) window.clearInterval(mediaInterval);
});
</script>

<template>
    <main class="home-page">
        <section class="hero" aria-labelledby="home-title">
            <div class="hero-shell">
                <div class="hero-body">
                    <div class="hero-copy">
                        <h1 id="home-title" aria-label="TAOApp Wallet browser extension">
                            <span aria-hidden="true">TAOApp Wallet</span>
                            <span aria-hidden="true">browser extension</span>
                        </h1>
                        <p class="hero-lede">A browser wallet built for every Bittensor user</p>

                        <div class="hero-actions">
                            <a
                                :href="storeUrl || '/onboarding-and-access'"
                                :target="storeUrl ? '_blank' : undefined"
                                rel="noopener"
                                class="hero-install-cta"
                                @click="storeUrl && trackChromeInstallClick()"
                            >
                                <span class="hero-install-copy">
                                    <strong>{{
                                        storeUrl ? 'Add TAOApp Wallet to Chrome' : 'Get started with TAOApp Wallet'
                                    }}</strong>
                                    <small>Open-source browser extension</small>
                                </span>
                                <img
                                    v-if="storeUrl"
                                    src="/google-web-store-colored-background.png"
                                    alt=""
                                    width="340"
                                    height="96"
                                    class="hero-install-badge hero-install-badge--glass"
                                />
                                <img
                                    v-if="storeUrl"
                                    src="/google-web-store.png"
                                    alt=""
                                    width="496"
                                    height="150"
                                    class="hero-install-badge hero-install-badge--pearl"
                                />
                            </a>
                        </div>

                        <ul class="hero-capabilities" aria-label="Supported wallet workflows">
                            <li><a href="/accounts/software">Standard accounts</a></li>
                            <li>
                                <a href="/accounts/proxy">Proxy</a> and
                                <a href="/accounts/pure-proxy">Pure proxy</a>
                            </li>
                            <li class="capability--multisig"><a href="/accounts/multisig">Multisig</a></li>
                            <li class="capability--ledger"><a href="/accounts/ledger">Ledger</a></li>
                            <li class="capability--vault">
                                <a href="/accounts/polkadot-vault">Polkadot Vault accounts</a>
                            </li>
                            <li><a href="/sites-and-permissions">dApp approvals</a></li>
                        </ul>

                        <p class="hero-availability">
                            Available for Chrome, Brave, and Edge. Popup and
                            <a href="/settings/appearance#choose-side-panel-or-popup">Side Panel</a> modes.
                        </p>

                        <a
                            href="https://www.youtube.com/playlist?list=PLbBpBOJcqfm4"
                            target="_blank"
                            rel="noopener"
                            class="button button--ghost hero-video-link"
                        >
                            <img src="/youtube.svg" alt="" width="20" height="20" class="hero-video-icon" />
                            <span>Watch Wallet Video Guides on YouTube ↗</span>
                        </a>
                    </div>

                    <div class="carousel-column">
                        <section
                            class="carousel-stage"
                            aria-label="TAOApp Wallet product preview carousel"
                            @pointerdown="handlePointerDown"
                            @pointermove="handlePointerMove"
                            @pointerup="finishDrag"
                            @pointercancel="finishDrag"
                        >
                            <div class="carousel-floor" aria-hidden="true"></div>
                            <div class="carousel-ring" :class="{ 'is-dragging': isDragging }" :style="carouselStyle">
                                <article
                                    v-for="(slide, index) in carouselSlides"
                                    :key="slide.id"
                                    class="carousel-slide"
                                    :class="{ 'is-active': index === activeIndex }"
                                    :data-accent="slide.accentKey"
                                    :aria-hidden="index === activeIndex ? undefined : 'true'"
                                    :style="{
                                        '--slide-angle': `${index * slideStep}deg`,
                                    }"
                                >
                                    <div class="slide-frame">
                                        <img
                                            v-for="(image, imageIndex) in getRenderedImages(slide, index)"
                                            :key="image.id"
                                            :src="getImageVariant(image, index).src"
                                            :width="getImageVariant(image, index).width"
                                            :height="getImageVariant(image, index).height"
                                            :alt="
                                                isVisibleImage(slide, index, imageIndex) ? `${slide.title} preview` : ''
                                            "
                                            :aria-hidden="isVisibleImage(slide, index, imageIndex) ? undefined : 'true'"
                                            loading="eager"
                                            :fetchpriority="index === activeIndex && imageIndex === 0 ? 'auto' : 'low'"
                                            decoding="async"
                                            class="slide-image"
                                            :class="{ 'is-visible': isVisibleImage(slide, index, imageIndex) }"
                                            draggable="false"
                                            @load="
                                                handleRenderedImageLoad(
                                                    $event,
                                                    image,
                                                    getImageVariantName(image, index),
                                                )
                                            "
                                            @error="handleRenderedImageError(image, getImageVariantName(image, index))"
                                        />
                                    </div>
                                </article>
                            </div>
                        </section>

                        <div class="carousel-meta" :data-accent="activeSlide.accentKey">
                            <div class="carousel-panel">
                                <p>{{ activeSlide.eyebrow }}</p>
                                <h2>{{ activeSlide.title }}</h2>
                                <span>{{ activeSlide.text }}</span>
                            </div>

                            <div class="carousel-controls" aria-label="Carousel controls">
                                <button type="button" aria-label="Previous preview" @click="previousSlide">Prev</button>
                                <div class="carousel-dots">
                                    <button
                                        v-for="(_, index) in carouselSlides"
                                        :key="index"
                                        type="button"
                                        :aria-label="`Show preview ${index + 1}`"
                                        :aria-current="index === activeIndex ? 'true' : undefined"
                                        @click="goToSlide(index)"
                                    ></button>
                                </div>
                                <button type="button" aria-label="Next preview" @click="nextSlide">Next</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>

        <section class="map-section" aria-labelledby="map-title">
            <div class="map-shell">
                <div class="map-intro">
                    <div class="map-copy">
                        <p class="eyebrow">Documentation</p>
                        <h2 id="map-title">Everything you need to use TAOApp Wallet</h2>
                        <p>
                            Set up your wallet, manage accounts, stake, review dApp requests, and understand the
                            security model.
                        </p>
                    </div>
                    <div class="map-actions">
                        <a v-if="storeUrl" :href="storeUrl" target="_blank" rel="noopener" class="store-badge-link">
                            <img
                                src="/google-web-store.png"
                                alt="Available on Chrome Web Store"
                                width="496"
                                height="150"
                            />
                        </a>
                    </div>
                </div>

                <div class="link-matrix">
                    <nav
                        v-for="group in homepageDocumentationGroups"
                        :key="group.text"
                        class="link-column"
                        :aria-label="`${group.text} documentation links`"
                    >
                        <h3>{{ group.text }}</h3>
                        <a v-for="link in group.items" :key="link.link" :href="link.link">
                            <span>{{ link.text }}</span>
                            <span class="link-caret" aria-hidden="true"></span>
                        </a>
                        <a
                            v-if="group.text === 'Wallet guide'"
                            href="https://www.youtube.com/playlist?list=PLbBpBOJcqfm4"
                            target="_blank"
                            rel="noopener"
                        >
                            <span class="link-video-label">
                                <img src="/youtube.svg" alt="" width="18" height="18" />
                                <span>YouTube Video Guides</span>
                            </span>
                            <span class="link-caret" aria-hidden="true"></span>
                        </a>
                    </nav>
                </div>
            </div>
        </section>

        <footer class="footer">
            <img class="footer-logo" src="/logo.svg" alt="TaoApp" width="127" height="32" />
            <nav aria-label="Footer links">
                <a href="/privacy">Privacy</a>
                <a href="/tos">Terms</a>
                <a href="/support">Support</a>
                <a href="/security">Security</a>
            </nav>
        </footer>
    </main>
</template>

<style>
@font-face {
    font-family: 'Geist Sans';
    src: url('/fonts/geist/Geist-Variable.woff2') format('woff2');
    font-style: normal;
    font-weight: 100 600;
    font-display: swap;
}

.home-page {
    --home-ink: #081015;
    --home-muted: #40505c;
    --home-soft: rgba(255, 255, 255, 0.78);
    --home-panel: rgba(255, 255, 255, 0.9);
    --home-border: rgba(8, 16, 21, 0.14);
    --home-cyan: #006f82;
    --home-green: #526b00;
    --home-mint: #087a55;
    --home-violet: #6546c5;
    --home-pink: #b4236a;
    --home-shadow: 0 28px 100px rgba(8, 16, 21, 0.16);
    --hero-cta-ink: #ffffff;
    --hero-cta-muted: #a7b7c2;
    --hero-cta-border: #33414c;
    --hero-cta-background: linear-gradient(135deg, rgba(24, 32, 42, 0.92), rgba(10, 15, 21, 0.96));
    --hero-cta-shadow: inset 0 1px rgba(255, 255, 255, 0.045), 0 12px 32px rgba(0, 0, 0, 0.28);
    --hero-cta-hover-border: color-mix(in srgb, var(--home-cyan), transparent 38%);
    --hero-cta-hover-background: var(--hero-cta-background);
    --hero-cta-hover-shadow:
        inset 0 1px rgba(255, 255, 255, 0.055), 0 0 0 1px color-mix(in srgb, var(--home-cyan), transparent 92%),
        0 16px 38px rgba(0, 0, 0, 0.34);
    --docs-band: #e8efed;
    --docs-surface: rgba(255, 255, 255, 0.72);
    --carousel-panel-surface: #f7f9fa;
    --carousel-control-surface: #f7f9fa;
    --carousel-control-border: #7f8a93;
    --carousel-dot: #7f8a93;
    --accent-cyan-strong: #006f82;
    --accent-cyan-soft: #46e6ff;
    --accent-lime-strong: #526b00;
    --accent-lime-soft: #d8fb66;
    --accent-mint-strong: #087a55;
    --accent-mint-soft: #38f0a4;
    --accent-violet-strong: #6546c5;
    --accent-violet-soft: #9d7dff;
    --accent-amber-strong: #845300;
    --accent-amber-soft: #f6b34a;
    --accent-blue-strong: #1769aa;
    --accent-blue-soft: #54a8ff;
    --home-section-title-size: clamp(24px, 2.2vw, 32px);
    --carousel-depth: clamp(280px, calc(33.65vw - 65px), 432px);
    --carousel-stage-height: min(610px, calc(100dvh - var(--vp-nav-height) - 66px));
    min-height: calc(100dvh - var(--vp-nav-height));
    color: var(--home-ink);
    font-family: 'Geist Sans', var(--vp-font-family-base);
    font-synthesis: none;
    overflow: hidden;
}

.dark .home-page {
    --home-ink: #f4fbff;
    --home-muted: #9cadba;
    --home-soft: rgba(9, 13, 18, 0.62);
    --home-panel: rgba(10, 15, 21, 0.82);
    --home-border: rgba(190, 222, 236, 0.16);
    --home-cyan: #42e7ff;
    --home-green: #d2ff68;
    --home-mint: #38f0a4;
    --home-violet: #a78bfa;
    --home-pink: #ff4ca8;
    --home-shadow: 0 34px 120px rgba(0, 0, 0, 0.58);
    --hero-cta-ink: #081015;
    --hero-cta-muted: #40505c;
    --hero-cta-border: rgba(244, 251, 255, 0.96);
    --hero-cta-background: #f4fbff;
    --hero-cta-shadow: 0 14px 34px rgba(0, 0, 0, 0.36);
    --hero-cta-hover-border: var(--home-cyan);
    --hero-cta-hover-background: #ffffff;
    --hero-cta-hover-shadow:
        0 0 0 2px color-mix(in srgb, var(--home-cyan), transparent 82%), 0 18px 42px rgba(0, 0, 0, 0.4);
    --docs-band: #080b0f;
    --docs-surface: rgba(15, 20, 27, 0.88);
    --carousel-control-surface: var(--home-soft);
    --carousel-control-border: var(--home-border);
    --carousel-dot: color-mix(in srgb, var(--home-muted), transparent 65%);
    --accent-cyan-strong: #46e6ff;
    --accent-lime-strong: #d8fb66;
    --accent-mint-strong: #38f0a4;
    --accent-violet-strong: #9d7dff;
    --accent-amber-strong: #f6b34a;
    --accent-blue-strong: #54a8ff;
}

.home-page [data-accent='cyan'] {
    --slide-accent-strong: var(--accent-cyan-strong);
    --slide-accent-soft: var(--accent-cyan-soft);
}

.home-page [data-accent='lime'] {
    --slide-accent-strong: var(--accent-lime-strong);
    --slide-accent-soft: var(--accent-lime-soft);
}

.home-page [data-accent='mint'] {
    --slide-accent-strong: var(--accent-mint-strong);
    --slide-accent-soft: var(--accent-mint-soft);
}

.home-page [data-accent='violet'] {
    --slide-accent-strong: var(--accent-violet-strong);
    --slide-accent-soft: var(--accent-violet-soft);
}

.home-page [data-accent='amber'] {
    --slide-accent-strong: var(--accent-amber-strong);
    --slide-accent-soft: var(--accent-amber-soft);
}

.home-page [data-accent='blue'] {
    --slide-accent-strong: var(--accent-blue-strong);
    --slide-accent-soft: var(--accent-blue-soft);
}

.hero {
    position: relative;
    min-height: calc(100dvh - var(--vp-nav-height));
    display: flex;
    align-items: center;
    padding: 44px 32px 34px;
    isolation: isolate;
}

.hero::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -2;
    background:
        linear-gradient(90deg, color-mix(in srgb, var(--home-cyan), transparent 96%) 1px, transparent 1px),
        linear-gradient(0deg, color-mix(in srgb, var(--home-cyan), transparent 97%) 1px, transparent 1px);
    background-size: 96px 96px;
    opacity: 0.7;
    mask-image: linear-gradient(180deg, #000, transparent 82%);
}

.hero-shell {
    position: relative;
    width: min(1240px, 100%);
    min-height: calc(100dvh - var(--vp-nav-height) - 78px);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 0;
}

.hero-body {
    display: grid;
    grid-template-columns: minmax(300px, 0.42fr) minmax(560px, 0.58fr);
    gap: 24px;
    align-items: center;
    min-height: calc(100dvh - var(--vp-nav-height) - 78px);
}

.hero-copy {
    position: relative;
    z-index: 2;
    max-width: 460px;
    animation: enter-up 0.58s ease-out both;
}

.eyebrow {
    margin: 0 0 16px;
    color: var(--home-cyan);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: uppercase;
}

.hero h1,
.map-intro h2 {
    margin: 0;
    color: var(--home-ink);
    letter-spacing: 0;
}

.hero h1 {
    max-width: 820px;
    font-size: clamp(36px, 3vw, 52px);
    line-height: 1.02;
    font-weight: 600;
}

.hero h1 span {
    display: block;
}

.hero-lede {
    max-width: 440px;
    margin: 18px 0 0;
    color: var(--home-muted);
    font-size: 17px;
    line-height: 1.52;
}

.hero-capabilities {
    display: grid;
    gap: 8px;
    margin: 17px 0 0;
    padding: 0;
    color: var(--home-ink);
    font-size: 20px;
    font-weight: 400;
    line-height: 1.25;
    list-style: none;
}

.hero-capabilities li {
    position: relative;
    padding-left: 13px;
}

.hero-capabilities li::before {
    content: '';
    position: absolute;
    top: 0.64em;
    left: 0;
    width: 4px;
    height: 4px;
    border-radius: 999px;
    background: var(--home-muted);
}

.hero-capabilities a {
    color: inherit;
    text-decoration-color: transparent;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
    transition:
        color 180ms cubic-bezier(0.32, 0.72, 0, 1),
        text-decoration-color 180ms cubic-bezier(0.32, 0.72, 0, 1);
}

.hero-capabilities a:hover {
    color: color-mix(in srgb, currentColor, var(--home-cyan) 28%);
    text-decoration-color: currentColor;
}

.hero-capabilities .capability--multisig {
    color: var(--home-mint);
}

.hero-capabilities .capability--ledger {
    color: var(--home-violet);
}

.hero-capabilities .capability--vault {
    color: var(--home-pink);
}

.hero-actions {
    display: block;
    margin-top: 20px;
}

.hero-install-cta {
    position: relative;
    width: 100%;
    min-height: 72px;
    display: flex;
    align-items: center;
    gap: 18px;
    padding: 11px 15px 11px 18px;
    overflow: hidden;
    color: var(--hero-cta-ink);
    border: 1px solid var(--hero-cta-border);
    border-radius: 11px;
    background: var(--hero-cta-background);
    box-shadow: var(--hero-cta-shadow);
    text-decoration: none;
    touch-action: manipulation;
    transition:
        border-color 200ms ease,
        box-shadow 200ms ease,
        background-color 200ms ease;
}

.hero-install-cta:hover {
    border-color: var(--hero-cta-hover-border);
    background: var(--hero-cta-hover-background);
    box-shadow: var(--hero-cta-hover-shadow);
}

.hero-install-copy {
    min-width: 0;
    display: grid;
    flex: 1 1 auto;
    gap: 4px;
    text-align: left;
}

.hero-install-cta strong {
    font-size: 16px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
}

.hero-install-cta small {
    color: var(--hero-cta-muted);
    font-size: 12px;
    font-weight: 400;
    line-height: 1.3;
}

.hero-install-badge {
    display: block;
    width: 132px;
    height: auto;
    flex: 0 0 auto;
}

.hero-install-badge--pearl {
    display: none;
}

.dark .hero-install-badge--glass {
    display: none;
}

.dark .hero-install-badge--pearl {
    display: block;
}

.hero-availability {
    margin: 14px 0 0;
    color: color-mix(in srgb, var(--home-muted), transparent 20%);
    font-size: 13px;
    line-height: 1.5;
}

.hero-availability a {
    color: var(--home-muted);
    border-bottom: 1px solid color-mix(in srgb, var(--home-muted), transparent 40%);
    text-decoration: none;
    transition:
        color 180ms cubic-bezier(0.32, 0.72, 0, 1),
        border-color 180ms cubic-bezier(0.32, 0.72, 0, 1);
}

.hero-availability a:hover {
    color: var(--home-ink);
    border-color: var(--home-cyan);
}

.hero-video-link {
    margin-top: 18px;
}

.hero-video-icon {
    width: 20px;
    height: 20px;
    flex: 0 0 auto;
}

.button,
.carousel-controls button {
    min-height: 46px;
    border-radius: 8px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
    transition:
        transform 0.22s ease,
        border-color 0.22s ease,
        background 0.22s ease,
        box-shadow 0.22s ease,
        color 0.22s ease;
    touch-action: manipulation;
}

.button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 0 18px;
    text-decoration: none;
}

.button--ghost {
    color: var(--home-ink);
    border: 1px solid var(--home-border);
    background: var(--home-soft);
    backdrop-filter: blur(18px);
}

.button:hover,
.carousel-controls button:hover {
    transform: translateY(-2px);
}

.button:focus-visible,
.carousel-controls button:focus-visible,
.carousel-dots button:focus-visible,
.hero-capabilities a:focus-visible,
.hero-availability a:focus-visible,
.hero-install-cta:focus-visible,
.link-column a:focus-visible,
.store-badge-link:focus-visible,
.footer a:focus-visible {
    outline: 3px solid color-mix(in srgb, var(--home-cyan), transparent 32%);
    outline-offset: 3px;
}

.carousel-column {
    position: absolute;
    top: 50%;
    right: clamp(-180px, -10vw, -100px);
    width: clamp(580px, calc(19.25vw + 383px), 700px);
    min-width: 0;
    transform: translate(clamp(-70px, calc(154px - 15vw), 0px), -60%);
    animation: carousel-enter 0.62s ease-out 0.08s both;
}

.carousel-stage {
    --slide-width: clamp(150px, calc(10.6vw + 42px), 200px);
    --slide-height: calc(var(--slide-width) * 1.92);
    position: relative;
    min-height: var(--carousel-stage-height);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
    perspective: 1800px;
    user-select: none;
    touch-action: pan-y;
}

.carousel-stage:active {
    cursor: grabbing;
}

.carousel-floor {
    position: absolute;
    width: min(760px, 110%);
    height: 320px;
    bottom: 38px;
    border: 1px solid var(--home-border);
    transform: rotateX(72deg) rotateZ(-13deg);
    background:
        linear-gradient(90deg, color-mix(in srgb, var(--home-cyan), transparent 82%) 1px, transparent 1px),
        linear-gradient(0deg, color-mix(in srgb, var(--home-green), transparent 88%) 1px, transparent 1px);
    background-size: 34px 34px;
    opacity: 0.7;
}

.carousel-ring {
    position: relative;
    width: var(--slide-width);
    height: var(--slide-height);
    transform-style: preserve-3d;
    transition: none;
    will-change: transform;
}

.carousel-slide {
    position: absolute;
    inset: 0;
    transform: rotateY(var(--slide-angle)) translateZ(var(--carousel-depth));
    transform-style: preserve-3d;
}

.slide-frame {
    position: relative;
    height: 100%;
    padding: 4px;
    border: 1px solid color-mix(in srgb, var(--slide-accent-soft), transparent 70%);
    border-radius: 8px;
    background:
        linear-gradient(180deg, color-mix(in srgb, var(--slide-accent-soft), transparent 95%), rgba(7, 11, 16, 0.82)),
        var(--home-panel);
    box-shadow:
        0 22px 70px rgba(0, 0, 0, 0.38),
        0 0 32px color-mix(in srgb, var(--slide-accent-soft), transparent 92%);
    overflow: hidden;
    isolation: isolate;
}

.slide-frame::before {
    content: '';
    position: absolute;
    inset: 4px;
    z-index: 2;
    border: 1px solid color-mix(in srgb, var(--slide-accent-soft), transparent 84%);
    border-radius: 6px;
    pointer-events: none;
}

.slide-image {
    position: absolute;
    inset: 4px;
    display: block;
    width: calc(100% - 8px);
    height: calc(100% - 8px);
    object-fit: contain;
    border-radius: 6px;
    background: #03070a;
    image-rendering: auto;
    opacity: 0;
    transform: translateZ(0) scale(1.006);
    transition:
        opacity 360ms cubic-bezier(0.32, 0.72, 0, 1),
        transform 360ms cubic-bezier(0.32, 0.72, 0, 1);
    backface-visibility: hidden;
    pointer-events: none;
}

.slide-image.is-visible {
    opacity: 1;
    transform: translateZ(0) scale(1);
}

.carousel-slide:not(.is-active) .slide-frame {
    filter: saturate(0.82) brightness(0.74);
}

.dark .slide-frame {
    border-color: color-mix(in srgb, var(--slide-accent-soft), transparent 45%);
    background:
        linear-gradient(180deg, color-mix(in srgb, var(--slide-accent-soft), transparent 88%), rgba(7, 11, 16, 0.82)),
        var(--home-panel);
    box-shadow:
        0 22px 70px rgba(0, 0, 0, 0.38),
        0 0 52px color-mix(in srgb, var(--slide-accent-soft), transparent 78%);
}

.dark .slide-frame::before {
    border-color: color-mix(in srgb, var(--slide-accent-soft), transparent 72%);
}

.carousel-meta {
    position: absolute;
    z-index: 5;
    top: 66%;
    right: 8px;
    width: min(320px, 48%);
    display: grid;
    gap: 12px;
    transform: translate(10%, 10%);
}

.carousel-panel {
    position: relative;
    width: 100%;
    padding: 20px;
    border: 1px solid transparent;
    border-radius: 8px;
    color: var(--home-ink);
    background: var(--carousel-panel-surface);
    box-shadow: 0 18px 48px rgba(8, 16, 21, 0.14);
    backdrop-filter: none;
}

.dark .carousel-panel {
    border-color: color-mix(in srgb, var(--slide-accent-soft), transparent 54%);
    background: color-mix(in srgb, var(--home-panel), transparent 8%);
    box-shadow: var(--home-shadow);
    backdrop-filter: blur(20px);
}

.carousel-panel p {
    margin: 0 0 8px;
    color: var(--slide-accent-strong);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: uppercase;
}

.carousel-panel h2 {
    margin: 0;
    color: var(--home-ink);
    font-size: 28px;
    line-height: 1.08;
    letter-spacing: 0;
}

.carousel-panel span {
    display: block;
    margin-top: 10px;
    color: var(--home-muted);
    font-size: 14px;
    line-height: 1.55;
}

.carousel-controls {
    position: relative;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
}

.carousel-controls button {
    border: 1px solid var(--carousel-control-border);
    color: var(--home-ink);
    background: var(--carousel-control-surface);
    cursor: pointer;
}

.carousel-controls > button {
    min-width: 52px;
    padding: 0 10px;
}

.carousel-dots {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
}

.carousel-dots button {
    width: 7px;
    height: 7px;
    min-height: 7px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 999px;
    background: var(--carousel-dot);
}

.carousel-dots button[aria-current='true'] {
    width: 20px;
    background: var(--slide-accent-strong);
}

.dark .carousel-dots button {
    border-color: var(--home-border);
}

.dark .carousel-dots button[aria-current='true'] {
    background: linear-gradient(90deg, var(--home-cyan), var(--home-green));
}

.map-section {
    padding: 72px 32px;
    background: var(--docs-band);
    scroll-margin-top: calc(var(--vp-nav-height) + 18px);
}

.map-shell,
.footer {
    width: min(1180px, 100%);
    margin: 0 auto;
}

/* .map-shell is inside .map-section's 32px padding; .footer is a direct child of
   .home-page with no padded parent, so below 1180px it ran to the screen edge.
   Subtracting the same 64px here makes the two boxes identical, and the 22px
   below matches .map-intro's own padding so footer and map content align. */
.footer {
    width: min(1180px, 100% - 64px);
}

.map-intro h2 {
    font-size: var(--home-section-title-size);
    line-height: 1.08;
    font-weight: 600;
}

.map-shell {
    padding: 0;
}

.map-intro {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 24px;
    align-items: end;
    padding: 0 22px;
}

.map-copy {
    min-width: 0;
}

.map-intro h2 {
    max-width: none;
    white-space: nowrap;
}

.map-intro p:not(.eyebrow) {
    margin: 18px 0 0;
    color: var(--home-muted);
    font-size: 16px;
    line-height: 1.72;
    white-space: nowrap;
}

.map-actions {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 10px;
}

.store-badge-link {
    display: inline-flex;
    transition: transform 220ms cubic-bezier(0.32, 0.72, 0, 1);
}

.store-badge-link:hover {
    transform: translateY(-2px);
}

.store-badge-link img {
    display: block;
    width: 208px;
    height: auto;
}

.link-matrix {
    margin-top: 44px;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
}

.link-column {
    --column-accent: var(--home-cyan);
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 22px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--docs-surface), var(--column-accent) 5%);
}

.link-column:nth-child(2) {
    --column-accent: var(--home-mint);
}

.link-column:nth-child(3) {
    --column-accent: var(--home-violet);
}

.link-column:nth-child(4) {
    --column-accent: var(--home-pink);
}

.link-column h3 {
    margin: 0 0 12px;
    color: var(--home-ink);
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
}

.link-column a {
    min-height: 30px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0 -10px;
    padding: 0 10px;
    border-radius: 6px;
    color: var(--home-muted);
    text-decoration: none;
    font-size: 14px;
    font-weight: 300;
    transition:
        color 220ms cubic-bezier(0.32, 0.72, 0, 1),
        transform 220ms cubic-bezier(0.32, 0.72, 0, 1);
}

.link-column a:hover {
    color: var(--home-ink);
    transform: translateX(4px);
    background: color-mix(in srgb, var(--column-accent), transparent 90%);
}

.link-video-label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.link-caret {
    width: 7px;
    height: 7px;
    border-top: 2px solid currentColor;
    border-right: 2px solid currentColor;
    transform: rotate(45deg);
    opacity: 0;
    transition: opacity 0.2s ease;
}

.link-column a:hover .link-caret {
    opacity: 0.75;
}

.footer {
    position: relative;
    padding: 26px 22px 38px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    color: var(--home-muted);
    font-size: 14px;
    font-weight: 600;
}

/* The footer is capped at 1180px, but its divider should run the full width of
   the viewport. Drawn as a centred 100vw pseudo-element; .home-page clips the
   overflow, so this never introduces a horizontal scrollbar. */
.footer::before {
    content: '';
    position: absolute;
    top: 0;
    left: 50%;
    width: 100vw;
    transform: translateX(-50%);
    border-top: 1px solid var(--home-border);
    pointer-events: none;
}

.footer-logo {
    display: block;
    height: 22px;
    width: auto;
}

.footer nav {
    display: flex;
    flex-wrap: wrap;
    gap: 18px;
}

.footer a {
    color: inherit;
    text-decoration: none;
}

.footer a:hover {
    color: var(--home-ink);
}

@keyframes enter-up {
    from {
        opacity: 0;
        transform: translateY(18px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

@keyframes carousel-enter {
    from {
        opacity: 0;
    }
    to {
        opacity: 1;
    }
}

@media (max-width: 1600px) {
    .carousel-column {
        right: -80px;
    }
}

@media (max-width: 1280px) {
    .carousel-column {
        right: -20px;
    }
}

@media (max-width: 1180px) {
    .link-matrix {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}

@media (max-width: 1100px) {
    .map-intro {
        grid-template-columns: 1fr;
        align-items: start;
    }

    .map-intro h2 {
        white-space: normal;
    }

    .map-intro p:not(.eyebrow) {
        white-space: normal;
    }

    .map-actions {
        align-items: flex-start;
    }
}

@media (min-width: 1024px) and (max-width: 1280px) {
    .hero-body {
        grid-template-columns: clamp(360px, calc(39vw - 39px), 460px) minmax(0, 1fr);
    }

    .carousel-column {
        transform: translate(clamp(-70px, calc(154px - 15vw), 0px), -47%);
    }

    .carousel-meta {
        top: auto;
        right: 8px;
        bottom: 0;
        width: 320px;
        transform: none;
    }
}

@media (min-width: 1024px) and (max-width: 1280px) and (max-height: 720px) {
    .hero {
        padding-top: 24px;
        padding-bottom: 20px;
    }

    .hero-actions {
        margin-top: 16px;
    }

    .hero-install-cta {
        min-height: 76px;
        gap: 12px;
        padding-right: 13px;
        padding-left: 15px;
    }

    .hero-install-cta strong {
        font-size: 15px;
        white-space: normal;
    }

    .hero-install-badge {
        width: 112px;
    }

    .hero-capabilities {
        gap: 6px;
        margin-top: 14px;
        font-size: 18px;
    }

    .hero-availability {
        margin-top: 10px;
    }

    .hero-video-link {
        margin-top: 14px;
    }
}

@media (max-width: 1023px) {
    .home-page {
        --carousel-depth: 380px;
    }

    .hero-shell {
        min-height: auto;
        gap: 20px;
    }

    .hero-body {
        grid-template-columns: 1fr;
    }

    .hero-copy {
        max-width: 860px;
        padding-top: 0;
    }

    .carousel-column {
        position: relative;
        top: auto;
        right: auto;
        width: 100%;
        min-width: 0;
        margin-top: 0;
        transform: none;
    }

    .carousel-stage {
        --slide-width: clamp(165px, 20vw, 194px);
        min-height: 560px;
    }

    .carousel-meta {
        top: 64%;
        right: 50%;
        width: min(320px, 48%);
        transform: translate(60%, 10%);
    }
}

@media (max-width: 700px) {
    .home-page {
        --carousel-depth: 320px;
    }

    .hero {
        min-height: auto;
        padding: 40px 18px 34px;
    }

    .hero-shell {
        gap: 20px;
    }

    .hero h1 {
        font-size: clamp(34px, 11vw, 52px);
        line-height: 1;
    }

    .hero-lede {
        font-size: 16px;
        line-height: 1.62;
    }

    .hero-actions {
        margin-top: 18px;
    }

    .hero-install-cta {
        min-height: 78px;
        gap: 12px;
        padding: 11px 13px;
    }

    .hero-install-cta strong {
        font-size: 15px;
        white-space: normal;
    }

    .hero-install-badge {
        width: 116px;
    }

    .button {
        width: 100%;
    }

    .carousel-stage {
        --slide-width: min(165px, 43vw);
        --slide-height: calc(var(--slide-width) * 1.92);
        min-height: 410px;
    }

    .carousel-floor {
        width: min(460px, 120vw);
        height: 240px;
        bottom: 36px;
    }

    .carousel-meta {
        position: relative;
        top: auto;
        right: auto;
        width: 100%;
        transform: none;
        margin-top: -22px;
    }

    .carousel-panel {
        width: 100%;
    }

    .carousel-panel h2 {
        font-size: 23px;
    }

    .carousel-controls {
        width: 100%;
        gap: 10px;
    }

    .carousel-controls > button {
        min-width: 64px;
        padding: 0 10px;
    }

    .map-section {
        padding: 48px 18px;
    }

    .map-intro h2 {
        font-size: clamp(24px, 8vw, 32px);
    }

    .link-matrix {
        grid-template-columns: 1fr;
    }

    .map-shell {
        padding: 0;
    }

    .map-intro {
        padding: 0 4px;
    }

    .store-badge-link,
    .store-badge-link img {
        width: 100%;
        max-width: 250px;
    }

    .footer {
        width: calc(100% - 36px);
        padding-right: 4px;
        padding-left: 4px;
        flex-direction: column;
        align-items: flex-start;
    }

    .footer-logo {
        height: 20px;
    }
}

@media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
        animation-duration: 0.001ms !important;
        animation-iteration-count: 1 !important;
        scroll-behavior: auto !important;
        transition-duration: 0.001ms !important;
    }

    .carousel-ring {
        transform: rotateX(-10deg) rotateY(0deg) !important;
    }

    .button:hover,
    .carousel-controls button:hover,
    .store-badge-link:hover {
        transform: none;
    }
}
</style>
