/**
 * I18n key constants for tx progress messages.
 * All user-facing strings reference `tx:` namespace keys
 * resolved at render time by `resolveTranslation`.
 */
import type { TranslatableString } from './translatable';

export const DEFAULT_LEDGER_PROMPT = 'tx:button.signLedger';
export const DEFAULT_QR_SIGNER_PROMPT = 'tx:devicePrompt.qrSigner';
export const LEDGER_SIGNING_PROMPT = 'tx:devicePrompt.ledgerSigning';

export const BUTTON_LABEL_SIGNING = 'tx:button.signing';
export const BUTTON_LABEL_CONFIRM_VAULT = 'tx:button.confirmVault';
export const BUTTON_LABEL_SUBMITTING = 'common:submitting';
export const BUTTON_LABEL_SIGN_LEDGER = 'tx:button.signLedger';
export const BUTTON_LABEL_SIGN_VAULT = 'tx:button.signVault';
export const BUTTON_LABEL_SIGN_LEDGER_TWO_STEP = 'tx:button.signLedgerTwoStep';
export const BUTTON_LABEL_SIGN_VAULT_TWO_STEP = 'tx:button.signVaultTwoStep';
export const LEDGER_TWO_STEP_HINT = 'tx:hint.ledgerTwoStep';
export const MEV_SHIELD_TWO_STEP_HINT_LEDGER = 'tx:hint.mevShieldLedgerTwoStep';
export const MEV_SHIELD_TWO_STEP_HINT_VAULT = 'tx:hint.mevShieldVaultTwoStep';

export const TRANSFER_ANNOUNCED_MESSAGE = 'tx:transfer.announced';

export const RELAY_SIGNING_TIMEOUT_ERROR = 'tx:error.relaySigningTimeout';
export const RELAY_SIGNING_CANCELLED_ERROR = 'tx:error.relaySigningCancelled';
export const WRAPPER_RETRY_SESSION_EXPIRED = 'tx:error.wrapperRetrySessionExpired';

export const MULTISIG_FUNDING_ERROR_MESSAGES = {
    balanceUnavailable: 'tx:multisigFunding.balanceUnavailable',
    insufficientFee: 'tx:multisigFunding.insufficientFee',
    insufficientFeeAndDeposit: 'tx:multisigFunding.insufficientFeeAndDeposit',
} as const;

/** The network let an order wait too long: it was dropped before anything was sent. */
export const ORDER_DROPPED_ERROR = 'tx:error.orderDropped';
/** The network let a request wait too long. */
export const SILENT_NETWORK_ERROR = 'common:silentNetwork';

/** An order is no longer the one reviewed, or its wallet was locked: it was dropped before anything was sent. */
export const ORDER_CHANGED_ERROR = 'tx:error.orderChanged';
/** What was reviewed, or the wallet that was to sign it, is no longer the same. */
export const REVIEW_CHANGED_ERROR = 'accounts:messageAuthority.changed';
/** The vault is closed to whoever reads it. */
export const WALLET_LOCKED_ERROR = 'Wallet is locked. Unlock to continue.';

/** The node refused an order once signed, which it may have passed on all the same. */
export const NODE_REFUSED_ERROR = 'tx:error.nodeRefused';
/** An order that ended without its block may have gone through: said once, before the next one of its account. */
export const EARLIER_MAY_BE_DONE_ERROR = 'tx:error.earlierMayBeDone';
/** It may still go through, beside the one that is asked. */
export const EARLIER_SETTLING_ERROR = 'tx:error.earlierSettling';
/** As one of another account of the wallet: said once. */
export const OTHER_ACCOUNT_SETTLING_ERROR = 'tx:error.otherAccountSettling';

/** No block took what an envelope opened on. */
export const INNER_NOT_INCLUDED_ERROR = 'tx:error.innerNotIncluded';

/** What an order says of an earlier one, or of itself, whatever it asked for. */
export const OPEN_ORDER_ERRORS: ReadonlySet<string | undefined> = new Set([
    NODE_REFUSED_ERROR,
    EARLIER_MAY_BE_DONE_ERROR,
    EARLIER_SETTLING_ERROR,
    OTHER_ACCOUNT_SETTLING_ERROR,
]);

