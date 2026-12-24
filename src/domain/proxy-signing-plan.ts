/**
 * Single source of truth for dApp sign_payload proxy / pure-proxy / multisig execution semantics.
 * Used by approval signing, fee estimation, and SignRequest UI.
 */
import type { ProxyRelationship, VaultAccount, VaultAccountPublicInfo } from '../shared/types';
import { isMultisig, isPureProxy, KIND } from '../shared/types';
import type { TranslatableString } from '../shared/translatable';
import { normalizeProxyTypeName, WALLET_MANAGED_PURE_PROXY_TYPE } from './proxy';
import { hasCapability } from './capabilities';
import { accountAddressesEqual, findAccountByAddress } from '../shared/identity';
import { APPROVAL_ERROR_MESSAGES } from '../shared/tx-messages';

export type ProxyForPayload = { realAddress: string; proxyType: string; delay: number };

export type PureProxyEntry = {
    controllerAddress: string;
    proxyFor: ProxyForPayload;
    delay: number;
    relationshipId: string;
    realPaysFee: boolean;
};

export interface MultisigForPayload {
    multisigAddress: string;
    threshold: number;
    allSignatories: string[];
    signatoryAddress: string;
}

export interface MultisigDelegateEntry {
    multisigAddress: string;
    threshold: number;
    allSignatoryAddresses: string[];
    eligibleSignatories: VaultAccountPublicInfo[];
    proxyRelationship: ProxyRelationship;
}

export interface EligibleProxyRelationship {
    relationship: ProxyRelationship;
    canExecute: boolean;
    disabledReason?: TranslatableString;
}

/**
 * Messages for the two plans that cannot produce a signature at all. They are i18n keys, not prose:
 * the UI resolves them, and the approval record may outlive a locale change.
 */
/** Plan kinds that block the wizard because no signer is available yet. */
export function isIncompleteSigningPlan(kind: ProxySigningPlan['kind'] | undefined): boolean {
    return kind === 'pure_incomplete' || kind === 'multisig_incomplete';
}

export const SIGNER_MISSING_ERRORS = {
    pureProxyControllerMissing: 'common:execution.pureProxyControllerMissing',
    multisigSignatoryMissing: 'common:execution.multisigSignatoryMissing',
} as const;

/**
 * Errors that mean no key is available for the signer right now. The user clears them from inside
 * the wallet — import the controller, import a signatory — so an approval that hits one must stay
 * pending and keep its window usable.
 */
export const RECOVERABLE_SIGNER_MISSING_ERRORS: readonly string[] = [
    APPROVAL_ERROR_MESSAGES.accountCannotSign,
    SIGNER_MISSING_ERRORS.pureProxyControllerMissing,
    SIGNER_MISSING_ERRORS.multisigSignatoryMissing,
];

export function isRecoverableSignerMissingError(message: string | undefined): boolean {
    return message !== undefined && RECOVERABLE_SIGNER_MISSING_ERRORS.includes(message);
}

export const PROXY_ELIGIBILITY_ERRORS = {
    incompatibleProxyType: (proxyType: string): TranslatableString => ({
        key: 'common:proxy.incompatibleType',
        params: { proxyType },
    }),
};

export function enrichRelationshipsWithEligibility(
    relationships: readonly ProxyRelationship[],
    capabilityCheck?: (proxyType: string) => boolean,
): EligibleProxyRelationship[] {
    return relationships.map((relationship) => {
        const canExecute = !capabilityCheck || capabilityCheck(relationship.proxyType);
        return canExecute
            ? { relationship, canExecute }
            : {
                  relationship,
                  canExecute,
                  disabledReason: PROXY_ELIGIBILITY_ERRORS.incompatibleProxyType(relationship.proxyType),
              };
    });
}

/**
 * Scan vault accounts for a controller that may sign for this pure address.
 * Priority: delay=0 + 'Any' > delay=0 + other > delay>0 + 'Any' > delay>0 + other.
 */
