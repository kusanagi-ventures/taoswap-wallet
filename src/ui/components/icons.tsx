/**
 * Centralized SVG icon components.
 * Every icon in the wallet UI lives here — single source of truth.
 */
import type { CSSProperties } from 'preact';
import { EcosystemIcon } from './EcosystemIcon';

export interface IconProps {
    size?: number;
    color?: string;
    class?: string;
    style?: CSSProperties;
    strokeWidth?: number;
}

/** Default stroke width for line icons. Mirrors `--icon-stroke-width` in tokens.css. */
const ICON_STROKE_WIDTH = 1.8;

/** Large icon size for prominent actions. Mirrors `--icon-lg` in tokens.css. */
export const ICON_LG = 24;

/** Two users group (accounts/people). */
export function AccountsIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <EcosystemIcon name="person" size={size} color={color} class={cls} style={s} strokeWidth={ICON_STROKE_WIDTH} />
    );
}

/** Hardware security key (YubiKey-style). Lucide "key-round" variant. */
export function KeyIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={ICON_STROKE_WIDTH}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M2 18v3c0 .6.4 1 1 1h4v-3h3v-3h2l1.4-1.4a6.5 6.5 0 1 0-4-4Z" />
            <circle cx="16.5" cy="7.5" r=".5" fill={color} />
        </svg>
    );
}

/** Passkey authentication. */
export function FingerprintIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" class={cls} style={s}>
            <path
                d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"
                stroke={color}
                stroke-width={ICON_STROKE_WIDTH}
                stroke-linecap="round"
                stroke-linejoin="round"
            />
        </svg>
    );
}

/** Ledger hardware device outline. */
export function LedgerIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" class={cls} style={s}>
            <path
                d="M3 7V4.5C3 3.67157 3.67157 3 4.5 3H9M14 15.0001H11.5C10.6716 15.0001 10 14.3285 10 13.5001V9.00012M21 7V4.5C21 3.67157 20.3284 3 19.5 3H15M3 17V19.5C3 20.3284 3.67157 21 4.5 21H9M21 17V19.5C21 20.3284 20.3284 21 19.5 21H15"
                stroke={color}
                stroke-width={ICON_STROKE_WIDTH}
                stroke-linecap="round"
                stroke-linejoin="round"
            />
        </svg>
    );
}

/** Polkadot Vault / QR signer icon. */
export function VaultIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="scan-qr" size={size} color={color} class={cls} style={s} strokeWidth={1} />;
}

/** A QR code: the Vault mark's own drawing, for actions that go over QR codes. */
export const QrCodeIcon = VaultIcon;

/** Play triangle (new operation). */
export function NewOperationIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="operation" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Edit pencil. */
export function PencilIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="rename" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Copy to clipboard (overlapping rectangles). */
export function ClipboardIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="copy" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Delete/remove trash can. */
export function TrashIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="delete" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Circle with plus sign (add). */
export function PlusCircleIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="add" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Circle with X (dismiss). */
export function XCircleIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <circle cx="12" cy="12" r="10" />
            <line x1="15" y1="9" x2="9" y2="15" />
            <line x1="9" y1="9" x2="15" y2="15" />
        </svg>
    );
}

/** Arrow pointing up (send). */
export function ArrowUpIcon({ size = 14, color = 'currentColor', class: cls, style: s, strokeWidth = 2 }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
    );
}

/** Arrow pointing down (receive). */
export function ArrowDownIcon({ size = 14, color = 'currentColor', class: cls, style: s, strokeWidth = 2 }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M12 5v14M5 12l7 7 7-7" />
        </svg>
    );
}

/** Two circular arrows (swap cycle). */
export function SwapCycleIcon({ size = 14, color = 'currentColor', class: cls, style: s, strokeWidth = 2 }: IconProps) {
    return <EcosystemIcon name="flip" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Vertical bidirectional arrow (swap direction). */
export function ArrowUpDownIcon({
    size = 14,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2,
}: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M7 3v18M7 3l-4 4M7 3l4 4M17 21V3M17 21l-4-4M17 21l4-4" />
        </svg>
    );
}

/** Success checkmark. */
export function CheckIcon({ size = 12, color = 'var(--success)', class: cls, style: s, strokeWidth = 2.5 }: IconProps) {
    return <EcosystemIcon name="done" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** X mark close/error. */
export function CrossIcon({ size = 12, color = 'var(--danger)', class: cls, style: s, strokeWidth = 3 }: IconProps) {
    return <EcosystemIcon name="close" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Light theme sun with rays. */
export function SunIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="theme-light" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Dark theme crescent moon. */
export function MoonIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="theme-dark" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** System theme desktop monitor. */
export function MonitorIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="theme-system" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Popup extension window with text lines. */
export function PopupWindowIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <rect x="4" y="5" width="16" height="14" rx="2" />
            <path d="M9 9h6" />
            <path d="M9 13h4" />
        </svg>
    );
}

