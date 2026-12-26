---
title: 'Site permission implementation'
description: 'Understand canonical account identity, fail-closed permission projection, and vault reconciliation.'
---

# Site Permissions

This document describes the current site-permission architecture. The encrypted vault is the persistent authority; public permission state is a fail-closed projection used while the Manifest V3 service worker or vault is locked.

## Identity

Site permissions are evaluated by canonical 32-byte AccountId, not by formatted SS58 text.

- `getSs58AddressInfo` from PAPI v2 parses SS58 input.
- Only 32-byte public keys are accepted.
- PAPI v2 `toHex` produces the canonical identifier.
- Different SS58 prefixes for the same public key resolve to the same AccountId.
- Raw hexadecimal input, invalid SS58, and ambiguous duplicate wallet rows are rejected.

The logical account requested by a dApp remains distinct from the actual software, Ledger, QR, proxy-controller, or multisig signer.

## Persistent and derived state

The encrypted vault stores origin permissions against internal wallet account ids. `PermissionStateStore` is the only reader and writer of the public `permissionState` storage key.

```ts
interface PermissionStateEnvelopeV2 {
    version: 2;
    revision: number;
    sites: AuthorizedSitesCache;
    pending: PendingPermissionMutationV1 | null;
}

interface PendingPermissionMutationV1 {
    version: 1;
    operationId: string;
    baseRevision: number;
    targetRevision: number;
    restrictiveSites: AuthorizedSitesCache;
    revocations: PermissionRevocation[];
    approvalPolicy: 'matching_pending' | 'all_pending';
    baseVaultFingerprint: string | null;
    targetVaultFingerprint: string | null;
}
```

`sites` is the latest published public projection. `restrictiveSites` is the intersection of old and target access. Vault fingerprints let reconciliation determine whether the encrypted base or target vault was persisted before a service-worker interruption.

The public account, proxy-relationship, network, and permission caches contain no private key or seed phrase. They are derived state and must never grant more access than the encrypted vault.

## Effective access

dApp reads use the effective permission projection:

- before commit: no more than the intersection of base and target access;
- after commit in the current unlocked process: the committed target projection;
- after an interrupted or locked restart: persisted sites intersected with the restrictive pending projection;
- after successful reconciliation: the projection derived from the persisted encrypted vault.

Popup site management reads authoritative permissions from the unlocked vault. dApp APIs never use popup state as an authorization source.

## Mutation protocol

`PermissionCoordinator` is the only path allowed to change the effective permission set.

1. Reconcile an earlier pending mutation.
2. Decrypt the persisted vault and build the target vault without changing live memory.
3. Derive base, target, restrictive, and revocation projections.
4. Persist the restrictive pending barrier.
5. Persist the encrypted target vault. This storage write is the commit point.
6. Replace unlocked memory with the committed target, unless the wallet was locked meanwhile: a write never reopens it.
7. Cancel only matching pending approvals.
8. Persist locked-mode public caches.
9. Publish target sites while retaining the pending record.
10. Re-read and validate the operation and revisions.
11. Clear pending state and the reconciliation alarm.

An error before the encrypted-vault commit point returns failure and does not change the vault. An error after commit does not roll back the vault: access remains restricted, reconciliation is scheduled, and the saved operation returns success.

## Approval ordering

`ApprovalRequestStore` serializes approval persistence and permission barriers.

- Full origin revocation cancels pending connect, `signRaw`, and `signPayload` requests for that origin.
- Partial account revocation cancels only matching pending signing requests.
- Completed `approved`, `rejected`, and `error` results are not changed.
- A result persisted before the durable barrier remains available.
- A barrier persisted before a late signing result prevents that result from becoming approved.

## Wallet lifecycle

Wallet creation, replacement, restore, deletion, account removal, Pure Proxy cleanup, and Developer Mode account removal use the same vault queue and permission coordinator when effective access can change.

On locked startup, unresolved pending state remains restrictive. Password and passkey unlock complete permission reconciliation before unlocked state is exposed.
Plaintext v1 migration uses the same queued mutation protocol after successful
decryption, including restored-session reconciliation. Its encrypted-vault write
is the commit point, with the same pending fingerprints and restart behavior.

New software SDK profiles are valid public account types only with
`signerKind: 'software'`. Their recovery is re-derived and matched to canonical
AccountId before vault activation or persistence. Recovery data never enters the
public permission projection; Ledger and QR profiles remain legacy-only.

## Signing requests

A site gets a signature only from an account it is connected to. The account it names is checked when the request is created and again when it is approved, whatever proxy or multisig signs for it. Approving a signature connects no other account: only the connection request and the site's page in the wallet do.

## Implementation sources

- `src/background/permissions/identity.ts`
- `src/background/permissions/model.ts`
- `src/background/permissions/store.ts`
- `src/background/permissions/coordinator.ts`
- `src/background/approval-request-store.ts`
- `src/background/controller/approval.ts`
- `src/domain/vault.ts`
