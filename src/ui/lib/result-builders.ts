/**
 * Builders for OperationResultScreen — single source of truth for result layout and explorer links.
 */
import { formatDelayedProxyResultMessage, formatStakingDelayedAnnouncementMessage } from '../../shared/proxy-timelock';
import { i18n } from '../../i18n';
import { blockExplorerUrl, txExplorerUrl } from '../../shared/links';
import { resolveAddressLabel } from './format';
import { networkOf } from './order-networks';
import type { OperationDetailsParams, ViewOnChainVariant } from '../../shared/operation-details';
export interface OperationResultAction {
    label: string;
    variant?: 'primary' | 'secondary';
    fullWidth?: boolean;
    onClick: () => void | Promise<void>;
}

export type OperationResultTone = 'success' | 'warning' | 'error' | 'pending';

export interface ResultNetworkContext {
    genesisHash: string;
    rpcEndpoint: string;
}

export interface OperationResultHash {
    kind: 'tx' | 'block';
    hash: string;
    url?: string;
    labelPrefix: string;
    copyAriaLabel: string;
}

export interface OperationResultDetail {
    label?: string;
    value: string;
    copyable?: boolean;
    copyValue?: string;
    truncate?: { head: number; tail: number };
    className?: string;
}

export interface OperationResultSection {
    tone: OperationResultTone;
    title: string;
    message?: string;
    hashes?: OperationResultHash[];
    error?: string;
}

export interface OperationResultItem {
    tone: 'success' | 'error';
    txHash?: string;
    txUrl?: string;
    blockHash?: string;
    blockUrl?: string;
    error?: string;
}

export interface OperationResultModel {
    tone: OperationResultTone;
    title?: string;
    message?: string;
    hashes?: OperationResultHash[];
    details?: OperationResultDetail[];
    sections?: OperationResultSection[];
    items?: OperationResultItem[];
    error?: string;
    /** When present, the screen offers an "Inspect on chain" entry for this operation. */
    inspect?: OperationDetailsParams;
}

export interface OperationResultScreenProps {
    txOperation?: import('../../shared/types').TxOperationStatus | null;
    headerTitle: string;
    showBack?: boolean;
    /** When true, Header back follows canGoBack (stake wizard). Default false hides back. */
    useNavStackBack?: boolean;
    onBack?: () => void;
    model: OperationResultModel;
    primaryAction?: OperationResultAction;
    secondaryActions?: OperationResultAction[];
    /** Full popup screen (default) or embedded approval wizard step. */
    layout?: 'screen' | 'wizard';
    footerButtonSize?: 'sm' | 'md';
}

function normalizeHash(hash: string | undefined | null): string | undefined {
    const trimmed = hash?.trim();
    return trimmed ? trimmed : undefined;
}

function buildHashRow(kind: 'tx' | 'block', hash: string, url?: string): OperationResultHash {
    return {
        kind,
        hash,
        url,
        labelPrefix:
            kind === 'tx' ? i18n.t('common:operationResult.txLabel') : i18n.t('common:operationResult.blockLabel'),
        copyAriaLabel:
            kind === 'tx'
                ? i18n.t('common:operationResult.copyTxAriaLabel')
                : i18n.t('common:operationResult.copyBlockAriaLabel'),
    };
}

function hashRowsFromParts(
    txHash?: string,
    txUrl?: string,
    blockHash?: string,
    blockUrl?: string,
): OperationResultHash[] {
    const rows: OperationResultHash[] = [];
    if (txHash) rows.push(buildHashRow('tx', txHash, txUrl));
    if (blockHash) rows.push(buildHashRow('block', blockHash, blockUrl));
    return rows;
}

export function buildResultHashes(
    network: ResultNetworkContext,
    txHash?: string,
    blockHash?: string,
): OperationResultHash[] {
    const tx = normalizeHash(txHash);
    const block = normalizeHash(blockHash);
    const { genesisHash, rpcEndpoint } = networkOf(tx, network);
    return hashRowsFromParts(
        tx,
        tx ? txExplorerUrl(tx, genesisHash, rpcEndpoint) : undefined,
        block,
        block ? blockExplorerUrl(block, genesisHash, rpcEndpoint) : undefined,
    );
}