/** What an order says of its end when nothing of it was sent. */
export const NOTHING_SENT: ReadonlyMap<string | undefined, string> = new Map([
    [SILENT_NETWORK_ERROR, ORDER_DROPPED_ERROR],
    [REVIEW_CHANGED_ERROR, ORDER_CHANGED_ERROR],
    [WALLET_LOCKED_ERROR, ORDER_CHANGED_ERROR],
]);

/** The node described its runtime in a way that cannot be true, so nothing is read or signed with it. */
export const CONTRADICTORY_NODE_ERROR = 'common:contradictoryNode';

export const TX_WEIGHT_ERROR_MESSAGES = {
    unavailable: 'tx:weight.unavailable',
    exceedsLimit: 'tx:weight.exceedsLimit',
    changed: 'tx:weight.changed',
} as const;

/** Shared status keys reused across all operation types. */
export const TX_STATUS_KEYS = {
    ready: 'tx:status.ready',
    broadcast: 'tx:status.broadcast',
    inBlockUnverified: 'tx:status.inBlockUnverified',
    submitting: 'tx:status.submitting',
    inBlock: 'tx:status.inBlock',
    verifyingInner: 'tx:status.verifyingInner',
    signingInner: 'tx:staking.signingInner',
    signingInnerNeutral: 'tx:status.signingInner',
    encrypting: 'tx:staking.encrypting',
    signingWrapper: 'tx:staking.signingWrapper',
    signingWrapperDevice: 'tx:staking.signingWrapperDevice',
    submittingEncrypted: 'tx:staking.submittingEncrypted',
} as const;

export interface TxProgressMessages {
    initial?: TranslatableString;
    initialDevice?: TranslatableString;
    signing: TranslatableString;
    /** Said in place of `signing` and `signingInner` while a Ledger waits for its owner. */
    signingLedger?: TranslatableString;
    submitting: TranslatableString;
    ready?: TranslatableString;
    broadcast?: TranslatableString;
    inBlockUnverified?: TranslatableString;
    inBlock?: TranslatableString;
    done?: TranslatableString;
    signingInner?: TranslatableString;
    encrypting?: TranslatableString;
    signingWrapper?: TranslatableString;
    signingWrapperDevice?: TranslatableString;
    submittingEncrypted?: TranslatableString;
    verifyingInner?: TranslatableString;
}

export type TxMessageKind =
    | 'transfer'
    | 'staking'
    | 'lock'
    | 'customExtrinsic'
    | 'proxyCreate'
    | 'proxyRevokeMultiple'
    | 'pureProxyCreate'
    | 'pureProxyDestroy'
    | 'pureProxyDestroyAnnounce'
    | 'pureProxyRevokeMultiple'
    | 'pureProxyRevokeMultipleAnnounce'
    | 'proxyAddType'
    | 'proxyAddTypeAnnounce'
    | 'multisig'
    | 'multisigApprove'
    | 'multisigCancel'
    | 'twoStepSetup'
    | 'attachProxy'
    | 'announcementExecute'
    | 'announcementCancel';

export interface BuildTxMessagesParams {
    step?: 1 | 2;
    isFinalApproval?: boolean;
    count?: number;
    proxyType?: string;
}

/** Shared defaults reused by every operation kind. */
function defaults(): Omit<TxProgressMessages, 'initial' | 'initialDevice' | 'signing'> {
    return {
        ready: TX_STATUS_KEYS.ready,
        broadcast: TX_STATUS_KEYS.broadcast,
        inBlockUnverified: TX_STATUS_KEYS.inBlockUnverified,
        verifyingInner: TX_STATUS_KEYS.verifyingInner,
        submitting: TX_STATUS_KEYS.submitting,
        inBlock: TX_STATUS_KEYS.inBlock,
        done: TX_STATUS_KEYS.inBlock,
        signingLedger: LEDGER_SIGNING_PROMPT,
    };
}

