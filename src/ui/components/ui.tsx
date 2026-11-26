/**
 * Reusable popup/approval UI: ui.
 */
import { cloneElement, isValidElement } from 'preact';
import { createPortal } from 'preact/compat';
import type { ComponentChildren, JSX, VNode } from 'preact';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { u8aToHex } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import * as jdenticon from 'jdenticon';
import { truncateMiddle } from '../lib/format';
import { TruncatedAddress } from './TruncatedAddress';
import type {
    ProxyRelationship,
    PureProxyChainStatus,
    PureProxyMetaEntry,
    VaultAccountPublicInfo,
} from '../../shared/types';
import { getPureProxyMeta, isDev, isMultisig, isPureProxy, isQrSigner, isWatchOnly, KIND } from '../../shared/types';
import { stripLedgerPrefix } from '../../shared/ledger-utils';
import { POLKADOT_VAULT_BADGE } from '../../shared/constants';
import { ClipboardIcon, ChevronRightIcon, EyeIcon, CheckIcon, CrossIcon, SavantIcon } from './icons';
import { taoAppSavantUrl, TAO_APP_SAVANT_MATCH_PATTERNS } from '../../shared/links';
import { buildSavantExplainQuery } from '../../shared/savant';
import { getLanguage } from '../../i18n';
import { openOrFocusTab } from '../lib/tabs';
import { useCopyToClipboard } from '../lib/useCopyToClipboard';
import { debug, errDetail } from '../../shared/logger';
import { normalizeProxyTypeName } from '../../domain/proxy';
import { i18n } from '../../i18n';
import { ListRow, ListRowAction } from './SurfaceButton';

/* Button */

interface ButtonProps extends JSX.HTMLAttributes<HTMLButtonElement> {
    variant?:
        'primary' | 'secondary' | 'danger' | 'ghost' | 'ghost-danger' | 'ledger' | 'vault' | 'trade-buy' | 'trade-sell';
    size?: 'sm' | 'md';
    fullWidth?: boolean;
    disabled?: boolean;
    type?: 'button' | 'submit' | 'reset';
}

export function Button({ variant = 'primary', size = 'md', fullWidth, class: cls, ...rest }: ButtonProps) {
    const isSecondarySurface = variant === 'secondary';
    return (
        <button
            data-surface={isSecondarySurface ? 'control' : undefined}
            data-interactive={isSecondarySurface ? 'true' : undefined}
            class={`btn btn--${size} btn--${variant}${fullWidth ? ' btn--full' : ''}${cls ? ` ${cls}` : ''}`}
            {...rest}
        />
    );
}

/* ── Input ── */

interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
    label?: string;
    error?: string;
    value?: string;
    placeholder?: string;
    suffix?: ComponentChildren;
    startIcon?: ComponentChildren;
    /** Extra classes merged onto the inner `<input>` (wrapper `class` targets the field group). */
    inputClass?: string;
}

export function Input({ label, error, class: cls, style, id, suffix, startIcon, inputClass, ...rest }: InputProps) {
    const autoId = useId();
    const inputId = id ?? autoId;

    const inputStyle: Record<string, string> = {
        minHeight: 'var(--ali-h)',
        ...(style as Record<string, string>),
    };
    if (startIcon) {
        inputStyle.paddingLeft = 'calc(var(--sp-4) + 28px)';
        inputStyle.width = '100%';
    }
    if (suffix) {
        // A caller that puts more than one control in the suffix knows how much room it needs,
        // so an explicit padding wins over the single-control default.
        inputStyle.paddingRight = inputStyle.paddingRight ?? 'calc(var(--sp-4) + 32px)';
        inputStyle.width = '100%';
    }

    const inputEl = (
        <input
            id={inputId}
            data-surface="control"
            data-interactive="true"
            class={`field-control${error ? ' field-control--error' : ''} u-py-3 u-px-4 u-r-md u-text-base u-color-1${inputClass ? ` ${inputClass}` : ''}`}
            style={inputStyle}
            {...rest}
        />
    );
    const needsWrapper = suffix || startIcon;

    return (
        <div class={`u-flex-col u-gap-1 ${cls ?? ''}`.trim()}>
            {label && (
                <label htmlFor={inputId} class="form-label">
                    {label}
                </label>
            )}
            {needsWrapper ? (
                <div class="u-relative">
                    {startIcon && (
                        <div
                            class="u-absolute u-flex u-items-center u-justify-center"
                            style={{
                                left: 0,
                                top: 0,
                                bottom: 0,
                                width: inputStyle.paddingLeft,
                                pointerEvents: 'none',
                            }}
                        >
                            {startIcon}
                        </div>
                    )}
                    {inputEl}
                    {suffix && (
                        <div
                            class="u-absolute u-flex u-items-center u-gap-1"
                            style={{
                                right: 'var(--sp-2)',
                                top: '50%',
                                transform: 'translateY(-50%)',
                            }}
                        >
                            {suffix}
                        </div>
                    )}
                </div>
            ) : (
                inputEl
            )}
            {error && <span class="u-text-xs u-color-danger">{error}</span>}
        </div>
    );
}

