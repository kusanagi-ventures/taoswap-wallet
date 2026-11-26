/**
 * Centralized signer behavior map: single source of truth for all signer-specific
 * UI and backend logic. Each signer kind is a first-class citizen with its own
 * explicit entry — no binary isLedger/isExternal grouping.
 */
import { KIND } from './types';
import type { TxOperationPhase } from './types';
import type { TranslatableString } from './translatable';
import { LEDGER_APPROVAL_TIMEOUT_MS, SOFTWARE_SIGNING_TIMEOUT_MS, QR_SIGNING_TIMEOUT_MS } from './constants';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_SIGN_VAULT,
    DEFAULT_LEDGER_PROMPT,
    DEFAULT_QR_SIGNER_PROMPT,
} from './tx-messages';

export interface SignerBehavior {
    /** Whether the user must authenticate (password/passkey) before signing. */
    needsAuth: boolean;
    /** Whether this is a device-based signer requiring external user action. */
    isDevice: boolean;
    /** CSS button variant name for submit buttons. */
    buttonVariant: string;
    /** Default submit button label (idle state). */
    buttonLabel: string;
    /** Button label while signing is in progress. */
    buttonLabelLoading: string;
    /** Initial TxOperation phase when signing starts. */
    initialPhase: TxOperationPhase;
    /** How long the signing operation may run before timeout. */
    signingTimeoutMs: number;
    /** Badge type for account list display. */
    badgeType: string;
    /** Filter chip key for account filtering. */
    filterKey: string;
    /** Returns the initial progress message for device signers (or undefined). */
    initialMessage: (fallback?: TranslatableString) => TranslatableString | undefined;
    /** Maps raw signing errors to user-friendly errors. Identity by default. */
    mapError: (error: unknown) => unknown;
}

const SIGNER_BEHAVIOR: Record<string, SignerBehavior> = {
    [KIND.software]: {
        needsAuth: true,
        isDevice: false,
        buttonVariant: 'primary',
        buttonLabel: 'Submit',
        buttonLabelLoading: BUTTON_LABEL_SIGNING,
        initialPhase: 'signing',
        signingTimeoutMs: SOFTWARE_SIGNING_TIMEOUT_MS,
        badgeType: 'software',
        filterKey: 'software',
        initialMessage: () => undefined,
        mapError: (e) => e,
    },
    [KIND.dev]: {
        needsAuth: false,
        isDevice: false,
        buttonVariant: 'primary',
        buttonLabel: 'Submit',
        buttonLabelLoading: BUTTON_LABEL_SIGNING,
        initialPhase: 'signing',
        signingTimeoutMs: SOFTWARE_SIGNING_TIMEOUT_MS,
        badgeType: 'dev',
        filterKey: 'dev',
        initialMessage: () => undefined,
        mapError: (e) => e,
    },
    [KIND.ledger]: {
        needsAuth: false,
        isDevice: true,
        buttonVariant: 'ledger',
        buttonLabel: BUTTON_LABEL_SIGN_LEDGER,
        buttonLabelLoading: BUTTON_LABEL_SIGN_LEDGER,
        initialPhase: 'waiting_user',
        signingTimeoutMs: LEDGER_APPROVAL_TIMEOUT_MS,
        badgeType: 'ledger',
        filterKey: 'ledger',
        initialMessage: (fallback) => fallback ?? DEFAULT_LEDGER_PROMPT,
        mapError: (e) => e,
    },
    [KIND.qr_signer]: {
        needsAuth: false,
        isDevice: true,
        buttonVariant: 'vault',
        buttonLabel: BUTTON_LABEL_SIGN_VAULT,
        buttonLabelLoading: BUTTON_LABEL_CONFIRM_VAULT,
        initialPhase: 'waiting_user',
        signingTimeoutMs: QR_SIGNING_TIMEOUT_MS,
        badgeType: 'vault',
        filterKey: 'vault',
        initialMessage: (fallback) => fallback ?? DEFAULT_QR_SIGNER_PROMPT,
        mapError: (e) => e,
    },
};

/**
 * Returns signer behavior for an account object.
 * Falls back to software behavior for unknown/non-signable kinds.
 */
export function signerBehavior(account: { signer: { kind: string } }): SignerBehavior {
    return signerBehaviorByKind(account.signer.kind);
}

/**
 * Returns signer behavior by kind string.
 * Falls back to software behavior for unknown kinds (multisig, watch_only, etc.).
 * Fallback is safe: needsAuth=true means "ask for password" — worst case for unknown type.
 */
export function signerBehaviorByKind(kind: string): SignerBehavior {
    return SIGNER_BEHAVIOR[kind] ?? SIGNER_BEHAVIOR[KIND.software];
}
