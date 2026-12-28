---
title: 'Contributor implementation invariants'
description: 'Preserve wallet security, compatibility, shared architecture, and evidence-based verification when contributing.'
---

# Project invariants

These constraints guide contributions to the wallet. Preserve chain correctness and wallet
security, followed by public API and storage compatibility. Keep changes focused, and explain
compatibility changes and migration requirements in the pull request.

## Architecture and evidence

- Reuse existing layers and shared implementations; each business rule needs one source of truth.
- Read the affected code, callers, tests, and technical contracts before changing behavior.
- Verify runtime metadata and relevant Subtensor behavior when a change depends on chain semantics.
- Keep unrelated cleanup separate. Do not introduce unfinished production stubs or silent fallbacks.
- Use the project's PAPI stack for chain interaction and submitted transactions. Existing low-level
  Polkadot crypto, address, and Ledger utilities remain part of the implementation.

## Public contracts

- Preserve documented request, response, signing, serialization, and storage contracts unless the
  change intentionally updates them. Update documentation, compatibility tests, and migrations together.
- Distinguish the logical account from the actual signer, fee payer, proxy delegate, and multisig member.
- Use exact integer quantities for chain amounts and account for fees, deposits, and finality.
- Require user confirmation for signing and permission changes through the established approval flows.
- Keep recovery material out of logs, unencrypted persistent storage, fixtures using real accounts,
  and network requests.

## Implementation

- Put protocol values, timeouts, prefixes, and reusable constants in the existing shared modules.
- Keep source comments and identifiers in English.
- Explain new dependencies and their licensing in the pull request.
- Use stable shared values for empty arrays/objects in props and hook dependencies.
- Compare meaningful contents before effects update parent state to avoid render loops.

## UI and logging

- Reuse the shared components, CSS tokens, themes, and window-context patterns described in
  [the design system](design-system.md).
- Route user-facing copy through i18n and update every supported locale.
- Give a screen the names and links written on chain only through `src/shared/identity-links.ts`, whose
  link rules and name cases every Taoswap product shares.
- Read what a screen shows of the chain through `askUntilRead` (`src/ui/lib/ask-until-read.ts`), and balances
  through `useBalances`: what the node did not give is asked again while the screen is shown, and shown as
  unknown, never as zero.
- Present errors through the existing UI mechanism; offer retry when retry can resolve the problem.
- Keep stack traces and diagnostic dumps out of the UI.
- Use centralized logging: verbose diagnostics follow Developer Mode; errors use the established
  error path. Log handled failures before an intentional fallback, and never include secrets.

## Verification

- Tests must assert intended behavior, including relevant chain rules, rather than mirror a defect.
- Add focused automated coverage for changed behavior and update E2E tests when the user flow changes.
- Run the checks documented in [CONTRIBUTING.md](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/CONTRIBUTING.md). Report actual results and
  any checks that need an unavailable browser, hardware device, runtime, or service.