/** Single builder replacing all per-operation factory functions. */
export function buildTxMessages(kind: TxMessageKind, params?: BuildTxMessagesParams): TxProgressMessages {
    const base = defaults();

    switch (kind) {
        case 'transfer':
            return {
                ...base,
                initial: 'tx:transfer.signing',
                signing: 'tx:transfer.signing',
            };

        case 'staking':
            return {
                ...base,
                initial: 'tx:transfer.signing',
                signing: 'tx:transfer.signing',
                signingInner: TX_STATUS_KEYS.signingInner,
                encrypting: TX_STATUS_KEYS.encrypting,
                signingWrapper: TX_STATUS_KEYS.signingWrapper,
                signingWrapperDevice: TX_STATUS_KEYS.signingWrapperDevice,
                submittingEncrypted: TX_STATUS_KEYS.submittingEncrypted,
            };

        case 'lock':
            return {
                ...base,
                initial: 'tx:transfer.signing',
                signing: 'tx:transfer.signing',
            };

        case 'customExtrinsic':
            return {
                ...base,
                initial: 'tx:customExtrinsic.signing',
                initialDevice: 'tx:customExtrinsic.initialDevice',
                signing: 'tx:customExtrinsic.signing',
                submitting: 'tx:customExtrinsic.submitting',
                inBlock: 'tx:customExtrinsic.inBlock',
                done: 'tx:customExtrinsic.inBlock',
            };

        case 'proxyCreate':
            return {
                ...base,
                signing: 'tx:proxy.create.signing',
                inBlock: 'tx:proxy.create.inBlock',
                done: 'tx:proxy.create.inBlock',
            };

        case 'proxyRevokeMultiple': {
            const count = String(params?.count ?? 0);
            return {
                ...base,
                signing: { key: 'tx:proxy.revokeMultiple.signing', params: { count } },
                inBlock: { key: 'tx:proxy.revokeMultiple.inBlock', params: { count } },
                done: { key: 'tx:proxy.revokeMultiple.inBlock', params: { count } },
            };
        }

        case 'pureProxyCreate':
            return {
                ...base,
                signing: 'tx:proxy.pureCreate.signing',
                inBlock: 'tx:proxy.pureCreate.inBlock',
                done: 'tx:proxy.pureCreate.inBlock',
            };

        case 'pureProxyDestroy':
            return {
                ...base,
                signing: 'tx:proxy.pureDestroy.signing',
                inBlock: 'tx:proxy.pureDestroy.inBlock',
                done: 'tx:proxy.pureDestroy.inBlock',
            };

        case 'pureProxyDestroyAnnounce':
            return {
                ...base,
                signing: 'tx:proxy.pureDestroyAnnounce.signing',
                inBlock: 'tx:proxy.pureDestroyAnnounce.inBlock',
                done: 'tx:proxy.pureDestroyAnnounce.inBlock',
            };

        case 'pureProxyRevokeMultiple': {
            const count = String(params?.count ?? 0);
            return {
                ...base,
                signing: { key: 'tx:proxy.pureRevokeMultiple.signing', params: { count } },
                inBlock: { key: 'tx:proxy.pureRevokeMultiple.inBlock', params: { count } },
                done: { key: 'tx:proxy.pureRevokeMultiple.inBlock', params: { count } },
            };
        }

        case 'pureProxyRevokeMultipleAnnounce': {
            const count = String(params?.count ?? 0);
            return {
                ...base,
                signing: { key: 'tx:proxy.pureRevokeMultipleAnnounce.signing', params: { count } },
                inBlock: { key: 'tx:proxy.pureRevokeMultipleAnnounce.inBlock', params: { count } },
                done: { key: 'tx:proxy.pureRevokeMultipleAnnounce.inBlock', params: { count } },
            };
        }

        case 'proxyAddType': {
            const proxyType = params?.proxyType ?? '';
            return {
                ...base,
                signing: { key: 'tx:proxy.addType.signing', params: { proxyType } },
                inBlock: { key: 'tx:proxy.addType.inBlock', params: { proxyType } },
                done: { key: 'tx:proxy.addType.inBlock', params: { proxyType } },
            };
        }

        case 'proxyAddTypeAnnounce': {
            const proxyType = params?.proxyType ?? '';
            return {
                ...base,
                signing: { key: 'tx:proxy.addTypeAnnounce.signing', params: { proxyType } },
                inBlock: { key: 'tx:proxy.addTypeAnnounce.inBlock', params: { proxyType } },
                done: { key: 'tx:proxy.addTypeAnnounce.inBlock', params: { proxyType } },
            };
        }

        case 'multisig': {
            const isFinal = params?.isFinalApproval ?? false;
            return {
                ...base,
                initial: isFinal ? 'tx:multisig.initialFinal' : 'tx:multisig.initialInitiate',
                signing: isFinal ? 'tx:multisig.signingFinal' : 'tx:multisig.signingInitiate',
                submitting: 'tx:multisig.submitting',
                inBlock: 'tx:multisig.inBlock',
                done: 'tx:multisig.done',
            };
        }

        case 'multisigApprove':
            return {
                ...base,
                initial: 'tx:multisigApprove.initial',
                signing: 'tx:multisigApprove.signing',
                submitting: 'tx:multisigApprove.submitting',
                inBlock: 'tx:multisigApprove.inBlock',
                done: 'tx:multisigApprove.done',
            };

        case 'multisigCancel':
            return {
                ...base,
                initial: 'tx:multisigCancel.initial',
                signing: 'tx:multisigCancel.signing',
                submitting: 'tx:multisigCancel.submitting',
                inBlock: 'tx:multisigCancel.inBlock',
                done: 'tx:multisigCancel.inBlock',
            };

        case 'twoStepSetup': {
            const step = String(params?.step ?? 1);
            return {
                ...base,
                initial: params?.step === 2 ? 'tx:twoStepSetup.step2Initial' : 'tx:twoStepSetup.step1Initial',
                signing: { key: 'tx:twoStepSetup.signing', params: { step } },
                // It says which of the two it is.
                signingLedger: undefined,
                submitting: { key: 'tx:twoStepSetup.submitting', params: { step } },
                inBlock: { key: 'tx:twoStepSetup.inBlock', params: { step } },
                done: 'tx:twoStepSetup.done',
            };
        }

        case 'attachProxy':
            return {
                ...base,
                initial: 'tx:attachProxy.initial',
                signing: 'tx:attachProxy.signing',
                submitting: 'common:submitting',
                inBlock: 'tx:attachProxy.inBlock',
                done: 'tx:attachProxy.done',
            };

        case 'announcementExecute':
            return {
                ...base,
                initial: 'tx:announcement.executeInitial',
                signing: 'tx:announcement.signing',
                done: 'tx:announcement.executed',
                signingInner: TX_STATUS_KEYS.signingInnerNeutral,
                encrypting: TX_STATUS_KEYS.encrypting,
                signingWrapper: TX_STATUS_KEYS.signingWrapper,
                signingWrapperDevice: TX_STATUS_KEYS.signingWrapperDevice,
                submittingEncrypted: TX_STATUS_KEYS.submittingEncrypted,
            };

        case 'announcementCancel':
            return {
                ...base,
                initial: 'tx:announcement.cancelInitial',
                signing: 'tx:announcement.signing',
                done: 'tx:announcement.cancelled',
            };
    }
}

