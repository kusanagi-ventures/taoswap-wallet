/**
 * Standalone "Inspect on chain" page — Mini Block Explorer.
 *
 * Two-panel IDE-style layout:
 *  - Left panel: formatted structured block/extrinsic/event data (tree-view)
 *  - Right panel: context-sensitive JSON (reflects currently selected section)
 *
 * Clicking a section in the left panel updates the JSON panel to show that
 * section's data. Clicking "Block Info" shows the full block JSON.
 *
 * The divider between panels is draggable (min 25% from either edge).
 *
 * When `variant === 'explorer'`, renders a developer-mode block explorer
 * with prev/next navigation and block number/hash input.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Header } from '../components/Header';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { Button, Badge, CopyButton, JsonSyntax, OrbitSpinner, Spinner } from '../components/ui';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, CrossIcon, ExternalLinkIcon } from '../components/icons';
import { sendMessage } from '../lib/api';
import { useBlockDetails, type BlockDetailsQuery } from '../lib/useBlockDetails';
import { decodeEra, formatCallArgs, innerCallRole, truncateMiddle } from '../lib/format';
import { catchDebug, debug, errDetail, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import { HASH_DISPLAY, getNetworkDisplayName } from '../../shared/constants';
import { raoToTaoString } from '../../shared/utils';
import {
    isFinneyGenesis,
    operationExplorerLinks,
    TAOSWAP_BLOCK_MATCH_PATTERNS,
    POLKADOT_JS_APPS_MATCH_PATTERNS,
} from '../../shared/links';
import { parseOperationDetailsParams, type OperationDetailsParams } from '../../shared/operation-details';
import type { BlockDetailsResult, DecodedCallInfo, OnChainEvent, OnChainExtrinsic } from '../../shared/messages';
import { i18n } from '../../i18n';

const LOG_TAG = '[operation-details]';
const TAO_UNIT = 'TAO';
const EMPTY_ACCOUNT_LABELS: Record<string, string> = {};
const HASH_TRUNCATE = { head: HASH_DISPLAY.truncateHead, tail: HASH_DISPLAY.truncateTail } as const;
const SPLIT_MIN_PCT = 25;
const SPLIT_MAX_PCT = 75;
const SPLIT_DEFAULT_PCT = 50;

/* ── Presentational primitives ── */

function DetailRow({
    label,
    value,
    truncate,
    copyable,
    copyValue,
}: {
    label: string;
    value: string;
    truncate?: { head: number; tail: number };
    copyable?: boolean;
    /** Copied instead of `value` (e.g. copy the address while displaying the account name). */
    copyValue?: string;
}) {
    const display = truncate ? truncateMiddle(value, truncate.head, truncate.tail) : value;
    return (
        <div class="detail-row">
            <span class="detail-row__label">{label}</span>
            <span class="detail-row__value u-flex-1 u-break-all">{display}</span>
            {copyable && (
                <CopyButton text={copyValue ?? value} ariaLabel={i18n.t('common:copyAria', { label })} size="sm" />
            )}
        </div>
    );
}

function OutcomeBadge({ success, execution }: { success: boolean | undefined; execution?: 'executed' | 'approval' }) {
    if (success === true && execution === 'approval')
        return <Badge variant="accent">{i18n.t('common:operationDetails.outcomeApproval')}</Badge>;
    if (success === true) {
        return (
            <Badge variant="success">
                <CheckIcon size={12} />
                {i18n.t('common:operationDetails.outcomeSuccess')}
            </Badge>
        );
    }
    if (success === false) {
        return (
            <Badge variant="danger">
                <CrossIcon size={12} />
                {i18n.t('common:operationDetails.outcomeFailed')}
            </Badge>
        );
    }
    return <Badge variant="default">{i18n.t('common:operationDetails.outcomeUnknown')}</Badge>;
}

