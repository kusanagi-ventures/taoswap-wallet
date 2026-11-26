import type { ContextMenuItem } from '../components/ContextMenu';
import { PlusCircleIcon } from '../components/icons';
import type { ProxyRelationship } from '../../shared/types';
import { KIND } from '../../shared/types';
import { i18n } from '../../i18n';
import { push } from './navigate';
import { createProxyPrefilledDelegate, createProxyPrefilledReal } from './store';

export function hasRegularProxyReal(realAddress: string, proxyRelationships: ProxyRelationship[]): boolean {
    return proxyRelationships.some((r) => r.realAddress === realAddress && r.kind === KIND.proxy);
}

export function openAddProxyTypeFlow(realAddress: string, proxyRelationships: ProxyRelationship[]): void {
    createProxyPrefilledReal.value = realAddress;
    const delegates = [
        ...new Set(
            proxyRelationships
                .filter((r) => r.realAddress === realAddress && r.kind === KIND.proxy)
                .map((r) => r.delegateAddress),
        ),
    ];
    if (delegates.length === 1) {
        createProxyPrefilledDelegate.value = delegates[0];
    }
    push('proxy-create');
}

export function buildAddProxyTypeMenuItem(
    realAddress: string,
    proxyRelationships: ProxyRelationship[],
): ContextMenuItem | null {
    if (!hasRegularProxyReal(realAddress, proxyRelationships)) {
        return null;
    }
    return {
        label: i18n.t('accounts:menu.addProxyType'),
        icon: <PlusCircleIcon />,
        onClick: () => openAddProxyTypeFlow(realAddress, proxyRelationships),
    };
}

export function prependAddProxyTypeMenuItems(
    realAddress: string,
    proxyRelationships: ProxyRelationship[],
): ContextMenuItem[] {
    const item = buildAddProxyTypeMenuItem(realAddress, proxyRelationships);
    return item ? [item] : [];
}
