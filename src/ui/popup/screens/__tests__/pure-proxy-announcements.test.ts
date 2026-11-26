import { describe, expect, it } from 'vitest';
import type { PendingAnnouncement } from '../../../../shared/types';
import { hasPendingAddProxyAnnouncement } from '../pure-proxy-announcements';

const PURE_ADDRESS = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

function announcement(overrides: Partial<PendingAnnouncement> = {}): PendingAnnouncement {
    return {
        id: 'ann_1',
        realAddress: PURE_ADDRESS,
        delegateAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        callHash: '0xabc',
        status: 'pending',
        description: 'proxy.addProxy',
        decodedArgs: [
            { name: 'proxyType', value: 'Staking' },
            { name: 'delay', value: '10' },
        ],
        ...overrides,
    } as PendingAnnouncement;
}

const INTENT = { realAddress: PURE_ADDRESS, proxyType: 'Staking', delay: 10 };

describe('hasPendingAddProxyAnnouncement', () => {
    it('matches an announcement for the same type and delay', () => {
        expect(hasPendingAddProxyAnnouncement([announcement()], INTENT)).toBe(true);
    });

    it('matches a ready announcement as well as a pending one', () => {
        expect(hasPendingAddProxyAnnouncement([announcement({ status: 'ready' })], INTENT)).toBe(true);
    });

    it('ignores announcements of another pure proxy', () => {
        const other = announcement({ realAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' });
        expect(hasPendingAddProxyAnnouncement([other], INTENT)).toBe(false);
    });

    it.each([
        ['another proxy type', [{ name: 'proxyType', value: 'Any' }] as const],
        ['the runtime snake_case name the decoder never emits', [{ name: 'proxy_type', value: 'Staking' }] as const],
    ])('does not match %s', (_label, args) => {
        const candidate = announcement({ decodedArgs: [...args, { name: 'delay', value: '10' }] });
        expect(hasPendingAddProxyAnnouncement([candidate], INTENT)).toBe(false);
    });

    it('does not match another delay', () => {
        const candidate = announcement({
            decodedArgs: [
                { name: 'proxyType', value: 'Staking' },
                { name: 'delay', value: '20' },
            ],
        });
        expect(hasPendingAddProxyAnnouncement([candidate], INTENT)).toBe(false);
    });

    it.each([
        ['an executed announcement', { status: 'executed' as const }],
        ['another call', { description: 'proxy.removeProxy' }],
    ])('does not match %s', (_label, overrides) => {
        expect(hasPendingAddProxyAnnouncement([announcement(overrides)], INTENT)).toBe(false);
    });
});