function StatusHero({ tone }: { tone: 'success' | 'error' | 'unknown' | 'approval' }) {
    const title =
        tone === 'approval'
            ? i18n.t('common:operationDetails.outcomeApproval')
            : tone === 'success'
              ? i18n.t('common:operationDetails.statusSuccess')
              : tone === 'error'
                ? i18n.t('common:operationDetails.statusFailed')
                : i18n.t('common:operationDetails.statusUnknown');
    const cls = tone === 'success' ? 'u-color-success' : tone === 'error' ? 'u-color-danger' : 'u-color-2';
    return (
        <div class="u-row-center u-mt-2">
            {tone === 'success' ? (
                <CheckIcon size={20} color="var(--success)" />
            ) : tone === 'error' ? (
                <CrossIcon size={20} color="var(--danger)" />
            ) : null}
            <span class={`u-text-center u-role-primary ${cls}`}>{title}</span>
        </div>
    );
}

/* ── Decoded call ── */

function DecodedCallView({ call }: { call: DecodedCallInfo }) {
    const args = formatCallArgs(call.args, undefined, call);
    return (
        <>
            <DetailRow label={i18n.t('common:operationDetails.call')} value={`${call.section}.${call.method}`} />
            {args.map((arg, index) => (
                <DetailRow key={`arg-${index}`} label={arg.label} value={arg.value} />
            ))}
            {call.innerCalls?.map((inner, index) => (
                <div key={`inner-${index}`} class="u-mt-2 u-flex-col u-gap-1">
                    <span class="detail-row__label">
                        {innerCallRole(call, index) ?? i18n.t('common:operationDetails.innerCall')}
                    </span>
                    <DecodedCallView call={inner} />
                </div>
            ))}
        </>
    );
}

/* ── Events ── */

function PhaseBadge({ event }: { event: OnChainEvent }) {
    const label =
        event.phase === 'applyExtrinsic'
            ? i18n.t('common:operationDetails.phaseApplyExtrinsic', { index: event.phaseIndex ?? 0 })
            : event.phase === 'initialization'
              ? i18n.t('common:operationDetails.phaseInitialization')
              : i18n.t('common:operationDetails.phaseFinalization');
    return <span class="phase-badge">{label}</span>;
}

function EventRow({ event, onSelect }: { event: OnChainEvent; onSelect?: () => void }) {
    const isFailed = event.section === 'system' && event.method === 'ExtrinsicFailed';
    const hasDetail = !!event.dataJson;

    return (
        <div class="event-row">
            <button class="event-row__header" onClick={() => hasDetail && onSelect?.()} disabled={!hasDetail}>
                <span class={`event-row__dot${isFailed ? ' event-row__dot--fail' : ''}`} />
                <span class="event-row__name">
                    {event.section}.{event.method}
                </span>
                <PhaseBadge event={event} />
                {hasDetail && (
                    <span class="event-row__chevron">
                        <ChevronRightIcon size={14} />
                    </span>
                )}
            </button>
        </div>
    );
}

function EventsSections({
    events,
    onSelectEvent,
}: {
    events: OnChainEvent[];
    onSelectEvent: (event: OnChainEvent) => void;
}) {
    if (events.length === 0) {
        return <div class="result-subtitle u-color-3">{i18n.t('common:operationDetails.noEvents')}</div>;
    }
    const userEvents = events.filter((event) => !event.isSystem);
    const systemEvents = events.filter((event) => event.isSystem);
    return (
        <>
            {userEvents.length > 0 && (
                <CollapsibleSection
                    title={i18n.t('common:operationDetails.eventsSectionTitle')}
                    count={userEvents.length}
                >
                    <div class="u-flex-col u-gap-1">
                        {userEvents.map((event, index) => (
                            <EventRow key={`ev-${index}`} event={event} onSelect={() => onSelectEvent(event)} />
                        ))}
                    </div>
                </CollapsibleSection>
            )}
            {systemEvents.length > 0 && (
                <CollapsibleSection
                    title={i18n.t('common:operationDetails.systemEventsSectionTitle')}
                    count={systemEvents.length}
                    defaultExpanded={false}
                >
                    <div class="u-flex-col u-gap-1">
                        {systemEvents.map((event, index) => (
                            <EventRow key={`sys-${index}`} event={event} onSelect={() => onSelectEvent(event)} />
                        ))}
                    </div>
                </CollapsibleSection>
            )}
        </>
    );
}

/* ── Extrinsic ── */