export function buildHashRowsFromPrefetchedUrls(params: {
    txHash?: string;
    txUrl?: string;
    blockHash?: string;
    blockUrl?: string;
}): OperationResultHash[] {
    return hashRowsFromParts(
        normalizeHash(params.txHash),
        params.txUrl,
        normalizeHash(params.blockHash),
        params.blockUrl,
    );
}

/**
 * Build an address detail row: resolves to account name if known, otherwise
 * truncates. Always copyable with the full SS58 address.
 */
export function buildAddressDetail(
    address: string,
    accounts: ReadonlyArray<{ address: string; label: string }>,
    options?: { className?: string },
): OperationResultDetail {
    return {
        value: resolveAddressLabel(address, accounts, 8, 6),
        copyValue: address,
        copyable: true,
        className: options?.className ?? 'result-hash u-text-center u-break-all u-color-2 u-px-2 u-mt-3',
    };
}

/**
 * Build the params for the "Inspect on chain" tab, or undefined when the block
 * cannot be inspected (missing tx/block hash or network context). Both hashes and
 * a full network context are required to render the page and its explorer links.
 */
export function buildInspectParams(params: {
    variant: ViewOnChainVariant;
    network: ResultNetworkContext;
    txHash?: string;
    blockHash?: string;
    innerTxHash?: string;
    innerError?: string;
}): OperationDetailsParams | undefined {
    const txHash = normalizeHash(params.txHash);
    const blockHash = normalizeHash(params.blockHash);
    const { genesisHash, rpcEndpoint } = networkOf(txHash, params.network);
    if (!txHash || !blockHash || !genesisHash || !rpcEndpoint) return undefined;

    const innerTxHash = normalizeHash(params.innerTxHash);
    const innerError = params.innerError?.trim() || undefined;

    return {
        variant: params.variant,
        txHash,
        blockHash,
        genesisHash,
        rpcEndpoint,
        ...(innerTxHash ? { innerTxHash } : {}),
        ...(innerError ? { innerError } : {}),
    };
}

function batchItemFromResultHashes(hashes: OperationResultHash[]): OperationResultItem {
    const txRow = hashes.find((row) => row.kind === 'tx');
    const blockRow = hashes.find((row) => row.kind === 'block');
    return {
        tone: 'success',
        txHash: txRow?.hash,
        txUrl: txRow?.url,
        blockHash: blockRow?.hash,
        blockUrl: blockRow?.url,
    };
}

function baseScreenProps(
    params: Pick<
        OperationResultScreenProps,
        'headerTitle' | 'showBack' | 'onBack' | 'primaryAction' | 'secondaryActions'
    >,
    model: OperationResultModel,
): OperationResultScreenProps {
    return { ...params, model };
}

export function buildSingleResult(params: {
    headerTitle: string;
    showBack?: boolean;
    onBack?: () => void;
    tone: OperationResultTone;
    title: string;
    message?: string;
    txHash?: string;
    blockHash?: string;
    network: ResultNetworkContext;
    details?: OperationResultDetail[];
    error?: string;
    innerTxHash?: string;
    primaryAction?: OperationResultAction;
    secondaryActions?: OperationResultAction[];
}): OperationResultScreenProps {
    return baseScreenProps(params, {
        tone: params.tone,
        title: params.title,
        message: params.message,
        hashes: buildResultHashes(params.network, params.txHash, params.blockHash),
        details: params.details,
        error: params.error,
        inspect: buildInspectParams({
            variant: params.innerTxHash ? 'mevShield' : 'single',
            network: params.network,
            txHash: params.txHash,
            blockHash: params.blockHash,
            innerTxHash: params.innerTxHash,
            innerError: params.innerTxHash && params.error,
        }),
    });
}