export const APPROVAL_SIGN_MESSAGES = {
    done: 'tx:approvalSign.done',
} as const;

export const APPROVAL_ERROR_MESSAGES = {
    mevCarrierWrappingUnsupported: 'tx:approvalError.mevCarrierWrappingUnsupported',
    ledgerSignerUnavailableLocked: 'tx:approvalError.ledgerSignerUnavailableLocked',
    qrSignerUnavailableLocked: 'tx:approvalError.qrSignerUnavailableLocked',
    networkMismatch: 'approval:sign.networkMismatchTitle',
    watchOnlyCannotSign: 'common:execution.watchOnlyCannotSign',
    accountCannotSign: 'common:execution.accountCannotSign',
    invalidSigningAddress: 'Invalid signing account address.',
    accountNotAuthorized: 'Account is not authorized for this origin.',
    callNotVerifiable: 'This call cannot be verified against the current runtime metadata.',
    runtimeContextChanged: 'Network runtime was updated while the request was open. Ask the dApp to resubmit.',
    regularProxyRelationshipUnavailable:
        'The selected regular proxy relationship is not valid in the current chain state.',
} as const;

export const DAPP_NOTIFY_MESSAGES = {
    submitted: 'tx:dappNotify.submitted',
    inBlock: 'tx:dappNotify.inBlock',
    finalized: 'tx:dappNotify.finalized',
} as const;

export const SIGN_REQUEST_MESSAGES: Record<string, string> = {
    ledger: 'tx:signRequest.ledger',
    qr_signer: 'tx:signRequest.qrSigner',
    software: 'tx:signRequest.software',
};