function ExtrinsicSection({
    extrinsic,
    title,
    variant,
    innerError,
    defaultExpanded = true,
    onSelect,
    onSelectEvent,
    accountLabels,
}: {
    extrinsic: OnChainExtrinsic;
    title: string;
    variant: OperationDetailsParams['variant'];
    innerError?: string;
    defaultExpanded?: boolean;
    onSelect: () => void;
    onSelectEvent: (event: OnChainEvent) => void;
    /** Wallet account labels keyed by SS58 address (shown instead of the raw signer address). */
    accountLabels: Record<string, string>;
}) {
    if (!extrinsic.found) {
        return (
            <CollapsibleSection class="explorer-extrinsic" title={title} count={0} defaultExpanded={defaultExpanded}>
                <div class="op-result-error-box">{i18n.t('common:operationDetails.notFound')}</div>
            </CollapsibleSection>
        );
    }

    const isSigned = extrinsic.nonce != null;
    const innerCalls = extrinsic.decodedCall?.innerCalls ?? [];

    return (
        <CollapsibleSection
            class="explorer-extrinsic"
            title={title}
            count={0}
            defaultExpanded={defaultExpanded}
            onTrailingClick={onSelect}
            trailing={
                <Badge variant="accent">
                    JSON
                    <ChevronRightIcon size={12} />
                </Badge>
            }
        >
            <div class="u-flex-col u-gap-1">
                <DetailRow
                    label={i18n.t('common:operationDetails.call')}
                    value={`${extrinsic.section}.${extrinsic.method}`}
                />
                <div class="detail-row">
                    <span class="detail-row__label">{i18n.t('common:operationDetails.outcomeLabel')}</span>
                    <span class="u-flex-1">
                        <OutcomeBadge success={extrinsic.success} execution={extrinsic.execution} />
                    </span>
                </div>
                {extrinsic.errorText && <div class="op-result-error-box">{extrinsic.errorText}</div>}
                <DetailRow
                    label={i18n.t('common:operationDetails.txHash')}
                    value={extrinsic.hash}
                    truncate={HASH_TRUNCATE}
                    copyable
                />
                {extrinsic.extrinsicId && (
                    <DetailRow label={i18n.t('common:operationDetails.extrinsicId')} value={extrinsic.extrinsicId} />
                )}
                {extrinsic.signer && (
                    <DetailRow
                        label={i18n.t('common:operationDetails.signer')}
                        value={accountLabels[extrinsic.signer] ?? extrinsic.signer}
                        truncate={accountLabels[extrinsic.signer] ? undefined : HASH_TRUNCATE}
                        copyable
                        copyValue={extrinsic.signer}
                    />
                )}
                {extrinsic.authorizationProfile && (
                    <DetailRow
                        label={i18n.t('common:operationDetails.authorizationProfile')}
                        value={extrinsic.authorizationProfile}
                    />
                )}
                {extrinsic.authorizationGeneration != null && (
                    <DetailRow
                        label={i18n.t('common:operationDetails.authorizationGeneration')}
                        value={extrinsic.authorizationGeneration}
                    />
                )}
                {extrinsic.feeRao != null && (
                    <DetailRow
                        label={i18n.t('common:operationDetails.fee')}
                        value={`${raoToTaoString(BigInt(extrinsic.feeRao))} ${TAO_UNIT}`}
                    />
                )}

                {((variant === 'pureProxy' && innerCalls.length > 0) || extrinsic.events || isSigned) && (
                    <div class="explorer-extrinsic__children">
                        {variant === 'pureProxy' && innerCalls.length > 0 && (
                            <CollapsibleSection title={i18n.t('common:operationDetails.innerSectionTitle')} count={0}>
                                <div class="u-flex-col u-gap-1">
                                    {innerError && <div class="op-result-error-box">{innerError}</div>}
                                    {innerCalls.map((inner, index) => (
                                        <DecodedCallView key={`pp-inner-${index}`} call={inner} />
                                    ))}
                                </div>
                            </CollapsibleSection>
                        )}

                        {extrinsic.events && <EventsSections events={extrinsic.events} onSelectEvent={onSelectEvent} />}

                        {isSigned && (
                            <CollapsibleSection
                                title={i18n.t('common:operationDetails.advancedSectionTitle')}
                                count={0}
                                defaultExpanded={false}
                            >
                                <div class="u-flex-col u-gap-1">
                                    <DetailRow
                                        label={i18n.t('common:operationDetails.nonce')}
                                        value={String(extrinsic.nonce)}
                                    />
                                    {extrinsic.tip != null && (
                                        <DetailRow
                                            label={i18n.t('common:operationDetails.tip')}
                                            value={`${raoToTaoString(BigInt(extrinsic.tip))} ${TAO_UNIT}`}
                                        />
                                    )}
                                    {extrinsic.eraHex && (
                                        <DetailRow
                                            label={i18n.t('common:operationDetails.era')}
                                            value={decodeEra(extrinsic.eraHex)}
                                        />
                                    )}
                                </div>
                            </CollapsibleSection>
                        )}
                    </div>
                )}
            </div>
        </CollapsibleSection>
    );
}