/** Side panel split layout. */
export function SidePanelIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M15 4v16" />
            <path d="M18 8h1" />
        </svg>
    );
}

/** Sparkles (Savant AI branding). */
export function SavantIcon({ size = 12, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="savant" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Paper plane (send prompt). */
export function SendMessageIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="send" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Right chevron (navigate forward). */
export function ChevronRightIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="open" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Down chevron (dropdown/expand). */
export function ChevronDownIcon({
    size = 16,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2,
}: IconProps) {
    return <EcosystemIcon name="expand" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Up chevron (collapse/increment). */
export function ChevronUpIcon({
    size = 14,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2.5,
}: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <polyline points="18 15 12 9 6 15" />
        </svg>
    );
}

/** Left chevron (navigate back). */
export function ChevronLeftIcon({ size = 18, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="back" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Open eye (visible/show). */
export function EyeIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
        </svg>
    );
}

/** Eye with slash (hidden/invisible). */
export function EyeOffIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94" />
            <path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19" />
            <line x1="1" y1="1" x2="23" y2="23" />
        </svg>
    );
}

/** Closed padlock (locked). */
export function LockIcon({ size = 16, color = 'currentColor', class: cls, style: s, strokeWidth = 2 }: IconProps) {
    return <EcosystemIcon name="locked" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Padlock with open shackle (unlocked). */
export function UnlockIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 9.9-1" />
        </svg>
    );
}

/** Credit card outline (empty wallet). */
export function CardIcon({ size = 48, color = 'currentColor', class: cls, style: s, strokeWidth = 1.5 }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <rect x="2" y="6" width="20" height="12" rx="2" />
            <path d="M22 10H2" />
        </svg>
    );
}

/** Clock face with hands (time/delay). */
export function ClockIcon({ size = 14, color = 'currentColor', class: cls, style: s, strokeWidth = 2.5 }: IconProps) {
    return <EcosystemIcon name="pending" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Pie chart sector (portfolio). */
export function PieChartIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="portfolio" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Two horizontal arrows in opposite directions (swap). */
export function SwapIcon({ size = 14, color = 'currentColor', class: cls, style: s, strokeWidth = 2 }: IconProps) {
    return <EcosystemIcon name="swap" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Globe with meridians and equator. */
export function GlobeIcon({ size = 14, color = 'currentColor', class: cls, style: s, strokeWidth = 2 }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <circle cx="12" cy="12" r="10" />
            <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
            <path d="M2 12h20" />
        </svg>
    );
}

/** Magnifying glass (search). */
export function SearchIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="search" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Warning triangle with exclamation. */
export function WarningTriangleIcon({
    size = 14,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2,
}: IconProps) {
    return <EcosystemIcon name="warning" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Info circle with "i". */
export function InfoCircleIcon({
    size = 22,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2.4,
}: IconProps) {
    return <EcosystemIcon name="info" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Error circle with X. */
export function ErrorCircleIcon({
    size = 22,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2.5,
}: IconProps) {
    return <EcosystemIcon name="failure" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Three vertical dots (kebab menu). */
export function MoreVerticalIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="more" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Simple plus sign (two crossed lines). */
export function PlusIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="add" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Shared tray-with-arrow glyph. Single source for download/upload/send/receive. */

/** Arrow into tray (import/download). */
export function DownloadIcon({ size = 20, strokeWidth = 2, ...rest }: IconProps) {
    return (
        <EcosystemIcon
            name="import"
            size={size}
            strokeWidth={strokeWidth}
            color={rest.color ?? 'currentColor'}
            class={rest.class}
            style={rest.style}
        />
    );
}

/** Arrow out of tray (upload/export). */
export function UploadIcon({ size = 22, strokeWidth = 2, ...rest }: IconProps) {
    return (
        <EcosystemIcon
            name="restore"
            size={size}
            strokeWidth={strokeWidth}
            color={rest.color ?? 'currentColor'}
            class={rest.class}
            style={rest.style}
        />
    );
}

/** Circular return arrow (restore). */
export function RestoreBackupIcon({ size = 18, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="restore" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Person with plus (add signatory). */
export function UserPlusIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4-4v2" />
            <circle cx="9" cy="7" r="4" />
            <line x1="19" y1="8" x2="19" y2="14" />
            <line x1="22" y1="11" x2="16" y2="11" />
        </svg>
    );
}

/** Group with lock indicators (multisig). */
export function MultisigGroupIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="multisig" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Wallet with card slot (NavBar/context menu). */
export function WalletIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="wallet" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Send funds from the managing wallet. */
export function SendFundsIcon({ size = 20, strokeWidth = ICON_STROKE_WIDTH, ...rest }: IconProps) {
    return (
        <EcosystemIcon
            name="send"
            size={size}
            strokeWidth={strokeWidth}
            color={rest.color ?? 'currentColor'}
            class={rest.class}
            style={rest.style}
        />
    );
}

/** Receive funds into the managing wallet, including proxy withdrawals. */
export function ReceiveFundsIcon({ size = 20, strokeWidth = ICON_STROKE_WIDTH, ...rest }: IconProps) {
    return (
        <EcosystemIcon
            name="receive"
            size={size}
            strokeWidth={strokeWidth}
            color={rest.color ?? 'currentColor'}
            class={rest.class}
            style={rest.style}
        />
    );
}

/** Wallet variant (about page). */
export function WalletAltIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
            <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
        </svg>
    );
}

/** Shield outline (security). */
export function ShieldIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="security" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Shield with checkmark (privacy). */
export function ShieldCheckIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
        </svg>
    );
}