export function buildAnnouncementResult(params: {
    headerTitle: string;
    showBack?: boolean;
    onBack?: () => void;
    title: string;
    message?: string;
    txHash?: string;
    blockHash?: string;
    network: ResultNetworkContext;
    details?: OperationResultDetail[];
    primaryAction?: OperationResultAction;
    secondaryActions?: OperationResultAction[];
}): OperationResultScreenProps {
    return buildSingleResult({ ...params, tone: 'pending' });
}

export function buildErrorResult(params: {
    headerTitle: string;
    showBack?: boolean;
    onBack?: () => void;
    tone: 'warning' | 'error';
    title: string;
    message?: string;
    txHash?: string;
    blockHash?: string;
    network: ResultNetworkContext;
    details?: OperationResultDetail[];
    error?: string;
    innerTxHash?: string;
    primaryAction?: OperationResultAction;
    secondaryActions?: OperationResultAction[];
}): OperationResultScreenProps {
    return buildSingleResult(params);
}

export function buildNestedResult(params: {
    headerTitle: string;
    showBack?: boolean;
    onBack?: () => void;
    variant: 'pureProxy' | 'mevShield';
    txHash?: string;
    blockHash?: string;
    innerTxHash?: string;
    innerError?: string;
    network: ResultNetworkContext;
    mevDelayedProxy?: { proxyDelay: number; blockTimeSeconds: number };
    primaryAction?: OperationResultAction;
    secondaryActions?: OperationResultAction[];
}): OperationResultScreenProps {
    const outerBlock = normalizeHash(params.blockHash);
    const outerHashes = buildResultHashes(params.network, params.txHash, outerBlock);
    const innerTx = normalizeHash(params.innerTxHash);

    const outerTitle =
        params.variant === 'pureProxy'
            ? i18n.t('common:operationResult.extrinsicSubmitted')
            : i18n.t('common:operationResult.wrapperSubmitted');

    let innerTone: OperationResultTone = params.innerError ? 'error' : 'success';
    let innerTitle: string;
    let innerMessage: string | undefined;

    if (params.variant === 'pureProxy') {
        innerTitle = params.innerError
            ? i18n.t('common:operationResult.innerOperationFailed')
            : i18n.t('common:operationResult.innerOperationExecuted');
    } else if (params.mevDelayedProxy && params.mevDelayedProxy.proxyDelay > 0) {
        innerTone = 'success';
        innerTitle = i18n.t('common:operationResult.announcementSubmitted');
        innerMessage = formatStakingDelayedAnnouncementMessage(
            params.mevDelayedProxy.proxyDelay,
            params.mevDelayedProxy.blockTimeSeconds,
        );
    } else {
        innerTitle = params.innerError
            ? i18n.t('common:operationResult.innerTransactionFailed')
            : i18n.t('common:operationResult.innerTransactionVerified');
    }

    const innerHashes = innerTx
        ? buildResultHashes(params.network, innerTx, outerBlock)
        : buildResultHashes(params.network, undefined, outerBlock);

    const sections: OperationResultSection[] = [
        {
            tone: 'success',
            title: outerTitle,
            hashes: outerHashes,
        },
        {
            tone: innerTone,
            title: innerTitle,
            message: innerMessage,
            hashes: innerHashes.length > 0 ? innerHashes : undefined,
            error: params.innerError,
        },
    ];

    return baseScreenProps(params, {
        tone: 'success',
        sections,
        inspect: buildInspectParams({
            variant: params.variant,
            network: params.network,
            txHash: params.txHash,
            blockHash: outerBlock,
            innerTxHash: innerTx,
            innerError: params.innerError,
        }),
    });
}

export function buildBatchResult(params: {
    headerTitle: string;
    showBack?: boolean;
    onBack?: () => void;
    tone: OperationResultTone;
    title: string;
    message?: string;
    items: Array<{
        success: boolean;
        txHash?: string;
        blockHash?: string;
        error?: string;
    }>;
    network: ResultNetworkContext;
    primaryAction?: OperationResultAction;
    secondaryActions?: OperationResultAction[];
}): OperationResultScreenProps {
    const items: OperationResultItem[] = params.items.map((item) => {
        if (item.success && item.txHash) {
            const tx = normalizeHash(item.txHash)!;
            const block = normalizeHash(item.blockHash);
            return batchItemFromResultHashes(buildResultHashes(params.network, tx, block));
        }
        return {
            tone: 'error' as const,
            error: item.error,
        };
    });

    return baseScreenProps(params, {
        tone: params.tone,
        title: params.title,
        message: params.message,
        items,
    });
}