/* ── Compact block header ── */

function BlockHeader({
    block,
    params,
    onSelectBlockJson,
}: {
    block: BlockDetailsResult;
    params: OperationDetailsParams;
    onSelectBlockJson: () => void;
}) {
    const links = operationExplorerLinks({
        genesisHash: params.genesisHash,
        rpcEndpoint: params.rpcEndpoint,
        txHash: params.txHash ?? '',
        blockHash: block.blockHash,
        blockNumber: block.blockNumber,
    });
    const isFinney = isFinneyGenesis(params.genesisHash);
    const blockMatch = isFinney ? TAOSWAP_BLOCK_MATCH_PATTERNS : POLKADOT_JS_APPS_MATCH_PATTERNS;

    const openLink = async (url: string, matchUrl: readonly string[]) => {
        try {
            const { openOrFocusTab } = await import('../lib/tabs');
            await openOrFocusTab({ url, matchUrl, navigateOnReuse: true, logTag: LOG_TAG });
        } catch (err) {
            debug(LOG_TAG, 'open external explorer failed', errDetail(err));
        }
    };

    return (
        <div class="explorer-block-header" onClick={onSelectBlockJson}>
            <div class="explorer-block-header__row">
                <span class="explorer-block-header__number">#{block.blockNumber.toLocaleString()}</span>
                {block.finalized ? (
                    <Badge variant="success">{i18n.t('common:operationDetails.finalizedYes')}</Badge>
                ) : (
                    <Badge variant="warning">{i18n.t('common:operationDetails.finalizedNo')}</Badge>
                )}
                {block.timestampMs != null && (
                    <span class="explorer-block-header__time">{new Date(block.timestampMs).toLocaleString()}</span>
                )}
                <span class="explorer-block-header__meta">
                    {block.extrinsicsCount} exts / {block.eventsCount} events
                </span>
            </div>
            <div class="explorer-block-header__row">
                <span class="explorer-block-header__hash">
                    {i18n.t('common:operationDetails.blockHash')}:{' '}
                    {truncateMiddle(block.blockHash, HASH_TRUNCATE.head, HASH_TRUNCATE.tail)}
                </span>
                <CopyButton
                    text={block.blockHash}
                    ariaLabel={i18n.t('common:copyAria', { label: 'block hash' })}
                    size="sm"
                />
                <span class="explorer-block-header__hash">
                    {i18n.t('common:operationDetails.parentHash')}:{' '}
                    {truncateMiddle(block.parentHash, HASH_TRUNCATE.head, HASH_TRUNCATE.tail)}
                </span>
                <CopyButton
                    text={block.parentHash}
                    ariaLabel={i18n.t('common:copyAria', { label: 'parent hash' })}
                    size="sm"
                />
                {links.blockUrl && (
                    <button
                        type="button"
                        data-surface="control"
                        data-interactive="true"
                        class="explorer-block-header__link"
                        onClick={(e) => {
                            e.stopPropagation();
                            void openLink(links.blockUrl!, blockMatch);
                        }}
                        title={i18n.t('common:operationDetails.viewBlockOn', { explorer: links.explorer })}
                    >
                        <ExternalLinkIcon size={12} />
                        <span>{links.explorer}</span>
                    </button>
                )}
            </div>
        </div>
    );
}