/* ── Textarea ── */

interface TextareaProps extends JSX.TextareaHTMLAttributes<HTMLTextAreaElement> {
    label?: string;
    error?: string;
    value?: string;
    placeholder?: string;
    /** When true (default), textarea auto-grows to fit content. When false, fixed height with manual resize. */
    autoSize?: boolean;
    /** Extra classes merged onto the inner `<textarea>`. */
    textareaClass?: string;
}

export function Textarea({
    label,
    error,
    class: cls,
    style,
    id,
    autoSize = true,
    textareaClass,
    ...rest
}: TextareaProps) {
    const autoId = useId();
    const textareaId = id ?? autoId;

    return (
        <div class={`u-flex-col u-gap-1 ${cls ?? ''}`.trim()}>
            {label && (
                <label htmlFor={textareaId} class="form-label">
                    {label}
                </label>
            )}
            <textarea
                id={textareaId}
                rows={2}
                data-surface="control"
                data-interactive="true"
                class={`field-control${error ? ' field-control--error' : ''} u-py-3 u-px-4 u-r-md u-text-base u-color-1${textareaClass ? ` ${textareaClass}` : ''}`}
                style={{
                    ...(autoSize
                        ? { resize: 'none' as const, fieldSizing: 'content' }
                        : { resize: 'vertical' as const }),
                    ...(style as Record<string, string> | undefined),
                }}
                spellcheck={false}
                autocomplete="off"
                {...rest}
            />
            {error && <span class="u-text-xs u-color-danger">{error}</span>}
        </div>
    );
}

/* ── Badge ── */

interface BadgeProps {
    variant?:
        | 'default'
        | 'success'
        | 'warning'
        | 'danger'
        | 'accent'
        | 'info'
        | 'ledger'
        | 'vault'
        | 'multisig'
        | 'watch'
        | 'proxy'
        | 'pure';
    class?: string;
    children: preact.ComponentChildren;
}

export function Badge({ variant = 'default', class: className, children }: BadgeProps) {
    return <span class={`badge badge--${variant}${className ? ` ${className}` : ''}`}>{children}</span>;
}

/* ── TaoPrice ── */

interface TaoPriceProps {
    fiatCurrency: string;
    formattedPrice: string;
    onClick?: () => void;
    class?: string;
}

export function TaoPrice({ fiatCurrency, formattedPrice, onClick, class: className }: TaoPriceProps) {
    const Tag = onClick ? 'button' : 'span';
    return (
        <Tag
            onClick={onClick}
            class={`tao-price${onClick ? ' u-cursor-pointer' : ''}${className ? ` ${className}` : ''}`}
        >
            TAO/{fiatCurrency.toUpperCase()} {formattedPrice}
        </Tag>
    );
}

/* ── BadgeBlocks ── */

export interface BadgeBlockDef {
    type: 'ledger' | 'vault' | 'multisig' | 'watch' | 'pure' | 'proxy' | 'dev';
    label: string;
    lines?: string[];
    tooltip?: string;
    tooltipContent?: ComponentChildren;
    onClick?: (e: Event) => void;
}

/* A badge with its own handler is a button and owns its click. A badge without one is part of
   the surface it sits on: `onInertClick` hands the click back to that surface, so a badge never
   becomes a dead spot in the middle of an otherwise clickable row. */
export function BadgeBlocks({ blocks, onInertClick }: { blocks: BadgeBlockDef[]; onInertClick?: () => void }) {
    if (blocks.length === 0) return null;
    // The handler sits on the container so the gaps between badges belong to the surface too.
    // A badge with its own handler stops propagation, so its clicks never reach this.
    return (
        <div class={`badge-blocks${onInertClick ? ' badge-blocks--actionable' : ''}`} onClick={onInertClick}>
            {blocks.map((b) => {
                let lines: string[];
                if (b.lines) {
                    lines = b.lines;
                } else {
                    const sep = b.label.indexOf(':');
                    const spc = b.label.indexOf(' ');
                    const splitAt = sep >= 0 ? sep : spc;
                    lines = splitAt >= 0 ? [b.label.slice(0, splitAt), b.label.slice(splitAt + 1).trim()] : [b.label];
                }
                const content = lines.map((line, i) => <span key={i}>{line}</span>);
                const className = `badge-block badge-block--${b.type}${b.onClick ? ' badge-block--clickable' : ''}`;
                return (
                    <Tooltip
                        text={b.tooltip}
                        content={b.tooltipContent}
                        maxWidth={lines.length > 2 ? '220px' : undefined}
                        // A click here opens a sheet or navigates; the tooltip must not outlive it.
                        actionable={Boolean(b.onClick || onInertClick)}
                        key={b.type}
                    >
                        {b.onClick ? (
                            <button
                                type="button"
                                class={className}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    b.onClick!(e);
                                }}
                            >
                                {content}
                            </button>
                        ) : (
                            <div class={className}>{content}</div>
                        )}
                    </Tooltip>
                );
            })}
        </div>
    );
}

