---
title: 'Bittensor dApp Permissions'
description: 'Control which sites can see and request signatures from wallet accounts.'
---

# Sites and Permissions

Sites and Permissions lists connected dApps and requests that are still waiting for a decision.

## Manage a connected site

Select a site card to review its origin and shared accounts.

1. Select or clear the accounts the site should access.
2. Choose **Save** to update access.
3. Choose **Revoke** to disconnect the entire origin.

Sharing an account lets the site read its public address and request signatures. The wallet still asks you to approve each signature request.

## Handle a pending request

Each pending item shows its request type and remaining time. Choose **Open** to return to the approval window or **Reject** to deny it.

Home can also show a warning row and badge when a request is waiting.

## Reconnect an account

If a site cannot see an account that should be available:

1. Check that the account is supported for dApp connection in the [capability matrix](/accounts#account-capabilities).
2. Open the site card and confirm that the account is selected.
3. Save the account list.
4. If the site still uses old permissions, revoke the site, reload it, and connect again.

Also check that the dApp and wallet use the same network. Never approve a new connection merely to dismiss a warning you do not understand.

## Related pages

- [Approval Flow](./approval-flow.md)
- [Account capabilities](/accounts#account-capabilities)
- [dApp Integration](./technical/dapp-integration.md)
- [Security Model](./security-model.md)
