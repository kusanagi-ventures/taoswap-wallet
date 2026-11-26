<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { getTrackingConsent, setTrackingConsent, type TrackingConsent } from '../analytics';

const consent = ref<TrackingConsent>(null);
const preferencesOpen = ref(false);

onMounted(() => {
    consent.value = getTrackingConsent();
});

function chooseConsent(value: Exclude<TrackingConsent, null>): void {
    const result = setTrackingConsent(value);
    if (result === 'failed') return;
    if (result === 'reload-required') {
        window.location.reload();
        return;
    }

    consent.value = value;
    preferencesOpen.value = false;
}

function openPreferences(): void {
    preferencesOpen.value = true;
}
</script>

<template>
    <aside v-if="consent === null || preferencesOpen" class="tracking-consent" aria-label="Marketing tracking choices">
        <div class="tracking-consent__summary">
            <div class="tracking-consent__copy">
                <strong>Your privacy choices</strong>
                <p>
                    Essential storage keeps your privacy choice. Optional marketing measurement stays off unless you
                    allow it. See our <a href="/privacy">Privacy Policy</a>.
                </p>
            </div>
            <div class="tracking-consent__actions">
                <button type="button" class="tracking-consent__button" @click="chooseConsent('denied')">Decline</button>
                <button
                    type="button"
                    class="tracking-consent__button tracking-consent__button--primary"
                    @click="chooseConsent('granted')"
                >
                    Allow
                </button>
            </div>
        </div>
    </aside>

    <button
        v-else
        type="button"
        class="tracking-preferences"
        aria-label="Change tracking choice"
        @click="openPreferences"
    >
        Privacy choices
    </button>
</template>

<style scoped>
.tracking-consent {
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: 100;
    width: min(680px, calc(100vw - 40px));
    padding: 20px;
    color: var(--vp-c-text-1);
    border: 1px solid var(--vp-c-divider);
    border-radius: 12px;
    background: var(--vp-c-bg-elv);
    box-shadow: var(--vp-shadow-4);
}

.tracking-consent__summary {
    display: block;
}

.tracking-consent strong {
    font-size: 15px;
}

.tracking-consent p {
    margin: 5px 0 0;
    color: var(--vp-c-text-2);
    font-size: 13px;
    line-height: 1.5;
}

.tracking-consent a {
    color: var(--vp-c-brand-1);
    text-decoration: underline;
    text-underline-offset: 2px;
}

.tracking-consent__actions {
    display: flex;
    flex: 0 0 auto;
    gap: 8px;
    justify-content: flex-end;
    margin-top: 16px;
}

.tracking-consent__button,
.tracking-preferences {
    min-height: 44px;
    padding: 0 14px;
    color: var(--vp-c-text-1);
    border: 1px solid var(--vp-c-divider);
    border-radius: 8px;
    background: var(--vp-c-bg-soft);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
}

.tracking-consent__button--primary {
    color: var(--vp-c-bg);
    border-color: var(--vp-c-brand-1);
    background: var(--vp-c-brand-1);
}

.tracking-consent__button:focus-visible,
.tracking-preferences:focus-visible {
    outline: 3px solid color-mix(in srgb, var(--vp-c-brand-1), transparent 35%);
    outline-offset: 2px;
}

.tracking-preferences {
    position: fixed;
    right: 14px;
    bottom: 14px;
    z-index: 90;
    min-height: 34px;
    padding: 0 11px;
    color: var(--vp-c-text-2);
    background: var(--vp-c-bg-elv);
    box-shadow: var(--vp-shadow-2);
}

@media (max-width: 640px) {
    .tracking-consent {
        right: 12px;
        bottom: 12px;
        width: calc(100vw - 24px);
        max-height: calc(100dvh - 24px);
        overflow-y: auto;
        padding: 16px;
    }

    .tracking-consent__summary {
        display: block;
    }

    .tracking-consent__actions {
        display: grid;
        grid-template-columns: 1fr;
    }
}
</style>
