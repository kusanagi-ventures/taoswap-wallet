<script setup>
import { trackChromeInstallClick } from '../analytics';
import { homepageDocumentationGroups } from '../documentation';
import TaoswapMark from './TaoswapMark.vue';

const storeUrl = import.meta.env.VITE_DOCS_EXTENSION_STORE_URL?.trim() || '';
const sourceUrl = 'https://github.com/kusanagi-ventures/taoswap-wallet';
</script>

<template>
    <main class="home-page">
        <section class="hero" aria-labelledby="home-title">
            <div class="hero-shell">
                <div class="hero-copy">
                    <h1 id="home-title" aria-label="Taoswap Wallet browser extension">
                        <span aria-hidden="true">Taoswap Wallet</span>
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
                            <strong>{{
                                storeUrl ? 'Add Taoswap Wallet to Chrome' : 'Get started with Taoswap Wallet'
                            }}</strong>
                            <small>Open-source browser extension</small>
                        </a>
                        <a :href="sourceUrl" target="_blank" rel="noopener" class="hero-source-link">
                            View the source on GitHub
                        </a>
                    </div>
                </div>

                <div class="hero-details">
                    <ul class="hero-capabilities" aria-label="Supported wallet workflows">
                        <li><a href="/accounts/software">Standard accounts</a></li>
                        <li>
                            <a href="/accounts/proxy">Proxy</a> and
                            <a href="/accounts/pure-proxy">Pure proxy</a>
                        </li>
                        <li><a href="/accounts/multisig">Multisig</a></li>
                        <li><a href="/accounts/ledger">Ledger</a></li>
                        <li><a href="/accounts/polkadot-vault">Polkadot Vault accounts</a></li>
                        <li><a href="/sites-and-permissions">dApp approvals</a></li>
                    </ul>

                    <p class="hero-availability">
                        Available for Chrome, Brave, and Edge. Popup,
                        <a href="/settings/appearance#choose-side-panel-or-popup">Side Panel</a> and full screen modes.
                    </p>
                </div>
            </div>
        </section>

        <section class="map-section" aria-labelledby="map-title">
            <div class="map-shell">
                <div class="map-intro">
                    <p class="eyebrow">Documentation</p>
                    <h2 id="map-title">Everything you need to use Taoswap Wallet</h2>
                    <p>
                        Set up your wallet, manage accounts, stake, review dApp requests, and understand the security
                        model.
                    </p>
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
                    </nav>
                </div>
            </div>
        </section>

        <footer class="footer">
            <p class="footer-brand"><TaoswapMark class="footer-mark" /><span>Taoswap Wallet</span></p>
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
.home-page {
    min-height: calc(100dvh - var(--vp-nav-height));
    color: var(--vp-c-text-1);
    font-family: var(--vp-font-family-base);
    font-synthesis: none;
    overflow: hidden;
}

.hero {
    display: flex;
    align-items: center;
    min-height: min(720px, calc(100dvh - var(--vp-nav-height)));
    padding: 72px 32px;
}

.hero-shell {
    width: min(1180px, 100%);
    margin: 0 auto;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(320px, 420px);
    gap: 64px;
    align-items: center;
}

.hero h1 {
    margin: 0;
    font-size: clamp(40px, 4.6vw, 64px);
    font-weight: 600;
    line-height: 1.02;
    letter-spacing: -0.02em;
}

.hero h1 span {
    display: block;
}

.hero h1 span + span {
    color: var(--vp-c-text-2);
}

.hero-lede {
    max-width: 520px;
    margin: 20px 0 0;
    color: var(--vp-c-text-2);
    font-size: 18px;
    line-height: 1.5;
}

.hero-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: 12px;
    margin-top: 32px;
}

.hero-install-cta,
.hero-source-link {
    min-height: 64px;
    display: inline-flex;
    flex-direction: column;
    justify-content: center;
    padding: 10px 22px;
    text-decoration: none;
    transition:
        background-color 0.2s ease,
        border-color 0.2s ease,
        color 0.2s ease;
    touch-action: manipulation;
}

.hero-install-cta {
    gap: 3px;
    color: var(--vp-button-brand-text);
    border: 1px solid var(--vp-button-brand-border);
    background: var(--vp-button-brand-bg);
}

.hero-install-cta:hover {
    color: var(--vp-button-brand-hover-text);
    border-color: var(--vp-button-brand-hover-border);
    background: var(--vp-button-brand-hover-bg);
}

.hero-install-cta strong {
    font-size: 16px;
    font-weight: 600;
    line-height: 1.2;
}

.hero-install-cta small {
    color: color-mix(in srgb, currentColor 72%, var(--vp-button-brand-bg));
    font-size: 12px;
    line-height: 1.3;
}

