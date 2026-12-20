import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../tests/e2e/extension/fixtures/test';
import { createGeneratedWallet } from '../tests/e2e/extension/pages/account-lifecycle';
import { openStakingForm, selectStakingSubnet } from '../tests/e2e/extension/pages/staking';

interface Caption {
    title: string;
    text: string;
}

/** The light behind a page's frames, in pixels: its centre, how far its halos scatter, and where the text ends. */
interface Light {
    x: number;
    y: number;
    spreadX: number;
    spreadY: number;
    scale: number;
    textRight: number;
}

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'store/out');
const TESTBED = path.join(ROOT, 'tests/e2e/extension/testbed');
const CAPTIONS: Record<string, Caption> = JSON.parse(readFileSync(path.join(ROOT, 'store/captions.json'), 'utf8'));
const ICON = readFileSync(path.join(ROOT, 'src/public/icons/icon-128.png')).toString('base64');
const SLIDES = ['discover', 'buy', 'accounts', 'connect', 'welcome'] as const;
const APPS_ORIGIN = 'https://polkadot.js.org';
const BUY_NETUID = 64;
/** Score's server does not answer, which leaves its disc empty: Taoswap keeps a copy of its logo. */
const SCORE_LOGO = {
    asked: 'https://www.wearescore.com/**',
    kept: 'https://api.taoswap.org/static/identities/subnets/44.png',
};
/** Another value draws the light of every image again. */
const DRAW = 'two';
const BLUES = ['54 113 254', '36 96 250', '24 124 255', '58 98 252'];
const SLIDE_LIGHT: Light = { x: 976, y: 400, spreadX: 330, spreadY: 360, scale: 1, textRight: 690 };
const MARQUEE_LIGHT: Light = { x: 1018, y: 280, spreadX: 460, spreadY: 280, scale: 0.85, textRight: 600 };
const TILE_LIGHT: Light = { x: 220, y: 130, spreadX: 200, spreadY: 130, scale: 0.42, textRight: 0 };
/** Noise over the halos, which would show bands without it. */
const GRAIN = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><filter id="grain">
  <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2"/><feColorMatrix type="saturate" values="0"/>
  </filter><rect width="100%" height="100%" filter="url(#grain)"/></svg>`)}`;

function escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** `**word**` takes the accent. */
function accented(text: string): string {
    return escape(text).replace(/\*\*(.+?)\*\*/g, '<em>$1</em>');
}

/** Numbers from 0 to 1 that a seed always gives in the same order, so that a new run keeps the light. */
function draws(seed: string): () => number {
    let count = 0;
    return () => createHash('sha256').update(`${seed} ${count++}`).digest().readUInt32BE() / 2 ** 32;
}

/** A radial gradient that fades as a bell curve does, so that no edge shows. */
function halo(x: number, y: number, radius: number, color: string, strength: number): string {
    const stops = Array.from({ length: 9 }, (_, index) => {
        const at = index / 8;
        const alpha = strength * (Math.exp(-4 * at * at) - Math.exp(-4));
        return `rgb(${color} / ${alpha.toFixed(4)}) ${at * 100}%`;
    });
    return `radial-gradient(${radius.toFixed()}px at ${x.toFixed()}px ${y.toFixed()}px, ${stops.join(', ')})`;
}

/** Halos drawn at random around the frames, wide and small in turn, dimmed under the text. */
function halos(image: string, light: Light): string {
    const next = draws(`${DRAW} ${image}`);
    const layers = Array.from({ length: 13 }, (_, index) => {
        const wide = index % 2 === 0;
        const angle = ((index + 2 * next()) / 13) * 2 * Math.PI;
        const reach = wide ? 0.35 + 0.65 * next() : 0.7 + 0.45 * next();
        const radius = light.scale * (wide ? 250 + 260 * next() : 90 + 130 * next());
        const x = light.x + Math.cos(angle) * light.spreadX * reach;
        const y = light.y + Math.sin(angle) * light.spreadY * reach;
        const overText = Math.max(0, light.textRight - x + radius * (wide ? 0.35 : 0.7)) / (260 * light.scale);
        const strength = (0.25 + 0.42 * next()) * Math.max(0.1, 1 - overText);
        return halo(x, y, radius, BLUES[Math.floor(next() * BLUES.length)], strength);
    });
    return layers.join(', ');
}

