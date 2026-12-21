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
    tags?: string[];
}

interface Holdings {
    available: number;
    /** Alpha by netuid; TAO on the root subnet. */
    staked: Record<number, number>;
    hotkey: string;
}

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'store/out');
const TESTBED = path.join(ROOT, 'tests/e2e/extension/testbed');
const CAPTIONS: Record<string, Caption> = JSON.parse(readFileSync(path.join(ROOT, 'store/captions.json'), 'utf8'));
const MARK = readFileSync(path.join(ROOT, 'docs/public/logo.svg'), 'utf8');
const SLIDES = ['wallet', 'discover', 'buy', 'accounts', 'connect'] as const;
const APPS_ORIGIN = 'https://polkadot.js.org';
const BUY_NETUID = 64;
/** The height of the popups that fill a slide. */
const SLIDE_HEIGHT = 682;
const HOLDINGS: Holdings = {
    available: 4.25,
    staked: { 0: 3.1, 4: 35, 8: 60, 51: 18.2, 64: 42.5, 120: 25 },
    hotkey: '5CszMVts9ueMUSKdAwLFSLT7u4oyxN7fUBpo8Z3ETw1ggMUV',
};
/** Score's server does not answer, which leaves its disc empty: Taoswap keeps a copy of its logo. */
const SCORE_LOGO = {
    asked: 'https://www.wearescore.com/**',
    kept: 'https://api.taoswap.org/static/identities/subnets/44.png',
};
/** The slant of Taoswap's mark, which the cut between the words and the screens follows. */
const SLANT = 32.8181 / 88.0942;
/** Another value draws the halos of every image again. */
const DRAW = 'cut 1';
const LIGHT = '134 170 255';
const DEEP = '16 44 150';
/** Noise over the halos, which would show bands without it. */
const GRAIN = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><filter id="n"><feTurbulence type="fractalNoise" ' +
        'baseFrequency="0.8" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0.6 ' +
        '0 0 0 0"/></filter><rect width="220" height="220" filter="url(#n)" opacity="0.5"/></svg>',
)}`;

function escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** `**word**` takes the accent. */
function accented(text: string): string {
    return escape(text).replace(/\*\*(.+?)\*\*/g, '<em>$1</em>');
}

/** Numbers from 0 to 1 that a seed always gives in the same order, so that a new run keeps the halos. */
function draws(seed: string): () => number {
    let count = 0;
    return () => createHash('sha256').update(`${seed} ${count++}`).digest().readUInt32BE() / 2 ** 32;
}

/** A radial gradient that fades as a bell curve does, so that no edge shows. */
function halo(x: number, y: number, radius: number, color: string, strength: number): string {
    const stops = Array.from({ length: 9 }, (_, index) => {
        const at = index / 8;
        const alpha = strength * (Math.exp(-3.4 * at * at) - Math.exp(-3.4));
        return `rgb(${color} / ${alpha.toFixed(4)}) ${at * 100}%`;
    });
    return `radial-gradient(${radius.toFixed()}px at ${x.toFixed()}px ${y.toFixed()}px, ${stops.join(', ')})`;
}

/**
 * Black for the words, a darker slit, then blue for the screens, lit and shaded by halos drawn at random.
 * The edge crosses half the height at `cut`.
 */
function ground(image: string, width: number, height: number, cut: number): string {
    const next = draws(`${DRAW} ${image}`);
    const unit = Math.min(width, height);
    const edge = (y: number) => cut - (y - height / 2) * SLANT;
    const centres: { x: number; y: number }[] = [];
    const halos: string[] = [];
    for (let tries = 0; tries < 300 && halos.length < 7; tries++) {
        const y = next() * height;
        const x = edge(y) + next() * (width - edge(y));
        const radius = unit * (0.32 + 0.4 * next());
        if (centres.some((centre) => Math.hypot(centre.x - x, centre.y - y) < unit * 0.27)) continue;
        const lit = halos.length % 2 === 0;
        centres.push({ x, y });
        halos.push(halo(x, y, radius, lit ? LIGHT : DEEP, lit ? 0.62 : 0.6));
    }
    const slit = Math.round(unit * 0.0175);
    const right = (shift: number) =>
        `polygon(${edge(0) + shift}px 0, ${width}px 0, ${width}px ${height}px, ${edge(height) + shift}px ${height}px)`;
    const black = `radial-gradient(${unit}px at ${width * 0.2}px ${height * 0.42}px, #11131c, #07080c)`;
    const blue = `${halos.join(', ')}, linear-gradient(200deg, #3f73fb, #2a57e0)`;
    return `<div class="layer" style="background: ${black}"></div>
  <div class="layer" style="background: #050608; clip-path: ${right(-slit)}"></div>
  <div class="layer" style="background: ${blue}; clip-path: ${right(0)}"></div>
  <div class="layer grain" style="clip-path: ${right(0)}"></div>`;
}