export interface BadgeBlockOptions {
    compact?: boolean;
    clickable?: boolean;
    isEditing?: boolean;
    allAccounts?: VaultAccountPublicInfo[];
    proxyRelationships?: ProxyRelationship[];
    pureProxyMetas?: PureProxyMetaEntry[];
    pureProxyChainStatuses?: Record<string, PureProxyChainStatus>;
}

export interface BadgeBlockHandlers {
    onPureClick?: () => void;
    onProxyClick?: () => void;
    onMultisigClick?: () => void;
    onDevClick?: () => void;
    onLedgerClick?: () => void;
    onVaultClick?: () => void;
}

export function buildBadgeBlocks(
    account: VaultAccountPublicInfo,
    options?: BadgeBlockOptions,
    handlers?: BadgeBlockHandlers,
): BadgeBlockDef[] {
    const { compact = true, clickable = false, isEditing = false } = options ?? {};
    const blocks: BadgeBlockDef[] = [];
    const canClick = clickable && !isEditing;
    const pureProxyMetas = options?.pureProxyMetas ?? [];

    const pureProxy = isPureProxy(account);
    const multisig = isMultisig(account);
    const watchOnly = isWatchOnly(account);
    const rels = options?.proxyRelationships ?? [];
    const pureStatus = options?.pureProxyChainStatuses?.[account.address]?.status;

    if (pureProxy) {
        const pureRels = options?.allAccounts
            ? rels.filter((r) => r.kind === KIND.pure_proxy && r.realAddress === account.address)
            : [];
        let suffix: string;
        let tooltipDetail: string;
        if (pureStatus === 'not_found') {
            suffix = 'NOT FOUND';
            tooltipDetail = 'Not found on this network';
        } else if (pureRels.length > 0) {
            suffix = pureRels.length === 1 ? normalizeProxyTypeName(pureRels[0].proxyType) : String(pureRels.length);
            tooltipDetail = pureRels.map((r) => `${normalizeProxyTypeName(r.proxyType)} (${r.delay})`).join(', ');
        } else {
            const type = normalizeProxyTypeName(getPureProxyMeta(account, pureProxyMetas)?.proxyType ?? 'Any');
            suffix = type;
            tooltipDetail = type;
        }
        const label = compact ? `PURE:${suffix}` : `PURE: ${suffix}`;
        blocks.push({
            type: 'pure',
            label,
            tooltip: i18n.t('accounts:badge.pureProxyTooltip', { detail: tooltipDetail }),
            tooltipContent: accentHighlight(i18n.t('accounts:badge.pureProxyTooltip', { detail: tooltipDetail }), [
                tooltipDetail,
            ]),
            onClick: canClick && handlers?.onPureClick ? handlers.onPureClick : undefined,
        });
    } else if (multisig) {
        const t = account.signer.kind === KIND.multisig ? account.signer.threshold : 0;
        const n = account.signer.kind === KIND.multisig ? account.signer.signatories.length : 0;
        blocks.push({
            type: 'multisig',
            label: `MULTISIG ${t}/${n}`,
            tooltip: i18n.t('accounts:badge.multisigTooltip', { threshold: t, total: n }),
            tooltipContent: accentHighlight(i18n.t('accounts:badge.multisigTooltip', { threshold: t, total: n }), [
                `${t}/${n}`,
                String(t),
            ]),
            onClick: canClick && handlers?.onMultisigClick ? handlers.onMultisigClick : undefined,
        });
    } else if (account.signer.kind === KIND.ledger) {
        const idx = account.signer.ledgerAccountIndex;
        const rawName = account.signer.ledgerDeviceName;
        const hint = account.signer.ledgerKeyHint;
        const displayName = rawName ? stripLedgerPrefix(rawName) : undefined;
        const hintPart = hint ? ` (${hint})` : '';
        if (displayName) {
            const lines = ['LEDGER', displayName, `IDX: ${idx}`];
            blocks.push({
                type: 'ledger',
                label: lines.join(' '),
                lines,
                tooltip: i18n.t('accounts:badge.ledgerDeviceTooltip', { device: rawName, index: idx, hint: hintPart }),
                tooltipContent: accentHighlight(
                    i18n.t('accounts:badge.ledgerDeviceTooltip', { device: rawName, index: idx, hint: hintPart }),
                    [rawName!, String(idx)],
                ),
                onClick: canClick && handlers?.onLedgerClick ? handlers.onLedgerClick : undefined,
            });
        } else {
            blocks.push({
                type: 'ledger',
                label: `LEDGER:IDX: ${idx}`,
                tooltip: i18n.t('accounts:badge.ledgerTooltip', { index: idx, hint: hintPart }),
                tooltipContent: accentHighlight(
                    i18n.t('accounts:badge.ledgerTooltip', { index: idx, hint: hintPart }),
                    [String(idx)],
                ),
                onClick: canClick && handlers?.onLedgerClick ? handlers.onLedgerClick : undefined,
            });
        }
    } else if (isQrSigner(account)) {
        blocks.push({
            type: 'vault',
            label: POLKADOT_VAULT_BADGE.label,
            lines: [...POLKADOT_VAULT_BADGE.lines],
            tooltip: i18n.t('accounts:badge.vaultTooltip'),
            onClick: canClick && handlers?.onVaultClick ? handlers.onVaultClick : undefined,
        });
    } else if (watchOnly) {
        blocks.push({
            type: 'watch',
            label: 'WATCH ONLY',
            tooltip: i18n.t('accounts:badge.watchOnlyTooltip'),
        });
    } else if (isDev(account)) {
        blocks.push({
            type: 'dev',
            label: 'DEV',
            tooltip: i18n.t('accounts:badge.devTooltip'),
            onClick: canClick && handlers?.onDevClick ? handlers.onDevClick : undefined,
        });
    }

    const visibleProxyRels = rels.filter((r) => r.kind === KIND.proxy && r.realAddress === account.address);
    if (visibleProxyRels.length > 0 && !pureProxy) {
        const suffix =
            visibleProxyRels.length === 1
                ? normalizeProxyTypeName(visibleProxyRels[0].proxyType)
                : String(visibleProxyRels.length);
        const label = compact ? `PROXY:${suffix}` : `PROXY: ${suffix}`;
        const tooltipDetail = visibleProxyRels
            .map((r) => `${normalizeProxyTypeName(r.proxyType)} (${r.delay})`)
            .join(', ');
        blocks.push({
            type: 'proxy',
            label,
            tooltip: i18n.t('accounts:badge.proxyTooltip', { detail: tooltipDetail }),
            tooltipContent: accentHighlight(i18n.t('accounts:badge.proxyTooltip', { detail: tooltipDetail }), [
                tooltipDetail,
            ]),
            onClick: canClick && handlers?.onProxyClick ? handlers.onProxyClick : undefined,
        });
    }

    return blocks;
}