/** Camera with checkmark badge (camera authorization). */
export function CameraCheckIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M14.5 4h-5L7.5 6H4a2 2 0 00-2 2v9a2 2 0 002 2h8" />
            <circle cx="10" cy="13" r="3" />
            <path d="M17 12l2 2 4-4" />
        </svg>
    );
}

/** Arrow leaving box (external link). */
export function ExternalLinkIcon({ size = 12, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="external" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Circular refresh arrows (regenerate). */
export function RefreshIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="regenerate" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Pen writing (signing transaction). */
export function PenWriteIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
    );
}

/** Arrow flying up (submitting transaction). */
export function SubmitArrowIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
        </svg>
    );
}

/** Angle brackets (developer/code). */
export function CodeBracketsIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="developers" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Empty circle outline (unmet requirement). */
export function CircleIcon({ size = 12, color = 'currentColor', class: cls, style: s, strokeWidth = 2.5 }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <circle cx="12" cy="12" r="9" />
        </svg>
    );
}

/** Gear/cog (settings). */
export function SettingsGearIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <EcosystemIcon
            name="settings"
            size={size}
            color={color}
            class={cls}
            style={s}
            strokeWidth={ICON_STROKE_WIDTH}
        />
    );
}

/** Share/upload variant. */
export function ShareIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class={cls}
            style={s}
        >
            <path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8" />
            <polyline points="16 6 12 2 8 6" />
            <line x1="12" y1="2" x2="12" y2="15" />
        </svg>
    );
}

/** Clipboard with inward arrow (paste / import setup). */
export function ClipboardPasteIcon({
    size = 16,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = ICON_STROKE_WIDTH,
}: IconProps) {
    return (
        <EcosystemIcon
            name="multisig-import"
            size={size}
            color={color}
            class={cls}
            style={s}
            strokeWidth={strokeWidth}
        />
    );
}

/** Three connected nodes (share / export setup). */
export function ShareNodesIcon({
    size = 16,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = ICON_STROKE_WIDTH,
}: IconProps) {
    return <EcosystemIcon name="share" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Document with a down arrow (export to file). */
export function FileExportIcon({
    size = 16,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = ICON_STROKE_WIDTH,
}: IconProps) {
    return <EcosystemIcon name="share" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Circle with question mark (help/info tooltip trigger). */
export function HelpCircleIcon({
    size = 14,
    color = 'currentColor',
    class: cls,
    style: s,
    strokeWidth = 2,
}: IconProps) {
    return <EcosystemIcon name="help" size={size} color={color} class={cls} style={s} strokeWidth={strokeWidth} />;
}

/** Compass icon (Feather-style) for Discover tab. */
/** Bulleted list with a magnifier — subnet discovery / market list. */
export function SubnetsIcon({ size = 20, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="tab-subnets" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

/** Trending up arrow (price increase). */
export function TrendingUpIcon({ size = 12, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="trend-up" size={size} color={color} class={cls} style={s} strokeWidth={2.2} />;
}

/** Trending down arrow (price decrease). */
export function TrendingDownIcon({ size = 12, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="trend-down" size={size} color={color} class={cls} style={s} strokeWidth={2.2} />;
}

/** Sort icon — three horizontal lines descending in length. */
export function SortIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="sort" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

export function GitHubIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="github" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

export function DiscordIcon({ size = 14, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="discord" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

export function StarIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="favorite" size={size} color={color} class={cls} style={s} strokeWidth={2} />;
}

export function StarFilledIcon({ size = 16, color = 'currentColor', class: cls, style: s }: IconProps) {
    return <EcosystemIcon name="favorite" size={size} color={color} class={cls} style={s} strokeWidth={2} selected />;
}