export function buildStakeResultProps(params: {
    headerTitle: string;
    viaMevShield: boolean;
    viaProxy: boolean;
    proxyDelay: number;
    blockTimeSeconds: number;
    txHash?: string;
    blockHash?: string;
    innerTxHash?: string;
    network: ResultNetworkContext;
    announceTitle: string;
    successTitle: string;
    doneLabel: string;
    onBack: () => void;
    onDone: () => void;
}): OperationResultScreenProps {
    const primaryAction: OperationResultAction = {
        label: params.doneLabel,
        fullWidth: true,
        onClick: params.onDone,
    };

    // Terminal results rely on OperationResultScreen default showBack=false; stake uses useNavStackBack.
    const common = {
        headerTitle: params.headerTitle,
        useNavStackBack: true,
        onBack: params.onBack,
        txHash: params.txHash,
        blockHash: params.blockHash,
        network: params.network,
        primaryAction,
    };

    if (params.viaMevShield) {
        return buildNestedResult({
            ...common,
            variant: 'mevShield',
            innerTxHash: params.innerTxHash,
            mevDelayedProxy:
                params.proxyDelay > 0
                    ? { proxyDelay: params.proxyDelay, blockTimeSeconds: params.blockTimeSeconds }
                    : undefined,
        });
    }

    if (params.viaProxy && params.proxyDelay > 0) {
        return buildAnnouncementResult({
            ...common,
            title: params.announceTitle,
            message: formatDelayedProxyResultMessage(params.proxyDelay, params.blockTimeSeconds),
        });
    }

    return buildSingleResult({
        ...common,
        tone: 'success',
        title: params.successTitle,
    });
}

export function buildCallbackResult(params: {
    headerTitle: string;
    status: 'success' | 'error';
    title: string;
    txHash?: string;
    blockHash?: string;
    /** The transaction a shielded operation carried: its envelope succeeds whatever becomes of it. */
    innerTxHash?: string;
    error?: string;
    network: ResultNetworkContext;
    onDone: () => void;
    doneLabel?: string;
}): OperationResultScreenProps {
    const doneAction: OperationResultAction = {
        label: params.doneLabel ?? i18n.t('common:operationResult.doneLabel'),
        fullWidth: true,
        onClick: params.onDone,
    };

    if (params.status === 'success') {
        return buildSingleResult({
            headerTitle: params.headerTitle,
            tone: 'success',
            title: params.title,
            txHash: params.txHash,
            blockHash: params.blockHash,
            network: params.network,
            primaryAction: doneAction,
        });
    }

    return buildErrorResult({
        headerTitle: params.headerTitle,
        tone: 'error',
        title: params.title,
        txHash: params.txHash,
        blockHash: params.blockHash,
        network: params.network,
        innerTxHash: params.innerTxHash,
        error: params.error,
        primaryAction: doneAction,
    });
}

export function buildPostSignResult(params: {
    title: string;
    messages: string[];
    network: ResultNetworkContext;
    closeLabel: string;
    onClose: () => void;
}): OperationResultScreenProps {
    const singleMessage = params.messages.length === 1;
    return {
        ...buildSingleResult({
            headerTitle: params.title,
            tone: 'success',
            title: params.title,
            message: singleMessage ? params.messages[0] : undefined,
            details: singleMessage
                ? undefined
                : params.messages.map((value) => ({
                      value,
                      className: 'result-subtitle u-text-center post-sign-message',
                  })),
            network: params.network,
            primaryAction: { label: params.closeLabel, fullWidth: true, onClick: params.onClose },
        }),
        layout: 'wizard',
        footerButtonSize: 'sm',
    };
}