/* ── Tooltip ── */

const TOOLTIP_DELAY = 400;
const TOOLTIP_OFFSET = 8;
const TOOLTIP_PAD = 6;

interface TooltipProps {
    text?: string;
    content?: preact.ComponentChildren;
    position?: 'top' | 'bottom';
    maxWidth?: string;
    fontSize?: string;
    children: preact.ComponentChildren;
    class?: string;
    bubbleClass?: string;
    style?: Record<string, string>;
    /**
     * For clickable triggers (e.g. segmented options that open sheets): dismiss on
     * pointer down and open on keyboard focus only, so tip never sticks after click /
     * focus-restore. Default tips (help icons) keep legacy focus→show behavior.
     */
    actionable?: boolean;
}

export function Tooltip({
    text,
    content,
    position = 'top',
    maxWidth,
    fontSize,
    children,
    class: className,
    bubbleClass,
    style,
    actionable = false,
}: TooltipProps) {
    const tooltipId = useId();
    const [visible, setVisible] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout>>();
    const wrapperRef = useRef<HTMLDivElement>(null);
    const tipRef = useRef<HTMLDivElement>(null);
    const arrowRef = useRef<HTMLDivElement>(null);

    const show = () => {
        if (!text && !content) return;
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setVisible(true), TOOLTIP_DELAY);
    };
    const hide = () => {
        clearTimeout(timerRef.current);
        setVisible(false);
    };

    const handleMouseLeave = () => {
        // Keep the tooltip on mouse-leave only while the trigger holds *keyboard*
        // focus (:focus-visible). A mouse click focuses the trigger without
        // :focus-visible, so pointer users still get the expected dismissal.
        const active = document.activeElement;
        const keyboardFocused =
            active instanceof HTMLElement &&
            Boolean(wrapperRef.current?.contains(active)) &&
            active.matches(':focus-visible');
        if (!keyboardFocused) hide();
    };

    useEffect(() => () => clearTimeout(timerRef.current), []);

    useLayoutEffect(() => {
        const trigger = wrapperRef.current;
        const tip = tipRef.current;
        const arrow = arrowRef.current;
        if (!visible || !trigger || !tip) return;

        const tr = trigger.getBoundingClientRect();
        const tt = tip.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;

        const topAbove = tr.top - tt.height - TOOLTIP_OFFSET;
        const topBelow = tr.bottom + TOOLTIP_OFFSET;
        let effectivePos = position;
        if (effectivePos === 'top' && topAbove < TOOLTIP_PAD) effectivePos = 'bottom';
        else if (effectivePos === 'bottom' && topBelow + tt.height > vh - TOOLTIP_PAD) effectivePos = 'top';

        tip.style.top =
            effectivePos === 'top' ? `${tr.top - tt.height - TOOLTIP_OFFSET}px` : `${tr.bottom + TOOLTIP_OFFSET}px`;

        let left = tr.left + tr.width / 2 - tt.width / 2;
        left = Math.max(TOOLTIP_PAD, Math.min(left, vw - tt.width - TOOLTIP_PAD));
        tip.style.left = `${left}px`;

        if (arrow) {
            arrow.style.left = `${tr.left + tr.width / 2 - left}px`;
            arrow.className =
                effectivePos === 'top' ? 'tooltip-arrow tooltip-arrow--top' : 'tooltip-arrow tooltip-arrow--bottom';
        }
    }, [visible, position, text, content]);

    const bubbleStyle =
        maxWidth || fontSize ? { ...(maxWidth && { maxWidth }), ...(fontSize && { fontSize }) } : undefined;
    const hasTooltip = Boolean(text || content);

    const trigger = (() => {
        if (!hasTooltip || !isValidElement(children)) return children;
        const vnode = children as VNode;
        const prev = (vnode.props ?? {}) as Record<string, unknown>;
        return cloneElement(vnode, {
            'aria-describedby': visible ? tooltipId : undefined,
            onFocus: (e: FocusEvent) => {
                (prev.onFocus as ((ev: FocusEvent) => void) | undefined)?.(e);
                if (!actionable) {
                    show();
                    return;
                }
                // Actionable: keyboard focus only — pointer click / focus-restore must not re-open.
                const el = e.currentTarget;
                if (el instanceof HTMLElement && el.matches(':focus-visible')) show();
            },
            onBlur: (e: FocusEvent) => {
                (prev.onBlur as ((ev: FocusEvent) => void) | undefined)?.(e);
                const next = e.relatedTarget as Node | null;
                if (!wrapperRef.current?.contains(next)) hide();
            },
        });
    })();

    return (
        <div
            ref={wrapperRef}
            onMouseEnter={show}
            onMouseLeave={handleMouseLeave}
            onPointerDown={actionable ? hide : undefined}
            class={`u-relative${className ? ` ${className}` : ''}`}
            style={style}
        >
            {trigger}
            {visible &&
                createPortal(
                    <div
                        ref={tipRef}
                        id={tooltipId}
                        role="tooltip"
                        class={`tooltip-bubble${bubbleClass ? ` ${bubbleClass}` : ''}`}
                        style={bubbleStyle}
                    >
                        {content ?? text}
                        <div
                            ref={arrowRef}
                            class={
                                position === 'top'
                                    ? 'tooltip-arrow tooltip-arrow--top'
                                    : 'tooltip-arrow tooltip-arrow--bottom'
                            }
                        />
                    </div>,
                    document.body,
                )}
        </div>
    );
}