.hero-source-link {
    color: var(--vp-c-text-1);
    border: 1px solid var(--vp-c-border);
    font-size: 15px;
    font-weight: 600;
}

.hero-source-link:hover {
    border-color: var(--vp-c-text-2);
}

.hero-details {
    padding: 8px 28px 24px;
    border: 1px solid var(--vp-c-divider);
    background: var(--vp-c-bg-alt);
}

.hero-capabilities {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 18px;
    line-height: 1.3;
}

.hero-capabilities li {
    padding: 14px 0;
    border-bottom: 1px solid var(--vp-c-divider);
}

.hero-capabilities a {
    color: var(--vp-c-text-1);
    text-decoration: underline;
    text-decoration-color: transparent;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
    transition: text-decoration-color 0.18s ease;
}

.hero-capabilities a:hover {
    text-decoration-color: var(--vp-c-brand-1);
}

.hero-availability {
    margin: 18px 0 0;
    color: var(--vp-c-text-2);
    font-size: 14px;
    line-height: 1.5;
}

.hero-availability a {
    color: var(--vp-c-brand-1);
    text-decoration: underline;
    text-underline-offset: 3px;
}

.map-section {
    padding: 72px 32px;
    border-top: 1px solid var(--vp-c-divider);
    background: var(--vp-c-bg);
}

.map-shell,
.footer {
    width: min(1180px, 100%);
    margin: 0 auto;
}

.eyebrow {
    margin: 0 0 14px;
    color: var(--vp-c-text-2);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
}

.map-intro h2 {
    margin: 0;
    font-size: clamp(24px, 2.2vw, 32px);
    font-weight: 600;
    line-height: 1.1;
    letter-spacing: -0.01em;
}

.map-intro p:not(.eyebrow) {
    max-width: 680px;
    margin: 16px 0 0;
    color: var(--vp-c-text-2);
    font-size: 16px;
    line-height: 1.6;
}

.link-matrix {
    margin-top: 40px;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
}

.link-column {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 22px;
    background: var(--vp-c-bg-alt);
}

.link-column h3 {
    margin: 0 0 12px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
}

.link-column a {
    min-height: 32px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0 -10px;
    padding: 0 10px;
    color: var(--vp-c-text-2);
    font-size: 14px;
    text-decoration: none;
    transition:
        color 0.18s ease,
        background-color 0.18s ease;
}

.link-column a:hover {
    color: var(--vp-c-text-1);
    background: var(--vp-c-default-soft);
}

.link-caret {
    width: 7px;
    height: 7px;
    border-top: 2px solid var(--vp-c-brand-1);
    border-right: 2px solid var(--vp-c-brand-1);
    transform: rotate(45deg);
    opacity: 0;
    transition: opacity 0.18s ease;
}

.link-column a:hover .link-caret,
.link-column a:focus-visible .link-caret {
    opacity: 1;
}

.footer {
    position: relative;
    width: min(1180px, 100% - 64px);
    padding: 26px 0 38px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    color: var(--vp-c-text-2);
    font-size: 14px;
    font-weight: 600;
}

/* The divider spans the viewport while the footer stays capped; .home-page clips the overflow. */
.footer::before {
    content: '';
    position: absolute;
    top: 0;
    left: 50%;
    width: 100vw;
    transform: translateX(-50%);
    border-top: 1px solid var(--vp-c-divider);
    pointer-events: none;
}

.footer-brand {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    color: var(--vp-c-text-1);
}

.footer-mark {
    height: 18px;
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
    color: var(--vp-c-text-1);
}

@media (max-width: 1180px) {
    .link-matrix {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}

@media (max-width: 959px) {
    .hero {
        min-height: auto;
        padding: 56px 24px;
    }

    .hero-shell {
        grid-template-columns: minmax(0, 1fr);
        gap: 40px;
    }

    .map-section {
        padding: 56px 24px;
    }

    .footer {
        width: calc(100% - 48px);
    }
}

@media (max-width: 640px) {
    .hero {
        padding: 40px 18px;
    }

    .hero h1 {
        font-size: clamp(34px, 11vw, 48px);
    }

    .hero-lede {
        font-size: 16px;
    }

    .hero-install-cta,
    .hero-source-link {
        width: 100%;
    }

    .hero-details {
        padding: 4px 20px 20px;
    }

    .hero-capabilities {
        font-size: 17px;
    }

    .map-section {
        padding: 48px 18px;
    }

    .link-matrix {
        grid-template-columns: minmax(0, 1fr);
    }

    .footer {
        width: calc(100% - 36px);
        flex-direction: column;
        align-items: flex-start;
    }
}

@media (prefers-reduced-motion: reduce) {
    .home-page *,
    .home-page *::before,
    .home-page *::after {
        transition-duration: 0.001ms !important;
    }
}
</style>
