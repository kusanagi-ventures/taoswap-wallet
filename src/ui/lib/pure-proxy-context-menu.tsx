import type { ContextMenuItem } from '../components/ContextMenu';
import type { VaultAccountPublicInfo } from '../../shared/types';
import {
    PencilIcon,
    ClipboardIcon,
    TrashIcon,
    PlusCircleIcon,
    SendFundsIcon,
    ReceiveFundsIcon,
    FileExportIcon,
    EyeIcon,
    EyeOffIcon,
    ExternalLinkIcon,
} from '../components/icons';
import { i18n } from '../../i18n';
import { buildTransferToMobileItem } from './account-context-menu';

export interface PureProxyMenuHandlers {
    onAddType: () => void;
    onAddFunds: () => void;
    onWithdraw: () => void;
    onRename: () => void;
    onCopyAddress: () => void;
    onViewOnExplorer?: () => void;
    onExportMetadata?: () => void;
    onTogglePin?: () => void;
    onRemoveFromWallet?: () => void;
    onTransferToMobile?: () => void;
}

export function buildPureProxyContextMenuItems(
    account: VaultAccountPublicInfo,
    handlers: PureProxyMenuHandlers,
    options?: {
        addTypeDisabled?: boolean;
        withdrawDisabled?: boolean;
        exportMetadataDisabled?: boolean;
    },
): ContextMenuItem[] {
    return [
        {
            label: i18n.t('accounts:menu.addProxyType'),
            icon: <PlusCircleIcon />,
            onClick: () => handlers.onAddType(),
            disabled: options?.addTypeDisabled,
        },
        {
            label: i18n.t('accounts:menu.addFunds'),
            icon: <SendFundsIcon />,
            onClick: () => handlers.onAddFunds(),
        },
        {
            label: i18n.t('accounts:menu.withdrawFunds'),
            icon: <ReceiveFundsIcon />,
            onClick: () => handlers.onWithdraw(),
            disabled: options?.withdrawDisabled,
        },
        {
            label: i18n.t('accounts:menu.rename'),
            icon: <PencilIcon />,
            onClick: () => handlers.onRename(),
        },
        {
            label: i18n.t('accounts:menu.copyAddress'),
            icon: <ClipboardIcon />,
            onClick: () => handlers.onCopyAddress(),
        },
        {
            label: i18n.t('accounts:menu.viewOnExplorer'),
            icon: <ExternalLinkIcon />,
            onClick: () => handlers.onViewOnExplorer?.(),
            hidden: !handlers.onViewOnExplorer,
        },
        {
            label: i18n.t('accounts:menu.exportMetadata'),
            icon: <FileExportIcon />,
            onClick: () => handlers.onExportMetadata?.(),
            hidden: !handlers.onExportMetadata,
            disabled: options?.exportMetadataDisabled,
        },
        {
            label:
                account.pinned === false
                    ? i18n.t('accounts:menu.showInPortfolio')
                    : i18n.t('accounts:menu.hideFromPortfolio'),
            icon: account.pinned === false ? <EyeIcon /> : <EyeOffIcon />,
            onClick: () => handlers.onTogglePin?.(),
            hidden: !handlers.onTogglePin,
        },
        buildTransferToMobileItem(handlers.onTransferToMobile),
        {
            label: i18n.t('accounts:menu.removeFromWallet'),
            icon: <TrashIcon />,
            onClick: () => handlers.onRemoveFromWallet?.(),
            danger: true,
            hidden: !handlers.onRemoveFromWallet,
        },
    ];
}

export function buildDestroyPureProxyItem(onClick: () => void, disabled?: boolean): ContextMenuItem {
    return {
        label: i18n.t('accounts:menu.destroyPureProxy'),
        icon: <TrashIcon />,
        onClick,
        danger: true,
        disabled,
    };
}
