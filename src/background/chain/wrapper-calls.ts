/**
 * Single source of truth for "already wrapped" proxy calls.
 *
 * Only `proxy.proxy` and `proxy.proxy_announced` carry an inner call; every other
 * proxy-pallet call is an ordinary dispatch. Call names reach callers in two
 * spellings -- raw metadata names (`Proxy`, `proxy_announced`) and the camel-cased
 * names stored on decoded approval records (`proxy`, `proxyAnnounced`) -- so both
 * arguments are normalized before comparison.
 */
import { stringCamelCase } from '@polkadot/util';
import { PALLETS, CALLS } from './pallets';

const PROXY_PALLET = stringCamelCase(PALLETS.Proxy);

const PROXY_WRAPPER_CALLS = new Set(
    [CALLS.Proxy.proxy, CALLS.Proxy.proxy_announced].map((name) => stringCamelCase(name)),
);

/** True when the call already carries an inner call the proxy pallet dispatches. */
export function isProxyWrapperCall(palletName: string, callName: string | null | undefined): boolean {
    if (!callName) return false;
    return stringCamelCase(palletName) === PROXY_PALLET && PROXY_WRAPPER_CALLS.has(stringCamelCase(callName));
}
