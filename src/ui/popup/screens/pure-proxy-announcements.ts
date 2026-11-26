import type { PendingAnnouncement } from '../../../shared/types';

const ADD_PROXY_DESCRIPTION = 'proxy.addProxy';
const PROXY_TYPE_ARG = 'proxyType';
const DELAY_ARG = 'delay';
const LIVE_STATUSES = ['pending', 'ready'];

/**
 * True when the wallet already holds an announcement for exactly this add-proxy intent.
 * Decoded argument names arrive camelCased, so the runtime's `proxy_type` reads as `proxyType`
 * here — matching the snake_case name never finds anything.
 */
export function hasPendingAddProxyAnnouncement(
    announcements: readonly PendingAnnouncement[],
    intent: { realAddress: string; proxyType: string; delay: number },
): boolean {
    return announcements.some(
        (announcement) =>
            announcement.realAddress === intent.realAddress &&
            LIVE_STATUSES.includes(announcement.status) &&
            announcement.description === ADD_PROXY_DESCRIPTION &&
            announcement.decodedArgs?.some((arg) => arg.name === PROXY_TYPE_ARG && arg.value === intent.proxyType) &&
            announcement.decodedArgs?.some((arg) => arg.name === DELAY_ARG && arg.value === String(intent.delay)),
    );
}