export function findPureProxyController(
    signingAddress: string,
    accounts: readonly (VaultAccount | VaultAccountPublicInfo)[],
    relationships: ProxyRelationship[],
): { controllerAddress: string; proxyFor: ProxyForPayload; delay: number; realPaysFee: boolean } | null {
    signingAddress = findAccountByAddress(accounts, signingAddress)?.address ?? signingAddress;
    let bestMatch: {
        controllerAddress: string;
        proxyFor: ProxyForPayload;
        delay: number;
        realPaysFee: boolean;
    } | null = null;
    let bestPriority = Infinity;

    const pureRels = relationships.filter((r) => r.kind === KIND.pure_proxy && r.realAddress === signingAddress);
    for (const r of pureRels) {
        // A controller the wallet cannot act with is no controller: leaving it in would produce a
        // plan whose signer has no key, and the user would only learn that at approve time.
        if (!accounts.some((a) => a.address === r.delegateAddress && hasCapability(a, 'can_be_pure_controller')))
            continue;

        const priority = proxyPriority(r.proxyType, r.delay);

        if (priority < bestPriority) {
            bestPriority = priority;
            bestMatch = {
                controllerAddress: r.delegateAddress,
                proxyFor: { realAddress: signingAddress, proxyType: r.proxyType, delay: r.delay },
                delay: r.delay,
                realPaysFee: r.realPaysFee,
            };
            if (priority === 0) return bestMatch;
        }
    }
    return bestMatch;
}

/** The controller that may change a pure proxy itself, its types or its end: the chain takes these from `Any` alone. */
export function findPureProxyManager(
    pureAddress: string,
    accounts: readonly (VaultAccount | VaultAccountPublicInfo)[],
    relationships: readonly ProxyRelationship[],
): ReturnType<typeof findPureProxyController> {
    return findPureProxyController(
        pureAddress,
        accounts,
        relationships.filter((r) => r.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE),
    );
}

/** Returns ALL pure proxy relationships for a given pure address (including delay > 0). */
export function findAllPureProxyControllers(
    signingAddress: string,
    accounts: readonly (VaultAccount | VaultAccountPublicInfo)[],
    relationships: ProxyRelationship[],
): PureProxyEntry[] {
    signingAddress = findAccountByAddress(accounts, signingAddress)?.address ?? signingAddress;
    const controllerAddrs = new Set(
        accounts.filter((a) => hasCapability(a, 'can_be_pure_controller')).map((a) => a.address),
    );
    return relationships
        .filter(
            (r) =>
                r.kind === KIND.pure_proxy &&
                r.realAddress === signingAddress &&
                controllerAddrs.has(r.delegateAddress),
        )
        .map((r) => ({
            controllerAddress: r.delegateAddress,
            proxyFor: { realAddress: signingAddress, proxyType: r.proxyType, delay: r.delay },
            delay: r.delay,
            relationshipId: r.id,
            realPaysFee: r.realPaysFee,
        }));
}

function proxyPriority(proxyType: string, delay: number): number {
    const isAny = proxyType === WALLET_MANAGED_PURE_PROXY_TYPE;
    return delay === 0 ? (isAny ? 0 : 1) : isAny ? 2 : 3;
}

/** Of these relations, the one to act through: at once before delayed, `Any` before narrower, then the shortest delay. */
export function preferredRelation<T extends { proxyType: string; delay: number }>(
    relations: readonly T[],
): T | undefined {
    const rank = (r: T) => proxyPriority(r.proxyType, r.delay);
    return [...relations].sort((a, b) => rank(a) - rank(b) || a.delay - b.delay)[0];
}

/**
 * Scan vault accounts for the best delegate that may sign on behalf of this real address.
 * Priority: delay=0 + 'Any' > delay=0 + other > delay>0 + 'Any' > delay>0 + other.
 */
