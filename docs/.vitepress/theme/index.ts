import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';
import { startTracking, trackPageView } from '../analytics';
import Layout from './Layout.vue';
import './custom.css';

export default {
    extends: DefaultTheme,
    Layout,
    enhanceApp({ router }) {
        if (typeof window === 'undefined') return;

        startTracking();
        const previousAfterRouteChange = router.onAfterRouteChange;
        router.onAfterRouteChange = async (to) => {
            await previousAfterRouteChange?.(to);
            trackPageView();
        };
    },
} satisfies Theme;
