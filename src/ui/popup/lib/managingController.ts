import type { ProxyRelationship, VaultAccountPublicInfo } from '../../../shared/types';
import { findPureProxyManager } from '../../../domain/proxy-signing-plan';
import { WALLET_MANAGED_PURE_PROXY_TYPE } from '../../../domain/proxy';

interface ControllerEntry {
    account: VaultAccountPublicInfo;
    relationship: ProxyRelationship;
}

/** The controller that would change this pure proxy, as the background picks it; one that cannot sign is shown when it is alone. */
export function managingController(
    pureAddress: string | null,
    controllers: readonly ControllerEntry[],
    accounts: readonly VaultAccountPublicInfo[],
): ControllerEntry | null {
    const managers = controllers.filter((c) => c.relationship.proxyType === WALLET_MANAGED_PURE_PROXY_TYPE);
    const chosen =
        pureAddress &&
        findPureProxyManager(
            pureAddress,
            accounts,
            managers.map((c) => c.relationship),
        );
    return (
        managers.find(
            (c) =>
                chosen &&
                c.relationship.delegateAddress === chosen.controllerAddress &&
                c.relationship.delay === chosen.delay,
        ) ??
        managers[0] ??
        null
    );
}