export function findBestDelegateForReal(
    realAddress: string,
    accounts: readonly (VaultAccount | VaultAccountPublicInfo)[],
    relationships: ProxyRelationship[],
): { delegateAddress: string; proxyFor: ProxyForPayload; delay: number } | null {
    realAddress = findAccountByAddress(accounts, realAddress)?.address ?? realAddress;
    let bestMatch: { delegateAddress: string; proxyFor: ProxyForPayload; delay: number } | null = null;
    let bestPriority = Infinity;

    const rels = relationships.filter((r) => r.kind === KIND.proxy && r.realAddress === realAddress);
    for (const r of rels) {
        const delegateAcct = accounts.find((a) => a.address === r.delegateAddress);
        if (!delegateAcct || !hasCapability(delegateAcct, 'can_sign')) continue;

        const priority = proxyPriority(r.proxyType, r.delay);

        if (priority < bestPriority) {
            bestPriority = priority;
            bestMatch = {
                delegateAddress: r.delegateAddress,
                proxyFor: { realAddress, proxyType: r.proxyType, delay: r.delay },
                delay: r.delay,
            };
            if (priority === 0) return bestMatch;
        }
    }
    return bestMatch;
}

/**
 * Find the best real account that this delegate can act on behalf of.
 * Priority: delay=0 + 'Any' > delay=0 + other > delay>0 + 'Any' > delay>0 + other.
 * Unlike findBestDelegateForReal, the real account does NOT need to be in the wallet.
 */
export function findBestProxiedForDelegate(
    delegateAddress: string,
    relationships: ProxyRelationship[],
): { realAddress: string; proxyType: string; delay: number } | null {
    let bestMatch: { realAddress: string; proxyType: string; delay: number } | null = null;
    let bestPriority = Infinity;

    const rels = relationships.filter((r) => r.kind === KIND.proxy && r.delegateAddress === delegateAddress);
    for (const r of rels) {
        const priority = proxyPriority(r.proxyType, r.delay);

        if (priority < bestPriority) {
            bestPriority = priority;
            bestMatch = { realAddress: r.realAddress, proxyType: r.proxyType, delay: r.delay };
            if (priority === 0) return bestMatch;
        }
    }
    return bestMatch;
}

export type ProxySigningPlan =
    | { kind: typeof KIND.direct; feePayerAddress: string }
    | {
          kind: typeof KIND.pure;
          feePayerAddress: string;
          controllerAddress: string;
          proxyFor: ProxyForPayload;
          proxyDelay: number;
          eligiblePureProxies: PureProxyEntry[];
      }
    | { kind: 'pure_incomplete'; feePayerAddress: string; signingAddress: string; knownDelegates: string[] }
    | {
          kind: typeof KIND.multisig;
          feePayerAddress: string;
          multisigAddress: string;
          signatoryAddress: string;
          threshold: number;
          allSignatories: string[];
          eligibleSignatories: VaultAccountPublicInfo[];
          proxies: EligibleProxyRelationship[];
          pureProxies: PureProxyEntry[];
          ownDelegates: EligibleProxyRelationship[];
          bestOwnDelegate: { delegateAddress: string; proxyFor: ProxyForPayload; delay: number } | null;
      }
    | {
          kind: 'pure_via_multisig';
          feePayerAddress: string;
          pureProxyAddress: string;
          proxyFor: ProxyForPayload;
          multisigAddress: string;
          signatoryAddress: string;
          threshold: number;
          allSignatories: string[];
          eligibleSignatories: VaultAccountPublicInfo[];
          eligiblePureProxies: PureProxyEntry[];
      }
    | { kind: 'multisig_incomplete'; feePayerAddress: string; multisigAddress: string; signatories: string[] }
    | {
          kind: 'real_with_delegates';
          feePayerAddress: string;
          bestDelegate: { delegateAddress: string; proxyFor: ProxyForPayload; delay: number } | null;
          allDelegates: EligibleProxyRelationship[];
          multisigDelegates: MultisigDelegateEntry[];
      }
    | {
          kind: 'delegate_for_reals';
          feePayerAddress: string;
          proxiedAccounts: EligibleProxyRelationship[];
          bestProxied: { realAddress: string; proxyType: string; delay: number };
      }
    | {
          kind: 'regular_proxy_options';
          feePayerAddress: string;
          executeViaDelegate: ExecuteViaDelegatePlanGroup;
          actOnBehalf: ActOnBehalfPlanGroup;
      };

