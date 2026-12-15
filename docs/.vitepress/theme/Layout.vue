<script setup>
import { ref, watch, onUnmounted } from 'vue';
import DefaultTheme from 'vitepress/theme-without-fonts';
import { startParticles } from './particles';
import HomePage from './HomePage.vue';
import TaoswapMark from './TaoswapMark.vue';
import TrackingConsent from './TrackingConsent.vue';
import { trackingConfigured } from '../analytics';

const { Layout: DefaultLayout } = DefaultTheme;
const particleCanvas = ref(null);
let cleanup = null;

watch(particleCanvas, (canvas) => {
    if (cleanup) {
        cleanup();
        cleanup = null;
    }
    if (canvas) {
        cleanup = startParticles(canvas);
    }
});

onUnmounted(() => {
    if (cleanup) {
        cleanup();
        cleanup = null;
    }
});
</script>

<template>
    <DefaultLayout>
        <template #nav-bar-title-before>
            <TaoswapMark class="logo" />
        </template>
        <template #home-hero-before>
            <canvas ref="particleCanvas" class="particle-canvas" />
            <HomePage />
        </template>
    </DefaultLayout>
    <TrackingConsent v-if="trackingConfigured" />
</template>
