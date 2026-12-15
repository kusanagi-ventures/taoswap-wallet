import { useEffect, useState } from 'preact/hooks';
import type { VaultAccountPublicInfo } from '../../shared/types';
import { catchDebug, debug, errDetail } from '../../shared/logger';
import { useTranslation } from '../../i18n/useTranslation';
import type { ContextMenuItem } from '../components/ContextMenu';
import { buildAccountContextMenuItems } from './account-context-menu';
import { prependAddProxyTypeMenuItems } from './add-proxy-type-menu';
import { sendMessage } from './api';
import { openTaoswapPortfolio } from './external-links';
import { pop, push } from './navigate';
import { requestPortfolioRefresh, walletState } from './store';

export function useAccountCardActions(account: VaultAccountPublicInfo | null | undefined, logTag: string) {
    const { t } = useTranslation('accounts');
    const state = walletState.value;

    const [menuOpen, setMenuOpen] = useState(false);
    const [editingName, setEditingName] = useState(false);
    const [editValue, setEditValue] = useState('');
    const [heroBalanceRao, setHeroBalanceRao] = useState<string | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!account) {
            setHeroBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [account.address] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[account.address];
                setHeroBalanceRao(raw === null || raw === undefined ? '0' : raw);
            })
            .catch(
                catchDebug(logTag, 'get_account_balances for hero failed', () => {
                    if (!cancelled) setHeroBalanceRao(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [account?.address, logTag]);

    useEffect(() => {
        if (account) requestPortfolioRefresh(account.address, { burst: true, force: true });
    }, [account?.address]);

    const saveRename = async () => {
        setEditingName(false);
        const trimmed = editValue.trim();
        if (!trimmed || !account || trimmed === account.label) return;
        try {
            const newState = await sendMessage('rename_account', { address: account.address, newLabel: trimmed });
            walletState.value = newState;
        } catch (err) {
            debug(logTag, 'rename_account failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleDelete = async () => {
        if (!account) return;
        const isLast = walletState.value.accounts.length === 1;
        setDeleting(true);
        try {
            const newState = await sendMessage('remove_account', { address: account.address });
            walletState.value = newState;
            setConfirmDelete(false);
            if (isLast) {
                push('add-account');
            } else {
                pop();
            }
        } catch (err) {
            debug(logTag, 'remove account failed', errDetail(err));
            setError((err as Error).message);
            setConfirmDelete(false);
        } finally {
            setDeleting(false);
        }
    };

    const handleTogglePin = async () => {
        if (!account) return;
        try {
            const newState = await sendMessage('toggle_pin_account', {
                address: account.address,
                pinned: account.pinned === false,
            });
            walletState.value = newState;
        } catch (err) {
            debug(logTag, 'toggle pin failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const buildMenuItems = (isFinney: boolean): ContextMenuItem[] => {
        if (!account) return [];
        return [
            ...prependAddProxyTypeMenuItems(account.address, state.proxyRelationships),
            ...buildAccountContextMenuItems(account, {
                onCopyAddress: (addr) => {
                    void navigator.clipboard
                        .writeText(addr)
                        .catch(catchDebug(logTag, 'copy address failed', () => setError(t('failedToCopy'))));
                },
                onViewOnExplorer: isFinney ? (addr) => openTaoswapPortfolio(addr) : undefined,
                onRename: () => {
                    setEditValue(account.label);
                    setEditingName(true);
                },
                onTogglePin: () => void handleTogglePin(),
                onRemove: () => setConfirmDelete(true),
            }),
        ];
    };

    return {
        menuOpen,
        setMenuOpen,
        editingName,
        editValue,
        setEditValue,
        setEditingName,
        saveRename,
        heroBalanceRao,
        confirmDelete,
        setConfirmDelete,
        deleting,
        handleDelete,
        error,
        setError,
        buildMenuItems,
    };
}