/** Inline accent-colored span for highlighting terms inside tooltip rich content. */
export function Accent({ children }: { children: preact.ComponentChildren }) {
    return <span style={{ color: 'var(--accent)' }}>{children}</span>;
}

/**
 * Takes an i18n-translated string and wraps each semantic value once, in interpolation order.
 * Keeps the i18n string as the single source of truth without accenting matching hint fragments.
 */
function accentHighlight(text: string, highlights: string[]): preact.ComponentChildren {
    if (highlights.length === 0 || !text) return text;
    const parts: preact.ComponentChildren[] = [];
    let cursor = 0;

    for (const highlight of highlights) {
        if (!highlight) continue;
        const start = text.indexOf(highlight, cursor);
        if (start < 0) continue;
        if (start > cursor) parts.push(text.slice(cursor, start));
        parts.push(<Accent key={parts.length}>{highlight}</Accent>);
        cursor = start + highlight.length;
    }

    if (parts.length === 0) return text;
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts;
}

/* ── CopyButton ── */

interface CopyButtonProps extends Omit<JSX.HTMLAttributes<HTMLButtonElement>, 'onClick'> {
    text: string;
    ariaLabel?: string;
    size?: 'sm' | 'md';
    /** Rich content is allowed so a caller can emphasise part of what it copies. */
    label?: ComponentChildren;
    copiedLabel?: string;
    disabled?: boolean;
    copiedDurationMs?: number;
    prominent?: boolean;
    variant?: 'primary' | 'secondary';
    onCopied?: () => void;
    onCopyError?: (error: Error) => void;
}

export function CopyButton({
    text,
    ariaLabel = 'Copy',
    size = 'md',
    label,
    copiedLabel,
    copiedDurationMs,
    prominent,
    variant,
    onCopied,
    onCopyError,
    class: cls,
    style,
    disabled,
    ...rest
}: CopyButtonProps) {
    const { copied, copy } = useCopyToClipboard({ copiedDurationMs, onCopyError });

    const handleCopy = async (e: JSX.TargetedMouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (disabled) return;
        const ok = await copy(text);
        if (ok) onCopied?.();
    };

    const displayLabel = copied && copiedLabel ? copiedLabel : label;

    if (prominent) {
        return (
            <Button
                variant={variant ?? 'secondary'}
                fullWidth
                aria-label={ariaLabel}
                onClick={handleCopy}
                disabled={disabled}
                style={style}
                class={`u-nowrap${copied ? ' u-color-success' : ''}${cls ? ` ${cls}` : ''}`.trim()}
                {...rest}
            >
                {copied && <CheckIcon style={{ width: 14, height: 14 }} color="currentColor" strokeWidth={2.5} />}
                {displayLabel}
            </Button>
        );
    }

    const sizeClass = size === 'sm' ? 'copy-btn--sm' : 'copy-btn--md';
    const labelClass = label || copiedLabel ? 'copy-btn--with-label' : 'copy-btn--icon-only';

    return (
        <button
            type="button"
            class={`copy-btn ${sizeClass} ${labelClass} ${copied ? 'copy-btn--copied' : ''} ${cls ?? ''}`.trim()}
            aria-label={ariaLabel}
            onClick={handleCopy}
            disabled={disabled}
            style={style}
            {...rest}
        >
            {copied ? (
                <CheckIcon class="copy-btn__icon" color="currentColor" strokeWidth={2.5} />
            ) : (
                <ClipboardIcon class="copy-btn__icon" />
            )}
            {displayLabel && <span class="copy-btn__label">{displayLabel}</span>}
        </button>
    );
}

