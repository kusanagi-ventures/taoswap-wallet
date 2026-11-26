<script setup>
import { onMounted, ref } from 'vue';
import { VPButton } from 'vitepress/theme';
import { appSchemeLinkFor } from '../app-link';

const appLink = ref(null);
const checked = ref(false);

onMounted(() => {
    appLink.value = appSchemeLinkFor(window.location.search);
    checked.value = true;
});
</script>

<template>
    <div v-if="checked" class="open-taoapp">
        <template v-if="appLink">
            <p>A site asked to connect to TAOApp. If the app did not open by itself, open it here.</p>
            <VPButton tag="a" size="big" theme="brand" text="Open TAOApp" target="_self" :href="appLink" />
            <p class="open-taoapp-note">Open this link on the phone where TAOApp is installed.</p>
        </template>
        <p v-else>This link has no connection request. Go back to the site and start again.</p>
    </div>
</template>

<style scoped>
.open-taoapp :deep(.VPButton) {
    text-decoration: none;
}

.open-taoapp-note {
    color: var(--vp-c-text-2);
}
</style>