export type ExecuteViaDelegatePlanGroup = {
    bestDelegate: { delegateAddress: string; proxyFor: ProxyForPayload; delay: number } | null;
    allDelegates: EligibleProxyRelationship[];
    multisigDelegates: MultisigDelegateEntry[];
};

export type ActOnBehalfPlanGroup = {
    proxiedAccounts: EligibleProxyRelationship[];
    bestProxied: { realAddress: string; proxyType: string; delay: number } | null;
};

const EMPTY_EXECUTE_VIA_DELEGATE_GROUP: ExecuteViaDelegatePlanGroup = {
    bestDelegate: null,
    allDelegates: [],
    multisigDelegates: [],
};

const EMPTY_ACT_ON_BEHALF_GROUP: ActOnBehalfPlanGroup = {
    proxiedAccounts: [],
    bestProxied: null,
};

/** Execute-via-delegate routes from any proxy plan kind (for approval UI). */
export function getExecuteViaDelegateGroup(plan: ProxySigningPlan | null): ExecuteViaDelegatePlanGroup {
    if (!plan) return EMPTY_EXECUTE_VIA_DELEGATE_GROUP;
    if (plan.kind === 'real_with_delegates') {
        return {
            bestDelegate: plan.bestDelegate,
            allDelegates: plan.allDelegates,
            multisigDelegates: plan.multisigDelegates,
        };
    }
    if (plan.kind === 'regular_proxy_options') {
        return plan.executeViaDelegate;
    }
    return EMPTY_EXECUTE_VIA_DELEGATE_GROUP;
}

/** Act-on-behalf routes from any proxy plan kind (for approval UI). */
export function getActOnBehalfGroup(plan: ProxySigningPlan | null): ActOnBehalfPlanGroup {
    if (!plan) return EMPTY_ACT_ON_BEHALF_GROUP;
    if (plan.kind === 'delegate_for_reals') {
        return { proxiedAccounts: plan.proxiedAccounts, bestProxied: plan.bestProxied };
    }
    if (plan.kind === 'regular_proxy_options') {
        return plan.actOnBehalf;
    }
    return EMPTY_ACT_ON_BEHALF_GROUP;
}

function isInWalletRegularSoftwareAccount(account: VaultAccountPublicInfo | undefined): boolean {
    return Boolean(account && !isPureProxy(account) && !isMultisig(account));
}