/** An image of the store: its ground, then `body` over it. */
function composition(image: string, width: number, height: number, cut: number, style: string, body: string): string {
    return `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  html, body { overflow: hidden; background: #07080c; color: #fafafa;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif; }
  main { position: relative; isolation: isolate; overflow: hidden; width: ${width}px; height: ${height}px; }
  .layer { position: absolute; inset: 0; }
  .grain { background: url("${GRAIN}"); mix-blend-mode: overlay; opacity: 0.1; }
  .words { position: absolute; left: 72px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; }
  .brand { display: flex; align-items: center; gap: 16px; font-size: 25px; font-weight: 600; }
  .brand svg { height: 27px; }
  em { font-style: normal; color: #5b8cff; }
  .frame { position: absolute; padding: 4px; border: 1px solid rgb(255 255 255 / 0.16); background: #090909;
    box-shadow: 14px 24px 54px rgb(4 11 48 / 0.6), 0 2px 10px rgb(4 11 48 / 0.35); }
  .frame img { display: block; width: 100%; }
  ${style}</style><main>${ground(image, width, height, cut)}${body}</main>`;
}

function frame(name: string, popup: Buffer): string {
    return `<div class="frame ${name}"><img src="data:image/png;base64,${popup.toString('base64')}" alt=""></div>`;
}

/** One of the five screenshots, with its caption beside `frames`. */
function slide(image: string, caption: Caption, style: string, frames: string): string {
    const tags = caption.tags?.map((tag) => `<li>${escape(tag)}</li>`).join('');
    const body = `<div class="words"><div class="brand">${MARK}Taoswap Wallet</div><h1>${accented(caption.title)}</h1>
  <p>${escape(caption.text)}</p>${tags ? `<ul>${tags}</ul>` : ''}</div>${frames}`;
    return composition(
        image,
        1280,
        800,
        694,
        `.words { width: 545px; }
  .brand { margin-bottom: 38px; }
  h1 { font-size: 62px; line-height: 1.06; font-weight: 700; letter-spacing: -0.024em; text-wrap: balance; }
  p { margin-top: 24px; font-size: 24px; line-height: 1.44; color: #c9cbd2; text-wrap: pretty; }
  ul { display: flex; gap: 10px; margin-top: 28px; padding: 0; list-style: none; }
  li { padding: 7px 14px; border: 1px solid rgb(111 153 254 / 0.45); background: rgb(54 113 254 / 0.14); color: #dfe7ff;
    font-size: 19px; font-weight: 500; }
  ${style}`,
        body,
    );
}

/** The first image says what the extension is: its home, over the positions the wallet holds. */
function cover(image: string, caption: Caption, home: Buffer, positions: Buffer): string {
    const style = `.words { width: 520px; }
  h1 { font-size: 66px; }
  .positions { left: 884px; top: 56px; width: 342px; filter: brightness(0.8); }
  .home { left: 668px; top: 276px; width: 404px; }`;
    return slide(image, caption, style, frame('positions', positions) + frame('home', home));
}

function screen(image: string, caption: Caption, popup: Buffer): string {
    return slide(image, caption, '.popup { left: 774px; top: 41px; width: 400px; }', frame('popup', popup));
}

/** The marquee: the name, and three screens side by side; Google asks for little text on promo tiles. */
function marquee([left, middle, right]: readonly Buffer[]): string {
    const style = `.brand { gap: 24px; font-size: 49px; font-weight: 700; letter-spacing: -0.02em; }
  .brand svg { height: 54px; }
  .frame { width: 234px; }
  .one { left: 610px; top: 92px; }
  .two { left: 864px; top: 44px; z-index: 1; }
  .three { left: 1118px; top: 92px; }`;
    const body = `<div class="words"><div class="brand">${MARK}Taoswap Wallet</div></div>
  ${frame('one', left)}${frame('two', middle)}${frame('three', right)}`;
    return composition('marquee', 1400, 560, 700, style, body);
}

const TILE = composition(
    'tile',
    440,
    280,
    338,
    `.words { left: 44px; }
  .brand { flex-direction: column; gap: 22px; font-size: 30px; font-weight: 700; letter-spacing: -0.015em; }
  .brand svg { height: 82px; }`,
    `<div class="words"><div class="brand">${MARK}Taoswap Wallet</div></div>`,
);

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

/** The popup at its real width, since a wider page leaves a strip on its right, and at twice its pixels. */
async function settle(page: Page, height: number, ms: number): Promise<Buffer> {
    const session = await page.context().newCDPSession(page);
    const metrics = { width: 380, height, deviceScaleFactor: 2, mobile: false };
    await session.send('Emulation.setDeviceMetricsOverride', metrics);
    await page.waitForTimeout(ms);
    const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(data, 'base64');
}

/**
 * Runs in the extension's pages: the new wallet answers with demo holdings, valued at the live pool prices.
 * An empty wallet would show nothing of what the extension does.
 */