/** Taoswap's ground under the accent's light, on a faint grid. */
function pageStyle(image: string, light: Light): string {
    return `
  * { margin: 0; box-sizing: border-box; }
  html, body { overflow: hidden; background: #06070b; color: #fafafa;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif; }
  main { position: relative; isolation: isolate; display: grid; align-items: center; width: 100vw; height: 100vh;
    background: ${halos(image, light)},
      linear-gradient(rgb(255 255 255 / 0.035) 1px, transparent 1px) 0 0 / 40px 40px,
      linear-gradient(90deg, rgb(255 255 255 / 0.035) 1px, transparent 1px) 0 0 / 40px 40px,
      #06070b;
    background-blend-mode: screen; }
  main::before { content: ''; position: absolute; inset: 0; z-index: -1; background: url("${GRAIN}");
    mix-blend-mode: overlay; opacity: 0.35; }
  .brand { display: flex; align-items: center; gap: 14px; font-size: 22px; font-weight: 600; }
  .brand img { width: 40px; height: 40px; }
  em { font-style: normal; color: #6f99fe; }
  .frame { padding: 4px; border: 1px solid rgb(111 153 254 / 0.4); background: #090909;
    box-shadow: 0 20px 50px rgb(0 0 0 / 0.4); }
  .frame img { display: block; }`;
}

function slide(image: string, caption: Caption, popup: Buffer): string {
    return `<!doctype html><html lang="en"><meta charset="utf-8"><style>${pageStyle(image, SLIDE_LIGHT)}
    main { grid-template-columns: 1fr 400px; gap: 72px; padding: 0 104px; }
    .brand { margin-bottom: 40px; }
    h1 { font-size: 56px; line-height: 1.08; font-weight: 700; letter-spacing: -0.02em; text-wrap: balance; }
    p { margin-top: 26px; max-width: 540px; font-size: 24px; line-height: 1.45; color: #bbbbbb; text-wrap: pretty; }
    .frame img { width: 390px; height: 700px; }
  </style><main><div><div class="brand"><img src="data:image/png;base64,${ICON}" alt="">Taoswap Wallet</div>
  <h1>${accented(caption.title)}</h1><p>${escape(caption.text)}</p></div>
  <div class="frame"><img src="data:image/png;base64,${popup.toString('base64')}" alt=""></div></main>`;
}

/** The marquee: the name, and three screens side by side; Google asks for little text on promo tiles. */
function marquee(popups: readonly Buffer[]): string {
    const [left, middle, right] = popups.map((popup) => `data:image/png;base64,${popup.toString('base64')}`);
    return `<!doctype html><meta charset="utf-8"><style>${pageStyle('marquee', MARQUEE_LIGHT)}
    main { grid-template-columns: 1fr 760px; padding: 0 0 0 112px; }
    .brand { gap: 22px; font-size: 52px; font-weight: 700; letter-spacing: -0.02em; }
    .brand img { width: 88px; height: 88px; }
    .fan { position: relative; height: 560px; }
    .fan .frame { position: absolute; }
    .fan .frame img { width: 232px; height: 416px; }
    .fan .one { left: 4px; top: 104px; }
    .fan .two { left: 258px; top: 56px; }
    .fan .three { left: 512px; top: 104px; }
  </style><main><div class="brand"><img src="data:image/png;base64,${ICON}" alt="">Taoswap Wallet</div>
  <div class="fan"><div class="frame one"><img src="${left}" alt=""></div><div class="frame two"><img src="${middle}" alt=""></div>
  <div class="frame three"><img src="${right}" alt=""></div></div></main>`;
}

const TILE = `<!doctype html><meta charset="utf-8"><style>${pageStyle('tile', TILE_LIGHT)}
  main { justify-items: center; }
  .brand { flex-direction: column; gap: 16px; font-size: 30px; font-weight: 700; letter-spacing: -0.01em; }
  .brand img { width: 96px; height: 96px; }
</style><main><div class="brand"><img src="data:image/png;base64,${ICON}" alt="">Taoswap Wallet</div></main>`;

