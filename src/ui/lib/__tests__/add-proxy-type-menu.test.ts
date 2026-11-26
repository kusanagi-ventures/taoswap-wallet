import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals';
import { initLanguage } from '../../../i18n';
import { KIND, type ProxyRelationship } from '../../../shared/types';

const createProxyPrefilledRealSig = signal('');
const createProxyPrefilledDelegateSig = signal('');

const { pushMock } = vi.hoisted(() => ({
    pushMock: vi.fn(),
}));

vi.mock('../navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
}));

vi.mock('../store', () => ({
    createProxyPrefilledReal: createProxyPrefilledRealSig,
    createProxyPrefilledDelegate: createProxyPrefilledDelegateSig,
}));

const REAL_ADDR = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const DELEGATE_ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const DELEGATE_ADDR_2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

function makeProxyRel(overrides: Partial<ProxyRelationship> = {}): ProxyRelationship {
    return {
        id: 'rel_1',
        kind: KIND.proxy,
        delegateAddress: DELEGATE_ADDR,
        realAddress: REAL_ADDR,
        proxyType: 'Staking',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...overrides,
    };
}

let hasRegularProxyReal: typeof import('../add-proxy-type-menu').hasRegularProxyReal;
let openAddProxyTypeFlow: typeof import('../add-proxy-type-menu').openAddProxyTypeFlow;
let buildAddProxyTypeMenuItem: typeof import('../add-proxy-type-menu').buildAddProxyTypeMenuItem;

beforeAll(async () => {
    await initLanguage();
    ({ hasRegularProxyReal, openAddProxyTypeFlow, buildAddProxyTypeMenuItem } = await import('../add-proxy-type-menu'));
});

beforeEach(() => {
    pushMock.mockReset();
    createProxyPrefilledRealSig.value = '';
    createProxyPrefilledDelegateSig.value = '';
});

describe('hasRegularProxyReal', () => {
    it('returns true when the account is a regular proxy real', () => {
        expect(hasRegularProxyReal(REAL_ADDR, [makeProxyRel()])).toBe(true);
    });

    it('returns false for pure proxy relationships', () => {
        expect(hasRegularProxyReal(REAL_ADDR, [makeProxyRel({ kind: KIND.pure_proxy, realAddress: REAL_ADDR })])).toBe(
            false,
        );
    });

    it('returns false when no relationship matches the real address', () => {
        expect(hasRegularProxyReal(REAL_ADDR, [])).toBe(false);
    });
});

describe('openAddProxyTypeFlow', () => {
    it('prefills real and navigates to proxy-create', () => {
        openAddProxyTypeFlow(REAL_ADDR, [makeProxyRel()]);
        expect(createProxyPrefilledRealSig.value).toBe(REAL_ADDR);
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });

    it('prefills delegate when exactly one delegate exists', () => {
        openAddProxyTypeFlow(REAL_ADDR, [makeProxyRel()]);
        expect(createProxyPrefilledDelegateSig.value).toBe(DELEGATE_ADDR);
    });

    it('does not prefill delegate when multiple delegates exist', () => {
        openAddProxyTypeFlow(REAL_ADDR, [
            makeProxyRel({ id: 'rel_1', delegateAddress: DELEGATE_ADDR }),
            makeProxyRel({ id: 'rel_2', delegateAddress: DELEGATE_ADDR_2 }),
        ]);
        expect(createProxyPrefilledDelegateSig.value).toBe('');
    });
});

describe('buildAddProxyTypeMenuItem', () => {
    it('returns null when the account is not a regular proxy real', () => {
        expect(buildAddProxyTypeMenuItem(REAL_ADDR, [])).toBeNull();
    });

    it('returns a menu item that opens the add-proxy flow', () => {
        const item = buildAddProxyTypeMenuItem(REAL_ADDR, [makeProxyRel()]);
        expect(item?.label).toBe('Add proxy type');
        item?.onClick();
        expect(createProxyPrefilledRealSig.value).toBe(REAL_ADDR);
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });
});
