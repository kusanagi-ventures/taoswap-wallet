import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig } from 'vitepress';
import { documentationIndexRoutes, sidebarDocumentationGroups } from './documentation';
import { SITE_DESCRIPTION, SITE_NAME, SITE_ORIGIN, createRobotsTxt, createSeoHead, transformSitemapItems } from './seo';

export default defineConfig({
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    lang: 'en-US',
    cleanUrls: true,
    ignoreDeadLinks: Object.values(documentationIndexRoutes),
    srcExclude: ['internal/**'],
    sitemap: {
        hostname: SITE_ORIGIN,
        transformItems: transformSitemapItems,
    },
    transformHead: ({ description, page, siteConfig, title }) =>
        createSeoHead({ description, page, pages: siteConfig.pages, title }),
    buildEnd: async ({ outDir }) => {
        await writeFile(resolve(outDir, 'robots.txt'), createRobotsTxt(), 'utf8');
    },
    vite: {
        build: { target: 'esnext' },
        optimizeDeps: { esbuildOptions: { target: 'esnext' } },
    },
    head: [['link', { rel: 'icon', type: 'image/png', href: '/favicon.png' }]],
    appearance: 'dark',

    themeConfig: {
        logo: { src: '/logo.svg', alt: 'TaoApp', width: 127, height: 32 },
        siteTitle: false,
        nav: [
            { text: 'Guide', link: '/onboarding-and-access' },
            { text: 'Accounts', link: documentationIndexRoutes.accounts },
            { text: 'Technical', link: documentationIndexRoutes.technical },
            { text: 'Privacy', link: '/privacy' },
        ],

        sidebar: sidebarDocumentationGroups,
    },
});