/* ── Checkbox ── */

interface CheckboxProps {
    id?: string;
    checked: boolean;
    onChange?: (checked: boolean) => void;
    label?: preact.ComponentChildren;
    ariaLabel?: string;
    disabled?: boolean;
    color?: string;
}

export function Checkbox({ id, checked, onChange, label, ariaLabel, disabled = false, color }: CheckboxProps) {
    const autoId = useId();
    const inputId = id ?? autoId;

    const colorStyle = color ? ({ '--checkbox-color': color } as Record<string, string>) : undefined;
    const box = (
        <span class={`checkbox-box${checked ? ' checkbox-box--checked' : ''}`} style={colorStyle}>
            {onChange && (
                <input
                    id={inputId}
                    type="checkbox"
                    checked={checked}
                    aria-label={ariaLabel}
                    disabled={disabled}
                    onChange={() => onChange(!checked)}
                    class="checkbox-input"
                />
            )}
            {checked && <CheckIcon size={12} color="var(--control-selection-ink)" />}
        </span>
    );

    if (!label) return box;

    return (
        <label htmlFor={inputId} class="checkbox-label">
            {box}
            {label}
        </label>
    );
}

/* ── Spinner ── */

export function Spinner({ size = 20 }: { size?: number }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            role="status"
            aria-label={i18n.t('common:loading')}
            style={{ animation: 'spin 0.8s linear infinite' }}
        >
            <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
            <circle cx="12" cy="12" r="10" fill="none" stroke="var(--indicator)" stroke-width="3" />
            <path
                d="M12 2a10 10 0 0 1 10 10"
                fill="none"
                stroke="var(--accent)"
                stroke-width="3"
                stroke-linecap="round"
            />
        </svg>
    );
}

/* ── Grid Spinner (2x2 pulsing squares) ── */

export function GridSpinner({ size = 28, color = 'var(--accent)' }: { size?: number; color?: string }) {
    const gap = Math.round(size * 0.14);
    const cell = Math.floor((size - gap) / 2);
    return (
        <div
            role="status"
            aria-label={i18n.t('common:loading')}
            style={{
                display: 'grid',
                gridTemplateColumns: `${cell}px ${cell}px`,
                gap: `${gap}px`,
                width: `${size}px`,
                height: `${size}px`,
            }}
        >
            {[0, 0.15, 0.45, 0.3].map((delay, i) => (
                <span
                    key={i}
                    style={{
                        borderRadius: 'var(--r-xs)',
                        background: color,
                        animation: `grid-pulse 1.2s ease-in-out ${delay}s infinite`,
                    }}
                />
            ))}
        </div>
    );
}

/* ── Orbit Spinner (rotating dots around tau symbol) ── */

export function OrbitSpinner({ size = 80 }: { size?: number }) {
    const dotSize = Math.round(size * 0.1);
    const half = size / 2;
    const dotOffset = half - dotSize / 2;
    return (
        <div
            role="status"
            aria-label={i18n.t('common:loading')}
            style={{ position: 'relative', width: `${size}px`, height: `${size}px` }}
        >
            <div
                style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: `${size}px`,
                    height: `${size}px`,
                    border: '1px dashed var(--indicator)',
                    borderRadius: '50%',
                    animation: 'orbit-spin 4s linear infinite',
                }}
            >
                <span
                    style={{
                        position: 'absolute',
                        width: `${dotSize}px`,
                        height: `${dotSize}px`,
                        borderRadius: '50%',
                        background: 'var(--accent)',
                        top: `${-dotSize / 2}px`,
                        left: `${dotOffset}px`,
                    }}
                />
                <span
                    style={{
                        position: 'absolute',
                        width: `${dotSize}px`,
                        height: `${dotSize}px`,
                        borderRadius: '50%',
                        background: 'var(--accent)',
                        bottom: `${-dotSize / 2}px`,
                        left: `${dotOffset}px`,
                    }}
                />
                <span
                    style={{
                        position: 'absolute',
                        width: `${dotSize}px`,
                        height: `${dotSize}px`,
                        borderRadius: '50%',
                        background: 'var(--accent)',
                        top: `${dotOffset}px`,
                        right: `${-dotSize / 2}px`,
                    }}
                />
            </div>
            <span
                class="u-role-medium"
                style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    fontSize: `${Math.round(size * 0.28)}px`,
                    color: 'var(--accent)',
                }}
            >
                {'\u03c4'}
            </span>
        </div>
    );
}

/* Jdenticon (matches tao.app frontend) */

