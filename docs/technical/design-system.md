---
title: 'Wallet design system'
description: 'Trace shared styles, semantic tokens, themes, and window contexts before changing the wallet interface.'
---

# Design System

This contract defines how wallet UI styling is discovered, changed, and verified. It is not a selector catalog. Current production markup, styles, and tests remain the authority for the exact implementation.

## Source of truth

Use the repository's source-of-truth order. For design-system work, that means:

1. explicit task requirements define intent;
2. active chain facts define any chain-dependent presentation;
3. production components, entry points, styles, and tests define current behavior;
4. technical contracts, including this document, constrain new work;
5. user documentation provides context for the intended experience.

New UI must reuse the existing components, interaction patterns, and design-system foundations. Do not introduce a parallel styling architecture, a second token source, or a competing root design document.

## Stylesheet graph

Every UI window links `src/ui/styles/global.css` once from its HTML `<head>`. Entry bundles do not import CSS. `global.css` imports the shared layers in this order:

1. `tokens.css`: shared design values, semantic roles, typography roles, and theme overrides;
2. `reset.css`: document defaults, normalized controls, focus treatment, selection, and scrollbars;
3. `utilities.css`: opt-in layout, spacing, typography, color, sizing, and accessibility utilities;
4. the remaining rules in `global.css`: shared component, screen, state, and UI-mode selectors.

The HTML shells may keep the minimal sizing and first-paint styles required by their window context. They must consume shared tokens and must not become another theme or component-style source.

`src/ui/styles/__tests__/stylesheet-entry.test.ts` guards the one-link entry contract and import order. Treat a second stylesheet entry path as a graph change, not as a local convenience.

## Token and theme ownership

`src/ui/styles/tokens.css` is the shared CSS value authority. Put reusable semantic color, typography, spacing, radius, sizing, z-index, and motion decisions there. Components and utilities consume those roles. A truly local geometric detail may remain with its selector, but it must not duplicate a shared role or create a competing token vocabulary.

TAO's symbol is typed as text, `τ`. `TaoSymbols`, first in `--font-ui` and `--font-mono`, holds that one glyph and draws it as TAO's logo, in the size and colour of the text around it. An icon that shows TAO takes its logo from `taoLogo` in `src/ui/components/ecosystem/glyphs.ts`.

The base `:root` block is the Dark token set. Explicit overrides exist for `light`, `deep-subnet`, and `rich`. Theme-specific changes must preserve effective inherited values, not only declarations present in one override block.

`src/ui/lib/theme.ts` owns preference identifiers, persistence, and application to `document.documentElement.dataset.theme`:

- stored preferences are `system`, `dark`, `light`, `deep-subnet`, or `rich` under `theme_preference`;
- `system` remains the stored preference but resolves the DOM attribute to `light` or `dark` from the media query;
- the public quick cycle is `dark` → `light` → `system`;
- `deep-subnet` and `rich` are supported hidden themes and are not part of that quick cycle;
- an unknown stored value falls back to `dark`.

All UI entry points initialize the shared theme before rendering their page. Do not apply theme state independently in a component or add a second persistence key.

## UI modes and window contexts

Theme and UI mode are independent axes. Theme selects semantic values through `data-theme`; UI mode scopes layout and surface rules through `data-ui-mode`.

- Popup sets `data-ui-mode="popup"`.
- Side panel sets `data-ui-mode="sidepanel"` and renders the same main `App` as the popup.
- The wallet's own tab sets `data-ui-mode="tab"` and renders that `App` too, with the row sizes of the side panel. Its screens keep a readable column through `--_pad-x`, `data-split` on `.app-shell` marks the two columns, and a bottom sheet is a centered dialog.
- Approval sets `data-ui-mode="approval"` for approval-specific layout and surface rules.
- Ledger authorization, operation details, vault scan, and WebAuthn are standalone window contexts. They use the shared stylesheet and theme initialization without setting one of these UI-mode values; their HTML shells retain only the narrow window sizing, placement, first-paint, and component-surface exceptions required by those contexts.

When changing a shared rule, check every context that can render the affected component. Add a mode-qualified rule only when the required difference belongs to that window context.

## Task-specific DOM and CSS mapping

Do not maintain an exhaustive selector inventory. Build a bounded map for each task from current code:

1. Start at the affected screen or shared component and inspect the rendered element, classes, state attributes, and composition.
2. Use repository graph tools to find component callers, shared consumers, and related tests. Use text search for CSS selectors, data attributes, and literal values.
3. Trace the rendered hook into `global.css` or an existing utility, then trace every consumed custom property into `tokens.css` and its theme overrides.
4. Check relevant `data-ui-mode`, `data-theme`, interaction, disabled, selected, loading, and error branches. Include portals, sheets, and standalone windows when the component can render there.
5. Reuse the existing component, selector, utility, or semantic token when it already expresses the requirement. Add the smallest scoped rule or token only when no existing contract fits.
6. Record the changed DOM-to-selector-to-token path in the task evidence. Update this document only when the shared contract changes.

If a document's descriptive claim about the current implementation is stale, current production code and tests determine that implementation detail; correct the stale document in the same change. This rule does not override project invariants, higher-priority contracts, or explicit user requirements. Do not invent markup or relationships from a mockup, screenshot, or external pattern.

## Proportional verification

Choose the lowest verification level that proves the requested behavior, while still satisfying the repository completion gate:

- Run focused unit tests while iterating: the stylesheet-entry test for graph changes, theme tests for preference behavior, token/contrast tests for semantic palette changes, typography tests for type-system changes, and the closest selector regression test for component styling.
- Run `yarn c` before considering an implementation complete.
- Use `yarn c+` only when `yarn c` cannot prove browser integration, window-context behavior, or an end-to-end interaction, or when the task explicitly requires it.
- Use targeted extension runtime or visual checks when layout, responsive behavior, focus, hover, animation, clipping, or cross-window rendering cannot be established from source and unit tests. Verify every affected theme and UI mode, not only the default popup state.

Documentation changes require link, scope, and contract review. Run the documentation build
when changing published pages; use runtime tests when changing or making new claims about behavior.
