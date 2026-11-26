import type { ContextMenuItem } from '../components/ContextMenu';
import type { VaultAccountPublicInfo } from '../../shared/types';
import {
    NewOperationIcon,
    PencilIcon,
    ClipboardIcon,
    TrashIcon,
    SendFundsIcon,
    ClipboardPasteIcon,
    ShareNodesIcon,
    EyeIcon,
    EyeOffIcon,
    ExternalLinkIcon,
} from '../components/icons';
import { i18n } from '../../i18n';
import { EcosystemIcon } from '../components/EcosystemIcon';
import { buildTransferToMobileItem } from './account-context-menu';

export interface MultisigOverviewMenuHandlers {
    onNewOperation: () => void;
    onProxySetup: () => void;
    onAddFunds: () => void;
    onRename: () => void;
    onCopyAddress: () => void;
    onImportSetup: () => void;
    onShareSetup: () => void;
    onViewOnExplorer?: () => void;
    onRemoveFromWallet: () => void | Promise<void>;
    onTogglePin?: () => void;
    onTransferToMobile?: () => void;
}

export function buildMultisigOverviewContextMenuItems(
    account: VaultAccountPublicInfo,
    handlers: MultisigOverviewMenuHandlers,
): ContextMenuItem[] {
    return [
        {
            label: i18n.t('accounts:menu.newOperation'),
            icon: <NewOperationIcon />,
            onClick: () => handlers.onNewOperation(),
        },
        {
            label: i18n.t('accounts:menu.proxySetup'),
            icon: <EcosystemIcon name="proxy" size={16} color="currentColor" strokeWidth={2} />,
            onClick: () => handlers.onProxySetup(),
        },
        {
            label: i18n.t('accounts:menu.addFunds'),
            icon: <SendFundsIcon />,
            onClick: () => handlers.onAddFunds(),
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
            label: i18n.t('accounts:menu.importMultisigSetup'),
            icon: <ClipboardPasteIcon />,
            onClick: () => handlers.onImportSetup(),
        },
        {
            label: i18n.t('accounts:menu.shareMultisigSetup'),
            icon: <ShareNodesIcon />,
            onClick: () => handlers.onShareSetup(),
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
            onClick: () => {
                void handlers.onRemoveFromWallet();
            },
            danger: true,
        },
    ];
}