function demoHoldings({ available, staked, hotkey }: Holdings): void {
    if (location.protocol !== 'chrome-extension:') return;
    const { runtime } = chrome;
    const send = runtime.sendMessage.bind(runtime) as (message: unknown, done: (response: Answer) => void) => void;
    type Answer = { ok: boolean; data: Record<string, unknown> } | undefined;
    const ask = (message: unknown) => new Promise<Answer>((resolve) => send(message, resolve));
    const positions = async () => {
        const metadata = await ask({
            channel: 'tao-wallet',
            scope: 'popup',
            action: 'get_subnet_metadata',
            payload: {},
        });
        const subnets = (metadata?.data ?? []) as unknown as { netuid: number; taoIn: string; alphaIn: string }[];
        return Object.entries(staked).map(([key, alphaAmount]) => {
            const netuid = Number(key);
            const subnet = subnets.find((entry) => entry.netuid === netuid);
            const price = netuid === 0 ? 1 : subnet ? Number(subnet.taoIn) / Number(subnet.alphaIn) : 0;
            const alphaAmountRao = String(Math.round(alphaAmount * 1e9));
            return { netuid, hotkey, alphaAmount, taoValue: alphaAmount * price, alphaAmountRao, lock: null };
        });
    };
    type Held = Awaited<ReturnType<typeof positions>>;
    const answers: Record<string, (held: Held, data: Record<string, unknown>) => Record<string, unknown>> = {
        get_account_balances: (_held, data) =>
            Object.fromEntries(Object.keys(data).map((address) => [address, String(Math.round(available * 1e9))])),
        get_portfolio: (held) => ({
            unstakedTao: available,
            stakedTao: held.reduce((sum, position) => sum + position.taoValue, 0),
        }),
        get_stake_positions: (held) => ({ positions: held }),
        get_stake_availability: (held) =>
            Object.fromEntries(
                held.map(({ netuid, alphaAmountRao }) => [
                    netuid,
                    { totalRao: alphaAmountRao, lockedRao: '0', availableRao: alphaAmountRao },
                ]),
            ),
    };
    Object.assign(runtime, {
        sendMessage: (message: { action?: string }, done: (response: Answer) => void) => {
            const answer = answers[message.action ?? ''];
            if (!answer) return send(message, done);
            void ask(message).then(async (response) => {
                if (response?.ok) response.data = { ...response.data, ...answer(await positions(), response.data) };
                done(response);
            });
        },
    });
}

test('the store screenshots and promo tiles', async ({ extension }) => {
    mkdirSync(OUT, { recursive: true });
    const popups: Record<string, Buffer> = {};

    const welcome = await extension.openPopup();
    await expect(welcome.getByRole('button', { name: 'Create New Account' })).toBeVisible();
    await createGeneratedWallet(welcome, 'Main');
    await welcome.close();
    await extension.context.addInitScript(demoHoldings, HOLDINGS);

    const wallet = await extension.openPopup();
    await expect(wallet.getByText('Staked positions', { exact: true })).toBeVisible();
    popups.wallet = await settle(wallet, 430, 4000);
    await wallet.close();

    const stakes = await extension.openPopup('stakes');
    await expect(stakes.getByText(`SN${BUY_NETUID}`, { exact: true })).toBeVisible({ timeout: 60_000 });
    popups.stakes = await settle(stakes, 600, 3000);
    await stakes.close();

    await extension.context.route(SCORE_LOGO.asked, async (route) => {
        await route.fulfill({ response: await route.fetch({ url: SCORE_LOGO.kept }) });
    });
    const discover = await extension.openPopup('discover');
    await expect(discover.getByText(`SN ${BUY_NETUID}`, { exact: true })).toBeVisible({ timeout: 60_000 });
    popups.discover = await settle(discover, SLIDE_HEIGHT, 4000);
    await discover.close();

    const home = await extension.openPopup();
    await openStakingForm(home, 'Buy');
    await selectStakingSubnet(home, 'Destination amount', BUY_NETUID);
    await home.getByRole('textbox', { name: 'Source amount' }).fill('1');
    await expect(home.getByRole('button', { name: 'Review order' })).toBeEnabled({ timeout: 60_000 });
    popups.buy = await settle(home, SLIDE_HEIGHT, 1500);
    await home.close();

    const accounts = await extension.openPopup('add-account');
    await expect(accounts.getByText('Polkadot Vault', { exact: true })).toBeVisible();
    popups.accounts = await settle(accounts, SLIDE_HEIGHT, 800);
    await accounts.close();

    const approval = await connectRequest(extension.context);
    popups.connect = await settle(approval, SLIDE_HEIGHT, 1200);
    await approval.getByRole('button', { name: 'Reject' }).click();

    const composer = await chromium.launch();
    try {
        for (const [index, key] of SLIDES.entries()) {
            const html =
                key === 'wallet'
                    ? cover(key, CAPTIONS[key], popups.wallet, popups.stakes)
                    : screen(key, CAPTIONS[key], popups[key]);
            await render(composer, html, 1280, 800, path.join(OUT, `${index + 1}-${key}.png`));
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