function buildExecuteViaDelegateGroup(
    signingAddress: string,
    accounts: readonly VaultAccountPublicInfo[],
    relationships: ProxyRelationship[],
    effectiveRels: ProxyRelationship[],
    proxyCapabilityCheck?: (proxyType: string) => boolean,
): ExecuteViaDelegatePlanGroup | null {
    const realDelegateRels = effectiveRels.filter(
        (r) =>
            r.kind === KIND.proxy &&
            r.realAddress === signingAddress &&
            accounts.some((a) => a.address === r.delegateAddress && hasCapability(a, 'can_sign')),
    );

    const multisigDelegateRels = effectiveRels.filter(
        (r) =>
            r.kind === KIND.proxy &&
            r.realAddress === signingAddress &&
            accounts.some((a) => a.address === r.delegateAddress && a.signer.kind === KIND.multisig),
    );
    const multisigDelegates: MultisigDelegateEntry[] = multisigDelegateRels
        .map((r) => {
            const acct = accounts.find((a) => a.address === r.delegateAddress);
            if (!acct || acct.signer.kind !== KIND.multisig) return null;
            const { signatories, threshold } = acct.signer;
            const eligible = signatories
                .map((addr) => accounts.find((a) => a.address === addr))
                .filter((a): a is VaultAccountPublicInfo => !!a && hasCapability(a, 'can_sign'));
            if (eligible.length === 0) return null;
            return {
                multisigAddress: r.delegateAddress,
                threshold,
                allSignatoryAddresses: signatories,
                eligibleSignatories: eligible,
                proxyRelationship: r,
            };
        })
        .filter((d): d is MultisigDelegateEntry => d !== null);

    if (realDelegateRels.length === 0 && multisigDelegates.length === 0) {
        return null;
    }

    const allDelegateRels = relationships.filter(
        (r) =>
            r.kind === KIND.proxy &&
            r.realAddress === signingAddress &&
            accounts.some((a) => {
                if (a.address !== r.delegateAddress) return false;
                if (hasCapability(a, 'can_sign')) return true;
                if (a.signer.kind !== KIND.multisig) return false;
                return a.signer.signatories.some((addr) =>
                    accounts.some((acc) => acc.address === addr && hasCapability(acc, 'can_sign')),
                );
            }),
    );

    return {
        bestDelegate: findBestDelegateForReal(signingAddress, accounts, effectiveRels),
        allDelegates: enrichRelationshipsWithEligibility(allDelegateRels, proxyCapabilityCheck),
        multisigDelegates,
    };
}

function buildActOnBehalfGroup(
    signingAddress: string,
    relationships: ProxyRelationship[],
    effectiveRels: ProxyRelationship[],
    proxyCapabilityCheck?: (proxyType: string) => boolean,
): ActOnBehalfPlanGroup | null {
    const delegateProxiedRels = relationships.filter(
        (r) => r.kind === KIND.proxy && r.delegateAddress === signingAddress && r.realAddress !== r.delegateAddress,
    );
    if (delegateProxiedRels.length === 0) {
        return null;
    }

    const eligibleProxiedRels = effectiveRels.filter(
        (r) => r.kind === KIND.proxy && r.delegateAddress === signingAddress && r.realAddress !== r.delegateAddress,
    );
    const bestProxied =
        findBestProxiedForDelegate(signingAddress, eligibleProxiedRels) ??
        findBestProxiedForDelegate(signingAddress, delegateProxiedRels);

    return {
        proxiedAccounts: enrichRelationshipsWithEligibility(delegateProxiedRels, proxyCapabilityCheck),
        bestProxied,
    };
}

/**
 * Classifies how a sign_payload call relates to proxy execution for UI and fee preview.
 * Does not apply user checkbox state — use resolveSignPayloadExecution for final signer/proxyFor.
 */
