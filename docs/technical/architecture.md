---
title: 'Extension architecture'
description: 'Understand isolated extension contexts, navigation, manifest boundaries, and the Chromium build.'
---

# Architecture

## Extension layers

The wallet is a Manifest V3 browser extension with five isolated execution contexts:

1. **Inpage script** (`src/inpage/index.ts`) - injected into web pages. Exposes `window.injectedWeb3.Taoswap` for dApp interaction. Communicates via `postMessage` with the content script.

2. **Content script** (`src/content-script/index.ts`) - runs in an isolated world on every HTTPS page and localhost. Bridges `postMessage` from the inpage script to `chrome.runtime.sendMessage` for the background. Injects `inpage.js` via a script tag and falls back to inline injection if loading the file fails.

3. **Background service worker** (`src/background/entry.ts` imports `src/background/index.ts`) - the core of the extension. Handles vault management, signing, RPC connections, approval state, and message routing. As an MV3 service worker, it can be suspended and restarted by the browser at any time.

4. **Popup, side panel and tab UI** (`src/ui/popup/main.tsx`, `src/ui/sidepanel/main.tsx`, `src/ui/tab/main.tsx`) - the main wallet interface. The three share the same `App.tsx` component; the entry points differ only in the HTML shell and a `uiMode` dataset attribute. In the tab, `useSplitView` keeps `Home` mounted beside the current screen when the window is wide enough: what `Home` opens goes through `openFromHome`, so it takes the place of that screen, and choosing an account there leaves it.

5. **Auxiliary windows** - separate HTML pages for specific flows:
    - `src/ui/approval/` - dApp approval window (connect and sign requests)
    - `src/ui/ledger-auth/` - Ledger device authorization
    - `src/ui/operation-details/` - standalone transaction-operation details
    - `src/ui/webauthn/` - passkey and WebAuthn operations
    - `src/ui/vault-scan/` - camera authorization for Polkadot Vault QR scanning

For how those pieces talk to each other, see [Message protocol](message-protocol.md). For dApp-facing behavior, see [dApp integration](dapp-integration.md).

## Manifest

Defined in `manifest/manifest.base.json`.

- **Minimum Chrome version:** `127` (`minimum_chrome_version` in `manifest.base.json`)
- **Permissions:** `storage`, `alarms`, `windows`, `sidePanel`, `notifications`
- **Host permissions:** localhost, `127.0.0.1`, `taoswap.org`, `api.coingecko.com` (exact entries in `manifest.base.json`)
- **Content script injection:** `document_start` on `https://*/*` and the localhost patterns listed in the manifest
- **Web accessible resources:** `inpage.js` for the same match patterns as the content script
- **CSP (extension pages):** `script-src` includes `'wasm-unsafe-eval'`; `connect-src` allows `self`, `https://api.coingecko.com`, and WebSocket patterns as defined in the manifest

## Build targets

The only configured build target is Chromium (`dist/chromium/`). The resulting Manifest V3 package is used for Chromium-based browsers; there is no separate Edge build target.

Build orchestration lives in `scripts/build.mjs` (Vite). The inpage bundle is produced separately as an IIFE with an `es2022` target (see that script for flags and entry points).

## Navigation model

The wallet does not use React Router or path-based routing. Navigation is a Preact signal-based screen stack in `src/ui/lib/navigate.ts`:

- **`screenStack`** - signal holding an array of `ScreenName` values
- **`push(screen)`** - adds a screen to the top
- **`pop()`** - removes the top screen when the stack has more than one entry
- **`replace(screen)`** - resets the stack to a single screen
- **`swap(screen)`** - replaces only the top screen
- **`switchTab(tab)`** - calls `replace()` for tab root screens only

Screens are registered in `SCREEN_MAP` in `src/ui/popup/App.tsx`. Each `ScreenName` maps to a Preact component. Treat the source map as the current authority instead of relying on a hand-maintained screen count.

### Tab roots

The bottom navigation root set is `home`, `announcements`, `settings`, and `discover`. The rendered nav shows Home and Discover as static tabs, adds Pending only when enabled and when pending items exist, and keeps Settings as the trailing tab.

The Pending tab visibility depends on user preference and whether pending items exist.

### Deep links

The popup reads a `?screen=` query parameter to open a specific screen. If the value exists in `SCREEN_MAP`, the wallet navigates there after state load (`src/ui/popup/App.tsx`).

### Guards

- No vault exists - redirect to `welcome`
- Vault exists but locked - redirect to `unlock`
- Onboarding screens skip the lock redirect (see `ONBOARDING_SCREENS` in `src/ui/popup/App.tsx`)

## Shared code

- `src/shared/` - types, popup and page messages, constants, utilities shared across contexts
- `src/domain/` - pure TypeScript logic for vault, crypto, accounts, proxy signing plans (no browser APIs)
- `src/platform/` - thin wrappers for `chrome.storage`, `chrome.alarms`, `chrome.windows`, notifications, passkeys
- `src/ui/components/` - shared Preact components (Header, BottomSheet, BalanceCard, ContextMenu, and others)
- `src/ui/lib/` - shared UI utilities (navigation, store, API client, formatting, hooks, theme)

## Related topics

- [Background services](background-services.md) - service worker responsibilities
- [Message protocol](message-protocol.md) - cross-context message contracts
- [Site permissions](permissions.md) - fail-closed authorization and reconciliation
- [Signing](signing.md) - adapters and wrapping rules
- [Staking transaction matrix](staking-transaction-matrix.md) - staking route contract
- [dApp integration](dapp-integration.md) - injected provider API