/** Renders `html` at exactly `width` by `height`, in a page opened at that size. */
async function render(composer: Browser, html: string, width: number, height: number, file: string): Promise<void> {
    const context = await composer.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.setContent(html);
    await page.waitForFunction(() =>
        Array.from(document.images).every((image) => image.complete && image.naturalWidth > 0),
    );
    await page.evaluate(() => document.fonts.ready);
    writeFileSync(file, await page.screenshot({ animations: 'disabled' }));
    await context.close();
}

/** polkadot.js apps asks to connect, as any app does: the testbed page stands in for it, served under its origin. */
async function connectRequest(context: BrowserContext): Promise<Page> {
    await context.route(`${APPS_ORIGIN}/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/dapp-page.js' || pathname === '/dapp-page.css') {
            const type = pathname.endsWith('.js') ? 'text/javascript' : 'text/css';
            await route.fulfill({ contentType: type, body: readFileSync(path.join(TESTBED, pathname.slice(1))) });
            return;
        }
        await route.fulfill({ contentType: 'text/html', body: readFileSync(path.join(TESTBED, 'dapp-page.html')) });
    });
    const site = await context.newPage();
    await site.goto(`${APPS_ORIGIN}/apps/`);
    await site.waitForFunction(() => 'testDapp' in window);
    const approval = context.waitForEvent('page', {
        predicate: (page) => page.url().includes('/ui/approval/index.html'),
    });
    await site.evaluate(() => {
        void (window as unknown as { testDapp: { startConnect(name: string): Promise<void> } }).testDapp.startConnect(
            'polkadot-js/apps',
        );
    });
    const page = await approval;
    await expect(page.getByRole('heading', { name: 'Connect to this app' })).toBeVisible();
    return page;
}

async function settle(page: Page, ms: number): Promise<Buffer> {
    await page.waitForTimeout(ms);
    return page.screenshot({ animations: 'disabled' });
}

test('the store screenshots and promo tiles', async ({ extension }) => {
    mkdirSync(OUT, { recursive: true });
    const popups: Record<string, Buffer> = {};

    const welcome = await extension.openPopup();
    await expect(welcome.getByRole('button', { name: 'Create New Account' })).toBeVisible();
    popups.welcome = await settle(welcome, 800);
    await createGeneratedWallet(welcome, 'Main');
    await welcome.close();

    await extension.context.route(SCORE_LOGO.asked, async (route) => {
        await route.fulfill({ response: await route.fetch({ url: SCORE_LOGO.kept }) });
    });
    const discover = await extension.openPopup('discover');
    await expect(discover.getByText(`SN ${BUY_NETUID}`, { exact: true })).toBeVisible({ timeout: 60_000 });
    popups.discover = await settle(discover, 4000);
    await discover.close();

    const home = await extension.openPopup();
    await openStakingForm(home, 'Buy');
    await selectStakingSubnet(home, 'Destination amount', BUY_NETUID);
    popups.buy = await settle(home, 3000);
    await home.close();

    const accounts = await extension.openPopup('add-account');
    await expect(accounts.getByText('Polkadot Vault', { exact: true })).toBeVisible();
    popups.accounts = await settle(accounts, 800);
    await accounts.close();

    const approval = await connectRequest(extension.context);
    popups.connect = await settle(approval, 1200);
    await approval.getByRole('button', { name: 'Reject' }).click();

    const composer = await chromium.launch();
    try {
        for (const [index, key] of SLIDES.entries()) {
            await render(
                composer,
                slide(key, CAPTIONS[key], popups[key]),
                1280,
                800,
                path.join(OUT, `${index + 1}-${key}.png`),
            );
        }
        await render(
            composer,
            marquee([popups.discover, popups.buy, popups.accounts]),
            1400,
            560,
            path.join(OUT, 'marquee-promo-tile.png'),
        );
        await render(composer, TILE, 440, 280, path.join(OUT, 'small-promo-tile.png'));
    } finally {
        await composer.close();
    }
});
