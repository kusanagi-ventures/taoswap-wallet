import { isCryptoProfile, isPostQuantumProfile } from '../../domain/subtensor-crypto/types';
import type { ContextMenuItem } from '../components/ContextMenu';
import type { VaultAccountPublicInfo } from '../../shared/types';
import { isDev } from '../../shared/types';
import { hasCapability } from '../../domain/capabilities';
import {
    PencilIcon,
    ClipboardIcon,
    TrashIcon,
    LockIcon,
    EyeIcon,
    EyeOffIcon,
    ExternalLinkIcon,
    QrCodeIcon,
} from '../components/icons';
import { i18n } from '../../i18n';
import { MOBILE_TRANSFER_ENABLED } from '../../shared/mobile-transfer';

export interface AccountContextMenuHandlers {
    onMessageAuthority?: (address: string) => void;
    onCopyAddress: (address: string) => void;
    onRename: (account: VaultAccountPublicInfo) => void;
    onViewOnExplorer?: (address: string) => void;
    onExportSeed?: (address: string) => void;
    onTransferToMobile?: (address: string) => void;
    onTogglePin?: (account: VaultAccountPublicInfo) => void;
    onRemove?: (account: VaultAccountPublicInfo) => void;
}

export function buildAccountContextMenuItems(
    account: VaultAccountPublicInfo,
    handlers: AccountContextMenuHandlers,
    options?: { exclude?: Array<'pin' | 'remove'> },
): ContextMenuItem[] {
    return [
        {
            label: i18n.t('accounts:messageAuthority.title'),
            icon: <LockIcon />,
            hidden:
                !isCryptoProfile(account.cryptoType) ||
                isPostQuantumProfile(account.cryptoType) ||
                !handlers.onMessageAuthority,
            onClick: () => handlers.onMessageAuthority?.(account.address),
        },
        {
            label: i18n.t('accounts:menu.copyAddress'),
            icon: <ClipboardIcon />,
            onClick: () => handlers.onCopyAddress(account.address),
        },
        {
            label: i18n.t('accounts:menu.rename'),
            icon: <PencilIcon />,
            onClick: () => handlers.onRename(account),
            hidden: isDev(account),
        },
        {
            label: i18n.t('accounts:menu.viewOnExplorer'),
            icon: <ExternalLinkIcon />,
            onClick: () => handlers.onViewOnExplorer?.(account.address),
            hidden: !handlers.onViewOnExplorer,
        },
        {
            label: i18n.t('accounts:menu.exportSeed'),
            icon: <LockIcon />,
            onClick: () => handlers.onExportSeed?.(account.address),
            hidden: !hasCapability(account, 'can_export_seed') || !handlers.onExportSeed,
        },
        buildTransferToMobileItem(
            handlers.onTransferToMobile && (() => handlers.onTransferToMobile?.(account.address)),
        ),
        {
            label:
                account.pinned === false
                    ? i18n.t('accounts:menu.showInPortfolio')
                    : i18n.t('accounts:menu.hideFromPortfolio'),
            icon: account.pinned === false ? <EyeIcon /> : <EyeOffIcon />,
            onClick: () => handlers.onTogglePin?.(account),
            hidden: isDev(account) || options?.exclude?.includes('pin'),
        },
        {
            label: i18n.t('accounts:menu.removeFromWallet'),
            icon: <TrashIcon />,
            onClick: () => handlers.onRemove?.(account),
            danger: true,
            hidden: options?.exclude?.includes('remove'),
        },
    ];
}

/**
 * Transfer to mobile, on every account's menu once a mobile app reads it: any account with an
 * address goes, and the phone decides what it can do with it — import it, or show why not.
 */
export function buildTransferToMobileItem(onClick?: () => void): ContextMenuItem {
    return {
        label: i18n.t('accounts:menu.transferToMobile'),
        icon: <QrCodeIcon size={14} />,
        onClick: () => onClick?.(),
        hidden: !onClick || !MOBILE_TRANSFER_ENABLED,
    };
}
