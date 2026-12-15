<script setup lang="ts">
import { withBase } from 'vitepress';
</script>

<template>
    <svg class="taoswap-mark" viewBox="0 0 560 321" aria-hidden="true" focusable="false">
        <use :href="withBase('/logo.svg#mark')" />
    </svg>
</template>

<style scoped>
.taoswap-mark {
    display: block;
    flex: none;
    width: auto;
    aspect-ratio: 560 / 321;
}
</style>