function addressToPublicKeyHex(address: string): string {
    try {
        return u8aToHex(decodeAddress(address)).substring(2);
    } catch (err) {
        debug('[ui]', 'decodeAddress for identicon failed', errDetail(err));
        return address;
    }
}

export function Identicon({ address, size = 32 }: { address: string; size?: number }) {
    const svg = useMemo(
        () => (address ? jdenticon.toSvg(addressToPublicKeyHex(address), size, 0) : ''),
        [address, size],
    );

    return (
        <div
            class="identicon u-flex-shrink-0"
            aria-hidden="true"
            style={{ width: `${size}px`, height: `${size}px`, lineHeight: 0 }}
            dangerouslySetInnerHTML={{ __html: svg }}
        />
    );
}

/* ── AccountListItem (unified) ── */

interface AccountListItemProps {
    account: VaultAccountPublicInfo;
    onClick?: () => void;
    selected?: boolean;
    editing?: boolean;
    unpinned?: boolean;
    disabled?: boolean;
    ariaLabel?: string;
    badgeCompact?: boolean;
    badgeClickable?: boolean;
    badgeHandlers?: BadgeBlockHandlers;
    nameContent?: ComponentChildren;
    showSelectionIndicator?: boolean;
    trailing?: ComponentChildren;
    hideBadges?: boolean;
    allAccounts?: VaultAccountPublicInfo[];
    proxyRelationships?: ProxyRelationship[];
    pureProxyMetas?: PureProxyMetaEntry[];
    pureProxyChainStatuses?: Record<string, PureProxyChainStatus>;
}

export function AccountListItem({
    account,
    onClick,
    selected,
    editing,
    unpinned,
    disabled,
    ariaLabel,
    badgeCompact,
    badgeClickable,
    badgeHandlers,
    nameContent,
    showSelectionIndicator,
    trailing,
    hideBadges,
    allAccounts,
    proxyRelationships,
    pureProxyMetas,
    pureProxyChainStatuses,
}: AccountListItemProps) {
    const { address, label } = account;
    const isSidepanel = typeof document !== 'undefined' && document.documentElement.dataset.uiMode === 'sidepanel';
    const compact = badgeCompact ?? !isSidepanel;
    const badges = buildBadgeBlocks(
        account,
        {
            compact,
            clickable: badgeClickable,
            isEditing: editing,
            allAccounts,
            proxyRelationships,
            pureProxyMetas,
            pureProxyChainStatuses,
        },
        badgeHandlers,
    );
    const iconSize = isSidepanel ? 40 : 32;

    let cls = `account-list-item account-list-item--${isSidepanel ? 'sidepanel' : 'popup'}`;
    if (selected) cls += ' is-selected';
    if (editing) cls += ' is-editing';
    if (unpinned) cls += ' is-unpinned';
    if (disabled) cls += ' is-disabled';

    const mainContent = (
        <>
            <div class="ali-identity">
                <Identicon address={address} size={iconSize} />
                <div class="ali-text">
                    {nameContent ?? <div class="account-label truncate">{label}</div>}
                    <TruncatedAddress address={address} class="account-address" />
                </div>
            </div>
            {!hideBadges && !badgeClickable && <BadgeBlocks blocks={badges} />}
        </>
    );

    return (
        <ListRow selected={selected} class={cls}>
            {editing || !onClick ? (
                <div class="list-row__action account-list-item__main">{mainContent}</div>
            ) : (
                <ListRowAction
                    selected={selected}
                    disabled={disabled}
                    aria-label={ariaLabel ?? i18n.t('common:selectAriaLabel', { name: label })}
                    onClick={disabled ? undefined : onClick}
                    class="account-list-item__main"
                >
                    {mainContent}
                    {showSelectionIndicator && (
                        <div class="ali-actions">
                            <SelectCheckbox checked={Boolean(selected)} />
                        </div>
                    )}
                </ListRowAction>
            )}
            {!hideBadges && badgeClickable && (
                <BadgeBlocks blocks={badges} onInertClick={disabled || editing ? undefined : onClick} />
            )}
            {trailing && <div class="ali-actions">{trailing}</div>}
        </ListRow>
    );
}

/* ── SelectCheckbox ── */

export function SelectCheckbox({ checked }: { checked: boolean }) {
    return (
        <div class={`select-checkbox${checked ? ' select-checkbox--checked' : ''}`} aria-hidden="true">
            {checked && <CheckIcon size={12} color="var(--control-selection-ink)" strokeWidth={3} />}
        </div>
    );
}

/* ── SiteCard ── */

interface SiteCardProps {
    displayName: string;
    accountCount: number;
    onRevoke: () => void;
    onClick?: () => void;
}