export function buildProxySigningPlan(
    signingAddress: string,
    accounts: readonly VaultAccountPublicInfo[],
    methodHex: string,
    relationships: ProxyRelationship[],
    isAlreadyProxyCall: boolean,
    proxyCapabilityCheck?: (proxyType: string) => boolean,
): ProxySigningPlan {
    signingAddress = findAccountByAddress(accounts, signingAddress)?.address ?? signingAddress;
    const signingAccount = accounts.find((a) => a.address === signingAddress);

    if (!methodHex) {
        return { kind: KIND.direct, feePayerAddress: signingAddress };
    }

    const effectiveRels = proxyCapabilityCheck
        ? relationships.filter((r) => proxyCapabilityCheck(r.proxyType))
        : relationships;

    const pureRes = findPureProxyController(signingAddress, accounts, effectiveRels);
    if (pureRes) {
        const allPure = findAllPureProxyControllers(signingAddress, accounts, effectiveRels);
        const sameControllerPure = allPure.filter((p) => p.controllerAddress === pureRes.controllerAddress);

        const controllerAccount = accounts.find((a) => a.address === pureRes.controllerAddress);
        if (controllerAccount?.signer.kind === KIND.multisig) {
            const { signatories, threshold } = controllerAccount.signer;
            const eligibleSignatories = accounts.filter(
                (a) => signatories.includes(a.address) && hasCapability(a, 'can_sign'),
            );

            if (eligibleSignatories.length === 0) {
                return {
                    kind: 'multisig_incomplete',
                    feePayerAddress: signingAddress,
                    multisigAddress: pureRes.controllerAddress,
                    signatories,
                };
            }

            return {
                kind: 'pure_via_multisig',
                feePayerAddress: pureRes.realPaysFee ? signingAddress : eligibleSignatories[0].address,
                pureProxyAddress: signingAddress,
                proxyFor: pureRes.proxyFor,
                multisigAddress: pureRes.controllerAddress,
                signatoryAddress: eligibleSignatories[0].address,
                threshold,
                allSignatories: signatories,
                eligibleSignatories,
                eligiblePureProxies: sameControllerPure,
            };
        }

        return {
            kind: KIND.pure,
            feePayerAddress: pureRes.realPaysFee ? signingAddress : pureRes.controllerAddress,
            controllerAddress: pureRes.controllerAddress,
            proxyFor: pureRes.proxyFor,
            proxyDelay: pureRes.delay,
            eligiblePureProxies: sameControllerPure,
        };
    }

    if (signingAccount && isPureProxy(signingAccount)) {
        const knownDelegates = relationships
            .filter((r) => r.kind === KIND.pure_proxy && r.realAddress === signingAddress)
            .map((r) => r.delegateAddress);
        return { kind: 'pure_incomplete', feePayerAddress: signingAddress, signingAddress, knownDelegates };
    }

    if (signingAccount && signingAccount.signer.kind === KIND.multisig) {
        const { signatories, threshold } = signingAccount.signer;
        const eligibleSignatories = accounts.filter(
            (a) => signatories.includes(a.address) && hasCapability(a, 'can_sign'),
        );

        if (eligibleSignatories.length === 0) {
            return {
                kind: 'multisig_incomplete',
                feePayerAddress: signingAddress,
                multisigAddress: signingAddress,
                signatories,
            };
        }

        // Signatory selection is mandatory — without it the multisig cannot sign at all — but the
        // extra routes on top of it are optional, so a call the dApp already wrapped drops them.
        const allProxies = isAlreadyProxyCall
            ? []
            : relationships.filter((r) => r.kind === KIND.proxy && r.delegateAddress === signingAddress);
        const allOwnDelegates = isAlreadyProxyCall
            ? []
            : relationships.filter(
                  (r) =>
                      r.kind === KIND.proxy &&
                      r.realAddress === signingAddress &&
                      accounts.some((a) => a.address === r.delegateAddress && hasCapability(a, 'can_sign')),
              );
        const pureProxies: PureProxyEntry[] = isAlreadyProxyCall
            ? []
            : effectiveRels
                  .filter((r) => r.kind === KIND.pure_proxy && r.delegateAddress === signingAddress)
                  .map((r) => ({
                      controllerAddress: signingAddress,
                      proxyFor: { realAddress: r.realAddress, proxyType: r.proxyType, delay: r.delay },
                      delay: r.delay,
                      relationshipId: r.id,
                      realPaysFee: r.realPaysFee,
                  }));
        const bestOwnDelegate = isAlreadyProxyCall
            ? null
            : findBestDelegateForReal(signingAddress, accounts, effectiveRels);

        return {
            kind: KIND.multisig,
            feePayerAddress: eligibleSignatories[0].address,
            multisigAddress: signingAddress,
            signatoryAddress: eligibleSignatories[0].address,
            threshold,
            allSignatories: signatories,
            eligibleSignatories,
            proxies: enrichRelationshipsWithEligibility(allProxies, proxyCapabilityCheck),
            pureProxies,
            ownDelegates: enrichRelationshipsWithEligibility(allOwnDelegates, proxyCapabilityCheck),
            bestOwnDelegate,
        };
    }

    // Optional routes only: a call the dApp already wrapped in `proxy.proxy` / `proxy.proxyAnnounced`
    // still signs directly, so offering another wrapper on top would be a choice, not a necessity.
    // Mandatory routes above (pure, multisig and their incomplete forms) are never suppressed —
    // they are the only way a signature can exist for those accounts.
    const executeViaDelegate = isAlreadyProxyCall
        ? null
        : buildExecuteViaDelegateGroup(signingAddress, accounts, relationships, effectiveRels, proxyCapabilityCheck);
    const actOnBehalf = isAlreadyProxyCall
        ? null
        : buildActOnBehalfGroup(signingAddress, relationships, effectiveRels, proxyCapabilityCheck);

    if (isInWalletRegularSoftwareAccount(signingAccount)) {
        if (executeViaDelegate || actOnBehalf) {
            return {
                kind: 'regular_proxy_options' as const,
                feePayerAddress: signingAddress,
                executeViaDelegate: executeViaDelegate ?? EMPTY_EXECUTE_VIA_DELEGATE_GROUP,
                actOnBehalf: actOnBehalf ?? EMPTY_ACT_ON_BEHALF_GROUP,
            };
        }
        return { kind: KIND.direct, feePayerAddress: signingAddress };
    }

    if (executeViaDelegate) {
        return {
            kind: 'real_with_delegates' as const,
            feePayerAddress: signingAddress,
            bestDelegate: executeViaDelegate.bestDelegate,
            allDelegates: executeViaDelegate.allDelegates,
            multisigDelegates: executeViaDelegate.multisigDelegates,
        };
    }

    if (actOnBehalf?.bestProxied) {
        return {
            kind: 'delegate_for_reals' as const,
            feePayerAddress: signingAddress,
            proxiedAccounts: actOnBehalf.proxiedAccounts,
            bestProxied: actOnBehalf.bestProxied,
        };
    }

    return { kind: KIND.direct, feePayerAddress: signingAddress };
}