/* ── Explorer navigation toolbar ── */

function ExplorerToolbar({
    blockNumber,
    latestBlockNumber,
    onNavigate,
    loading,
}: {
    blockNumber: number | undefined;
    latestBlockNumber: number | undefined;
    onNavigate: (ref: number | string) => void;
    loading: boolean;
}) {
    const [input, setInput] = useState('');

    const handleGo = () => {
        const raw = input.trim();
        if (!raw) return;
        if (raw.startsWith('0x')) {
            onNavigate(raw);
        } else {
            const cleaned = raw.replace(/,/g, '');
            const asNum = Number(cleaned);
            if (Number.isInteger(asNum) && asNum >= 0 && asNum <= Number.MAX_SAFE_INTEGER) {
                onNavigate(asNum);
            }
        }
        setInput('');
    };

    return (
        <div class="explorer-toolbar">
            <div class="explorer-toolbar__nav">
                <button
                    type="button"
                    data-surface="control"
                    data-interactive="true"
                    class="explorer-toolbar__btn"
                    disabled={loading || blockNumber == null || blockNumber <= 0}
                    onClick={() => blockNumber != null && onNavigate(blockNumber - 1)}
                    aria-label={i18n.t('common:operationDetails.prevBlock')}
                >
                    <ChevronLeftIcon size={16} />
                </button>
                <span class="explorer-toolbar__block">
                    {blockNumber != null ? `#${blockNumber.toLocaleString()}` : '…'}
                </span>
                <button
                    type="button"
                    data-surface="control"
                    data-interactive="true"
                    class="explorer-toolbar__btn"
                    disabled={
                        loading || blockNumber == null || latestBlockNumber == null || blockNumber >= latestBlockNumber
                    }
                    onClick={() => blockNumber != null && onNavigate(blockNumber + 1)}
                    aria-label={i18n.t('common:operationDetails.nextBlock')}
                >
                    <ChevronRightIcon size={16} />
                </button>
            </div>
            <div class="explorer-toolbar__search">
                <input
                    class="explorer-toolbar__input"
                    type="text"
                    value={input}
                    onInput={(e) => setInput((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleGo()}
                    placeholder={i18n.t('common:operationDetails.blockInputPlaceholder')}
                />
                <Button variant="secondary" size="sm" onClick={handleGo} disabled={loading || !input.trim()}>
                    {i18n.t('common:operationDetails.go')}
                </Button>
            </div>
        </div>
    );
}

/* ── Resizable split panel ── */

function ResizableSplit({
    leftContent,
    rightContent,
}: {
    leftContent: preact.ComponentChildren;
    rightContent: preact.ComponentChildren;
}) {
    const [splitPct, setSplitPct] = useState(SPLIT_DEFAULT_PCT);
    const containerRef = useRef<HTMLDivElement>(null);
    const dragging = useRef(false);

    const handleMouseDown = useCallback((e: MouseEvent) => {
        e.preventDefault();
        dragging.current = true;

        const onMove = (ev: MouseEvent) => {
            if (!dragging.current || !containerRef.current) return;
            const rect = containerRef.current.getBoundingClientRect();
            const pct = ((ev.clientX - rect.left) / rect.width) * 100;
            setSplitPct(Math.max(SPLIT_MIN_PCT, Math.min(SPLIT_MAX_PCT, pct)));
        };

        const onUp = () => {
            dragging.current = false;
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    }, []);

    return (
        <div
            class="explorer-split"
            ref={containerRef}
            style={{ '--split-pct': `${splitPct}%` } as Record<string, string>}
        >
            <div class="explorer-split__left">{leftContent}</div>
            <div class="explorer-split__divider" onMouseDown={handleMouseDown} />
            <div class="explorer-split__right">{rightContent}</div>
        </div>
    );
}

/* ── JSON panel (right side) ── */

function JsonPanel({ value, label }: { value: unknown; label: string }) {
    const json = useMemo(() => {
        if (typeof value === 'string') {
            try {
                return JSON.stringify(JSON.parse(value), null, 2);
            } catch (err) {
                debug(LOG_TAG, 'JsonPanel: failed to parse JSON string', errDetail(err));
                return value;
            }
        }
        return JSON.stringify(value, null, 2);
    }, [value]);

    return (
        <div class="json-panel">
            <div class="json-panel__header">
                <span class="json-panel__label">{label}</span>
                <CopyButton text={json} ariaLabel={i18n.t('common:copyJson')} size="sm" />
            </div>
            <JsonSyntax json={json} class="json-panel__pre" />
        </div>
    );
}

/* ── States ── */

function LoadingSkeleton() {
    return (
        <div class="u-flex-col u-gap-2" aria-busy="true">
            <div class="approval-skeleton approval-skeleton--title" />
            <div class="approval-skeleton approval-skeleton--card" />
            <div class="approval-skeleton approval-skeleton--card" />
            <div class="u-row-center u-gap-2 u-color-2 u-text-sm">
                <Spinner size={16} />
                {i18n.t('common:operationDetails.loading')}
            </div>
        </div>
    );
}

function ExplorerLoadingState() {
    return (
        <div class="u-flex-1 u-flex-center">
            <OrbitSpinner />
        </div>
    );
}

function MessageState({ tone, title, desc }: { tone: 'error' | 'muted'; title: string; desc: string }) {
    return (
        <div class="u-flex-col u-gap-2 u-items-center u-text-center u-mt-4">
            {tone === 'error' && <CrossIcon size={24} color="var(--danger)" />}
            <h2 class={`u-text-lg u-m-0${tone === 'error' ? ' u-color-danger' : ''}`}>{title}</h2>
            <p class="u-lh-relaxed u-m-0 u-text-sm u-color-2">{desc}</p>
        </div>
    );
}

/* ── Page ── */

export function OperationDetailsPage() {
    const params = useMemo(() => parseOperationDetailsParams(window.location.search), []);
    const isExplorer = params?.variant === 'explorer';

    const [explorerBlockNumber, setExplorerBlockNumber] = useState<number | undefined>(params?.blockNumber);
    const [explorerBlockHash, setExplorerBlockHash] = useState<string | undefined>(params?.blockHash || undefined);
    const [explorerInitLoading, setExplorerInitLoading] = useState(isExplorer && !params?.blockHash);
    const [explorerInitError, setExplorerInitError] = useState<string | null>(null);
    const [latestBlockNumber, setLatestBlockNumber] = useState<number | undefined>(undefined);
    const [jsonContext, setJsonContext] = useState<{ label: string; value: unknown }>({ label: '', value: null });
    const [accountLabels, setAccountLabels] = useState<Record<string, string>>(EMPTY_ACCOUNT_LABELS);

    const query: BlockDetailsQuery | null = useMemo(() => {
        if (!params) return null;
        if (isExplorer) {
            if (explorerBlockHash) {
                return { blockHash: explorerBlockHash, txHashes: [], rpcEndpoint: params.rpcEndpoint };
            }
            return null;
        }
        return {
            blockHash: params.blockHash,
            txHashes: [],
            rpcEndpoint: params.rpcEndpoint,
        };
    }, [params, isExplorer, explorerBlockHash]);

    const { status, data, error, reload } = useBlockDetails(query);

    // Set JSON context to full block when data loads
    useEffect(() => {
        if (data) {
            setJsonContext({ label: i18n.t('common:operationDetails.rawBlockPayload'), value: data });
        }
    }, [data]);

    useEffect(() => {
        if (!isExplorer || explorerBlockHash) return;
        let cancelled = false;
        setExplorerInitLoading(true);
        setExplorerInitError(null);
        sendMessage('get_block_by_number', {
            blockNumber: explorerBlockNumber,
            rpcEndpoint: params?.rpcEndpoint,
        })
            .then((result) => {
                if (cancelled) return;
                setExplorerBlockHash(result.blockHash);
                setExplorerBlockNumber(result.blockNumber);
                if (result.latestBlockNumber != null) setLatestBlockNumber(result.latestBlockNumber);
                setExplorerInitLoading(false);
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                debug(LOG_TAG, 'get_block_by_number failed', errDetail(err));
                setExplorerInitError(err instanceof Error ? err.message : String(err));
                setExplorerInitLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [isExplorer, explorerBlockHash, explorerBlockNumber, params?.rpcEndpoint]);

    useEffect(() => {
        if (data && isExplorer) {
            setExplorerBlockNumber(data.blockNumber);
        }
    }, [data, isExplorer]);

    useEffect(() => {
        void sendMessage('get_state')
            .then((state) => {
                setVerbose(isVerboseLoggingEnabled(state));
                if (state.accounts.length > 0) {
                    setAccountLabels(
                        Object.fromEntries(state.accounts.map((account) => [account.address, account.label])),
                    );
                }
            })
            .catch(catchDebug(LOG_TAG, 'get_state failed', () => setVerbose(false)));
    }, []);

    const handleExplorerNavigate = useCallback(
        (ref: number | string) => {
            if (!params) return;
            if (typeof ref === 'number') {
                setExplorerBlockNumber(ref);
                setExplorerBlockHash(undefined);
                setExplorerInitError(null);
            } else {
                setExplorerBlockHash(ref);
                setExplorerBlockNumber(undefined);
                setExplorerInitError(null);
            }
        },
        [params],
    );

    const selectBlockJson = useCallback(() => {
        if (data) setJsonContext({ label: i18n.t('common:operationDetails.rawBlockPayload'), value: data });
    }, [data]);

    const selectExtrinsicJson = useCallback((ext: OnChainExtrinsic, index: number) => {
        const label = ext.found ? `#${index} ${ext.section}.${ext.method}` : `#${index}`;
        setJsonContext({ label, value: ext });
    }, []);

    const selectEventJson = useCallback((event: OnChainEvent) => {
        const label = `${event.section}.${event.method}`;
        const value = event.dataJson ?? { section: event.section, method: event.method };
        setJsonContext({ label, value });
    }, []);

    const renderLeftPanel = () => {
        if (!params) {
            return (
                <MessageState
                    tone="muted"
                    title={i18n.t('common:operationDetails.invalidParamsTitle')}
                    desc={i18n.t('common:operationDetails.invalidParamsDesc')}
                />
            );
        }

        if (explorerInitLoading || status === 'loading') {
            return isExplorer ? <ExplorerLoadingState /> : <LoadingSkeleton />;
        }

        if (explorerInitError || status === 'error' || !data) {
            const errorMsg = explorerInitError || error;
            const title = isExplorer
                ? i18n.t('common:operationDetails.blockNotFoundTitle')
                : i18n.t('common:operationDetails.errorTitle');
            const desc = isExplorer
                ? i18n.t('common:operationDetails.blockNotFoundDesc')
                : i18n.t('common:operationDetails.errorDesc');
            return (
                <div class="u-flex-col u-gap-3 u-items-center u-text-center u-mt-6">
                    <h2 class="u-text-lg u-m-0 u-color-2">{title}</h2>
                    <p class="u-lh-relaxed u-m-0 u-text-sm u-color-3">{desc}</p>
                    {errorMsg && <div class="u-text-xs u-color-3 u-role-address u-break-all">{errorMsg}</div>}
                    {isExplorer && (
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setExplorerInitError(null);
                                setExplorerBlockHash(undefined);
                                setExplorerBlockNumber(undefined);
                            }}
                        >
                            {i18n.t('common:operationDetails.openLatestBlock')}
                        </Button>
                    )}
                    {!isExplorer && (
                        <Button variant="secondary" onClick={reload}>
                            {i18n.t('common:tryAgain')}
                        </Button>
                    )}
                </div>
            );
        }

        // An envelope or a wrapper succeeds whatever becomes of the operation it carries.
        const overallTone = params.innerError
            ? params.innerUnknown
                ? 'unknown'
                : 'error'
            : resolveOverallTone(data, isExplorer ? undefined : params.txHash);
        const network = getNetworkDisplayName(params.rpcEndpoint);

        return (
            <>
                {!isExplorer && <StatusHero tone={overallTone} />}
                <BlockHeader block={data} params={params} onSelectBlockJson={selectBlockJson} />
                {data.extrinsics.map((extrinsic, index) => {
                    const isUserTx = !isExplorer && extrinsic.found && extrinsic.hash === params.txHash;
                    const shouldExpand = isExplorer ? index === 0 : isUserTx;
                    return (
                        <ExtrinsicSection
                            key={`ext-${index}`}
                            extrinsic={extrinsic}
                            variant={params.variant}
                            innerError={isUserTx ? params.innerError : undefined}
                            defaultExpanded={shouldExpand}
                            onSelect={() => selectExtrinsicJson(extrinsic, index)}
                            onSelectEvent={selectEventJson}
                            title={explorerExtrinsicTitle(extrinsic, index)}
                            accountLabels={accountLabels}
                        />
                    );
                })}
                <CollapsibleSection
                    title={i18n.t('common:operationDetails.contextSectionTitle')}
                    count={0}
                    defaultExpanded={false}
                >
                    <div class="u-flex-col u-gap-1">
                        <DetailRow label={i18n.t('common:operationDetails.network')} value={network} />
                        <DetailRow label={i18n.t('common:operationDetails.rpc')} value={params.rpcEndpoint} copyable />
                    </div>
                </CollapsibleSection>
            </>
        );
    };

    const pageTitle = 'Mini Block Explorer';

    const hasData = status === 'success' && data != null;

    return (
        <div class="app-shell">
            <div class="screen">
                <div class="screen-body">
                    <Header title={pageTitle} showBack={false} />
                    {isExplorer && !explorerInitLoading && (
                        <ExplorerToolbar
                            blockNumber={explorerBlockNumber ?? data?.blockNumber}
                            latestBlockNumber={latestBlockNumber}
                            onNavigate={handleExplorerNavigate}
                            loading={status === 'loading' || explorerInitLoading}
                        />
                    )}
                    {hasData ? (
                        <ResizableSplit
                            leftContent={<div class="explorer-split__scroll">{renderLeftPanel()}</div>}
                            rightContent={
                                <JsonPanel
                                    value={jsonContext.value ?? data}
                                    label={jsonContext.label || i18n.t('common:operationDetails.rawBlockPayload')}
                                />
                            }
                        />
                    ) : (
                        <div class="screen-content">{renderLeftPanel()}</div>
                    )}
                    <div class="screen-footer u-flex-col u-gap-2">
                        {isExplorer && hasData && (
                            <Button
                                variant="secondary"
                                fullWidth
                                onClick={() => {
                                    sendMessage('get_block_by_number', { rpcEndpoint: params!.rpcEndpoint })
                                        .then((result) => {
                                            setExplorerBlockHash(result.blockHash);
                                            setExplorerBlockNumber(result.blockNumber);
                                            if (result.latestBlockNumber != null) {
                                                setLatestBlockNumber(result.latestBlockNumber);
                                            }
                                        })
                                        .catch((err: unknown) => {
                                            debug(LOG_TAG, 'fetch latest block failed', errDetail(err));
                                        });
                                }}
                            >
                                {i18n.t('common:operationDetails.latestBlock')}
                            </Button>
                        )}
                        {!isExplorer && (
                            <Button variant="ghost" fullWidth onClick={() => window.close()}>
                                {i18n.t('common:close')}
                            </Button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

function resolveOverallTone(data: BlockDetailsResult, txHash?: string): 'success' | 'error' | 'unknown' | 'approval' {
    const candidates = txHash
        ? data.extrinsics.filter((ext) => ext.found && ext.hash === txHash)
        : data.extrinsics.filter((ext) => ext.found);
    if (candidates.length === 0) return 'unknown';
    if (candidates.some((ext) => ext.success === false)) return 'error';
    if (candidates.some((ext) => ext.success !== true)) return 'unknown';
    return candidates.some((ext) => ext.execution === 'approval') ? 'approval' : 'success';
}

function explorerExtrinsicTitle(extrinsic: OnChainExtrinsic, arrayIndex: number): string {
    if (!extrinsic.found) return `#${arrayIndex}`;
    const idx = extrinsic.index ?? arrayIndex;
    return `#${idx} ${extrinsic.section}.${extrinsic.method}`;
}
