/**
 * The proxy-pallet slice of a live `proxyFilterRuntimeApi.getProxyFilters([3])` response on
 * subtensor spec 449, captured from a running node — `NonTransfer` is proxy type index 3.
 *
 * Names are given as the runtime returns them (PascalCase pallet, snake_case call); the wallet
 * canonicalizes both with `stringCamelCase` when parsing, which is what `NON_TRANSFER_PROXY_CALLS`
 * reproduces. Every entry carries `constraint: null`: the runtime API has no way to express the
 * nested `do_proxy` rules, which is exactly why the wallet has to mirror them itself.
 */
import { stringCamelCase } from '@polkadot/util';

/** Verbatim proxy-pallet entries from the live response, before wallet canonicalization. */
export const NON_TRANSFER_PROXY_CALLS_RUNTIME_JSON = [
    { palletName: 'Proxy', palletIndex: '16', callName: 'proxy', callIndex: '0', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'add_proxy', callIndex: '1', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'remove_proxy', callIndex: '2', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'remove_proxies', callIndex: '3', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'create_pure', callIndex: '4', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'kill_pure', callIndex: '5', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'announce', callIndex: '6', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'remove_announcement', callIndex: '7', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'reject_announcement', callIndex: '8', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'proxy_announced', callIndex: '9', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'poke_deposit', callIndex: '10', constraint: null },
    { palletName: 'Proxy', palletIndex: '16', callName: 'set_real_pays_fee', callIndex: '11', constraint: null },
] as const;

/**
 * The same entries after canonicalization, produced with the very function the parser uses:
 * `canonicalizeProxyPalletName` and `canonicalizeProxyCallName` in `src/background/proxy-filter.ts`
 * both delegate to `stringCamelCase`. Deriving instead of restating keeps the fixture honest — if
 * `stringCamelCase` ever treated one of these names differently, this changes with it.
 */
export const NON_TRANSFER_PROXY_CALLS = NON_TRANSFER_PROXY_CALLS_RUNTIME_JSON.map((entry) => ({
    palletName: stringCamelCase(entry.palletName),
    callName: stringCamelCase(entry.callName),
}));