export interface SignPayloadExecution {
    effectiveSignerAddress: string;
    effectiveProxyFor: ProxyForPayload | undefined;
    effectiveMultisigFor: MultisigForPayload | undefined;
}

/**
 * Resolves signer, proxy wrapper, and multisig wrapper for approval / signing.
 * @param userProxyFor — from UI when delegate/pure proxy is selected.
 * @param userSignatory — from UI when a specific multisig signatory is selected.
 * @param userDelegateAddress — from UI, the delegate chosen for 'real_with_delegates', multisig or not, or the
 *   controller shown for a pure proxy.
 */
export function resolveSignPayloadExecution(
    signingAddress: string,
    accounts: readonly (VaultAccount | VaultAccountPublicInfo)[],
    methodHex: string,
    userProxyFor: ProxyForPayload | undefined,
    relationships: ProxyRelationship[],
    userSignatory?: string,
    userDelegateAddress?: string,
    isAlreadyProxyCall?: boolean,
    proxyCapabilityCheck?: (proxyType: string) => boolean,
): SignPayloadExecution {
    signingAddress = findAccountByAddress(accounts, signingAddress)?.address ?? signingAddress;
    const plan = buildProxySigningPlan(
        signingAddress,
        accounts as VaultAccountPublicInfo[],
        methodHex,
        relationships,
        isAlreadyProxyCall ?? false,
        proxyCapabilityCheck,
    );

    const controller =
        plan.kind === KIND.pure
            ? plan.controllerAddress
            : plan.kind === 'pure_via_multisig'
              ? plan.multisigAddress
              : undefined;
    if (controller && userDelegateAddress && !accountAddressesEqual(controller, userDelegateAddress)) {
        throw new Error(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
    }

    if (plan.kind === KIND.pure) {
        const effectiveProxyFor = userProxyFor ?? plan.proxyFor;
        return {
            effectiveSignerAddress: plan.controllerAddress,
            effectiveProxyFor,
            effectiveMultisigFor: undefined,
        };
    }

    if (plan.kind === 'pure_incomplete') {
        throw new Error(SIGNER_MISSING_ERRORS.pureProxyControllerMissing);
    }

    if (plan.kind === KIND.multisig) {
        if (userDelegateAddress && userProxyFor) {
            return {
                effectiveSignerAddress: userDelegateAddress,
                effectiveProxyFor: userProxyFor,
                effectiveMultisigFor: undefined,
            };
        }
        const signatoryAddress = userSignatory ?? plan.signatoryAddress;
        return {
            effectiveSignerAddress: signatoryAddress,
            effectiveProxyFor: userProxyFor,
            effectiveMultisigFor: {
                multisigAddress: plan.multisigAddress,
                threshold: plan.threshold,
                allSignatories: plan.allSignatories,
                signatoryAddress,
            },
        };
    }

    if (plan.kind === 'pure_via_multisig') {
        const signatoryAddress = userSignatory ?? plan.signatoryAddress;
        const effectiveProxyFor = userProxyFor ?? plan.proxyFor;
        return {
            effectiveSignerAddress: signatoryAddress,
            effectiveProxyFor,
            effectiveMultisigFor: {
                multisigAddress: plan.multisigAddress,
                threshold: plan.threshold,
                allSignatories: plan.allSignatories,
                signatoryAddress,
            },
        };
    }

    if (plan.kind === 'multisig_incomplete') {
        throw new Error(SIGNER_MISSING_ERRORS.multisigSignatoryMissing);
    }

    const actsForAnother = userProxyFor && !accountAddressesEqual(userProxyFor.realAddress, signingAddress);
    if (!userSignatory && !userDelegateAddress && !actsForAnother) {
        return {
            effectiveSignerAddress: signingAddress,
            effectiveProxyFor: undefined,
            effectiveMultisigFor: undefined,
        };
    }

    // A route was chosen: it signs, or nothing does. The account never signs in its place.
    const { allDelegates, multisigDelegates } = getExecuteViaDelegateGroup(plan);
    if (userProxyFor && userSignatory) {
        // An account may sit in several of the multisigs, and a multisig hold several grants.
        const chosen = multisigDelegates.filter(
            ({ multisigAddress, eligibleSignatories, proxyRelationship }) =>
                eligibleSignatories.some((s) => s.address === userSignatory) &&
                (!userDelegateAddress || accountAddressesEqual(multisigAddress, userDelegateAddress)) &&
                normalizeProxyTypeName(proxyRelationship.proxyType) ===
                    normalizeProxyTypeName(userProxyFor.proxyType) &&
                proxyRelationship.delay === userProxyFor.delay,
        );
        if (chosen.length === 1) {
            return {
                effectiveSignerAddress: userSignatory,
                effectiveProxyFor: userProxyFor,
                effectiveMultisigFor: {
                    multisigAddress: chosen[0].multisigAddress,
                    threshold: chosen[0].threshold,
                    allSignatories: chosen[0].allSignatoryAddresses,
                    signatoryAddress: userSignatory,
                },
            };
        }
    } else if (userProxyFor && userDelegateAddress) {
        if (allDelegates.some((d) => accountAddressesEqual(d.relationship.delegateAddress, userDelegateAddress))) {
            return {
                effectiveSignerAddress: userDelegateAddress,
                effectiveProxyFor: userProxyFor,
                effectiveMultisigFor: undefined,
            };
        }
    } else if (actsForAnother && (plan.kind === 'delegate_for_reals' || plan.kind === 'regular_proxy_options')) {
        return {
            effectiveSignerAddress: signingAddress,
            effectiveProxyFor: userProxyFor,
            effectiveMultisigFor: undefined,
        };
    }
    throw new Error(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
}
