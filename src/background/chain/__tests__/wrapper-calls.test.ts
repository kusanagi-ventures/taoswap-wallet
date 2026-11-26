// @vitest-environment node
/**
 * Unit tests for the single source of truth on "already wrapped" proxy calls.
 *
 * Only `proxy.proxy` and `proxy.proxy_announced` carry an inner call. Every other
 * proxy-pallet call is an ordinary dispatch that must stay routable like any call.
 * Names reach this classifier in two spellings: raw metadata names (`Proxy`,
 * `proxy_announced`) and the camel-cased names stored on decoded approval records
 * (`proxy`, `proxyAnnounced`).
 */
import { describe, it, expect } from 'vitest';
import { isProxyWrapperCall } from '../wrapper-calls';

const WRAPPER_CALLS = ['proxy', 'proxy_announced'];

const NON_WRAPPER_CALLS = [
    'add_proxy',
    'remove_proxy',
    'remove_proxies',
    'create_pure',
    'kill_pure',
    'announce',
    'remove_announcement',
    'reject_announcement',
    'poke_deposit',
    'set_real_pays_fee',
];

/** Camel-cased spelling produced by `stringCamelCase` on decoded call records. */
function toCamel(snake: string): string {
    return snake.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
}

describe('isProxyWrapperCall', () => {
    it.each(WRAPPER_CALLS)('treats proxy.%s as a wrapper in both spellings', (callName) => {
        expect(isProxyWrapperCall('Proxy', callName)).toBe(true);
        expect(isProxyWrapperCall('proxy', toCamel(callName))).toBe(true);
    });

    it.each(NON_WRAPPER_CALLS)('treats proxy.%s as an ordinary call in both spellings', (callName) => {
        expect(isProxyWrapperCall('Proxy', callName)).toBe(false);
        expect(isProxyWrapperCall('proxy', toCamel(callName))).toBe(false);
    });

    it('rejects calls from other pallets that share a wrapper call name', () => {
        expect(isProxyWrapperCall('Multisig', 'proxy')).toBe(false);
        expect(isProxyWrapperCall('Utility', 'proxy_announced')).toBe(false);
        expect(isProxyWrapperCall('Balances', 'transfer_keep_alive')).toBe(false);
    });

    it('rejects a missing call name', () => {
        expect(isProxyWrapperCall('Proxy', null)).toBe(false);
        expect(isProxyWrapperCall('Proxy', undefined)).toBe(false);
        expect(isProxyWrapperCall('Proxy', '')).toBe(false);
    });
});