export function SiteCard({ displayName, accountCount, onRevoke, onClick }: SiteCardProps) {
    const accountLabel = i18n.t('accounts:sites.accountCount', { count: accountCount });

    return (
        <ListRow class="token-row site-card">
            {onClick && (
                <ListRowAction
                    onClick={onClick}
                    aria-label={i18n.t('accounts:sites.openAria', { name: displayName, accountLabel })}
                    class="site-card__main"
                />
            )}
            <div class="site-card__visual site-card__icon u-flex-center u-r-sm u-bg-3 u-flex-shrink-0">
                <span>{displayName.charAt(0).toUpperCase()}</span>
            </div>
            <div class="site-card__visual u-flex-1 u-min-w-0">
                <div class="account-label truncate">{displayName}</div>
                <div class="option-desc">{accountLabel}</div>
            </div>
            <button
                type="button"
                class="site-card__secondary u-role-medium u-text-xs u-color-danger u-r-sm"
                onClick={onRevoke}
                aria-label={i18n.t('accounts:sites.revokeAria', { name: displayName })}
                style={{
                    padding: 'var(--sp-1) var(--sp-2)',
                    background: 'var(--danger-soft)',
                }}
            >
                {i18n.t('accounts:sites.revoke')}
            </button>
            <ChevronRightIcon size={14} color="var(--text-3)" class="site-card__visual u-flex-shrink-0" />
        </ListRow>
    );
}

export function AddressValidationHint({
    valid,
    validText = 'Valid address',
    invalidText = 'Invalid SS58 address.',
}: {
    valid: boolean;
    validText?: string;
    invalidText?: string;
}) {
    return (
        <div class="proxy-validation-hint">
            {valid ? (
                <>
                    <CheckIcon />
                    <span class="u-color-success">{validText}</span>
                </>
            ) : (
                <>
                    <CrossIcon />
                    <span class="u-color-danger">{invalidText}</span>
                </>
            )}
        </div>
    );
}

/* ── JSON syntax ── */

function renderJsonSyntax(json: string): (string | JSX.Element)[] {
    const regex =
        /("(?:\\.|[^"\\])*"\s*(?=:))|("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(null|true|false)|([\[\]{}])/g;
    const parts: (string | JSX.Element)[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    let key = 0;
    while ((m = regex.exec(json)) !== null) {
        if (m.index > last) parts.push(json.slice(last, m.index));
        const text = m[0];
        const cls = m[1]
            ? 'json-code__key'
            : m[2]
              ? 'json-code__string'
              : m[3]
                ? 'json-code__number'
                : m[4]
                  ? 'json-code__literal'
                  : 'json-code__punctuation';
        parts.push(
            <span key={key++} class={cls}>
                {text}
            </span>,
        );
        last = m.index + text.length;
    }
    if (last < json.length) parts.push(json.slice(last));
    return parts;
}

export function JsonSyntax({ json, class: className }: { json: string; class?: string }) {
    return <pre class={`json-code${className ? ` ${className}` : ''}`}>{renderJsonSyntax(json)}</pre>;
}

/* ── HighlightedJsonBlock ── */

export function HighlightedJsonBlock({
    json,
    fill,
    savantContextLines,
}: {
    json: string;
    fill?: boolean;
    savantContextLines?: string[];
}) {
    const handleAskSavant = () => {
        const query = buildSavantExplainQuery({
            contextLines: savantContextLines ?? [],
            subject: json,
            language: getLanguage(),
        });
        void openOrFocusTab({
            url: taoAppSavantUrl(query),
            matchUrl: TAO_APP_SAVANT_MATCH_PATTERNS,
            navigateOnReuse: true,
            logTag: '[savant]',
        });
    };

    return (
        <div class={fill ? 'decoded-json-block decoded-json-block--fill' : 'decoded-json-block'}>
            <div class="decoded-json-block__actions">
                <Tooltip
                    text={i18n.t('common:explainWithSavant')}
                    position="bottom"
                    bubbleClass="tooltip-bubble--savant"
                >
                    <button
                        type="button"
                        class="decoded-json-block__action"
                        aria-label={i18n.t('common:explainWithSavant')}
                        onClick={handleAskSavant}
                    >
                        <SavantIcon size={12} color="currentColor" />
                    </button>
                </Tooltip>
                <CopyButton
                    text={json}
                    ariaLabel={i18n.t('common:copyJson')}
                    size="sm"
                    class="decoded-json-block__action"
                />
            </div>
            <JsonSyntax json={json} class="decoded-json-block__pre" />
        </div>
    );
}

/* ── HashRow ── */

export function HashRow({ label, hash, onInspect }: { label: string; hash: string; onInspect?: () => void }) {
    return (
        <div class="u-flex u-items-center u-justify-between">
            <span class="u-color-3 u-text-sm">{label}</span>
            <div class="u-flex u-items-center u-gap-1">
                <span class="u-role-address u-color-2 u-text-sm">{truncateMiddle(hash, 8, 8)}</span>
                {onInspect && (
                    <button
                        type="button"
                        class="copy-btn copy-btn--sm copy-btn--icon-only"
                        aria-label={i18n.t('common:inspectAria', { label: label.toLowerCase() })}
                        onClick={(e) => {
                            e.stopPropagation();
                            onInspect();
                        }}
                    >
                        <EyeIcon class="copy-btn__icon" />
                    </button>
                )}
                <CopyButton
                    text={hash}
                    ariaLabel={i18n.t('common:copyAria', { label: label.toLowerCase() })}
                    size="sm"
                />
            </div>
        </div>
    );
}
