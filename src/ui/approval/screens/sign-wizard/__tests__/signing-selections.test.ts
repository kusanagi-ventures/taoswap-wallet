/**
 * Unit tests for the picks of an approval, while its plan is read again.
 */
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/preact';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';
import type { ProxySigningPlan } from '../../../../../domain/proxy-signing-plan';
import type { WizardSelections } from '../types';
import { useSigningSelections } from '../useSigningSelections';

vi.mock('../../../../lib/api', () => ({ sendMessage: vi.fn(async () => ({})) }));

afterEach(cleanup);

const account = (address: string) =>
    ({
        id: address,
        label: address,
        address,
        createdAt: '',
        signer: { kind: KIND.software },
    }) as VaultAccountPublicInfo;
const relation = (delegateAddress: string, realAddress: string) => ({
    canExecute: true,
    relationship: {
        id: `${delegateAddress}:${realAddress}`,
        kind: KIND.proxy,
        delegateAddress,
        realAddress,
        proxyType: 'Any',
        delay: 0,
    },
});
const proxyFor = (realAddress: string) => ({ realAddress, proxyType: 'Any', delay: 0 });

/** The offers of each sort of pick, the plan that makes them, and what names the one picked. */
const PICKS: [
    string,
    keyof WizardSelections,
    (names: string[]) => object,
    (offer: string) => unknown,
    (picked: any) => string,
][] = [
    [
        'a pure proxy',
        'selectedPureProxy',
        (names) => ({
            kind: KIND.pure,
            controllerAddress: 'signer',
            proxyFor: proxyFor(names[0]),
            eligiblePureProxies: names.map((name) => ({
                relationshipId: name,
                controllerAddress: 'signer',
                proxyFor: proxyFor(name),
                delay: 0,
            })),
        }),
        (name) => ({ relationshipId: name, controllerAddress: 'signer', proxyFor: proxyFor(name), delay: 0 }),
        (picked) => picked.relationshipId,
    ],
    [
        'a signatory',
        'selectedSignatory',
        (names) => ({
            kind: KIND.multisig,
            multisigAddress: 'multisig',
            eligibleSignatories: names.map(account),
            pureProxies: [],
            ownDelegates: [],
            proxies: [],
        }),
        account,
        (picked) => picked.address,
    ],
    [
        'a delegate',
        'selectedRealDelegate',
        (names) => ({
            kind: 'real_with_delegates',
            allDelegates: names.map((name) => relation(name, 'signer')),
            multisigDelegates: [],
            bestDelegate: { delegateAddress: names[0], proxyFor: proxyFor('signer'), delay: 0 },
        }),
        (name) => relation(name, 'signer').relationship,
        (picked) => picked.delegateAddress,
    ],
    [
        'the signatory of a delegate',
        'selectedMultisigDelegateSignatory',
        (names) => ({
            kind: 'real_with_delegates',
            allDelegates: [relation('multisig', 'signer')],
            multisigDelegates: [{ multisigAddress: 'multisig', threshold: 2, eligibleSignatories: names.map(account) }],
            bestDelegate: null,
        }),
        account,
        (picked) => picked.address,
    ],
    [
        'an account to act for',
        'selectedProxiedAccount',
        (names) => ({
            kind: 'delegate_for_reals',
            proxiedAccounts: names.map((name) => relation('signer', name)),
            bestProxied: { realAddress: names[0], proxyType: 'Any', delay: 0 },
        }),
        (name) => relation('signer', name).relationship,
        (picked) => picked.realAddress,
    ],
];

it.each(PICKS)('keeps %s that was picked for as long as it is offered', async (_, key, plan, offer, nameOf) => {
    const read = (names: string[]) => plan(names) as ProxySigningPlan;
    const { result, rerender } = renderHook(({ names }) => useSigningSelections(names, []), {
        initialProps: { names: read(['alpha', 'beta']) },
    });
    await act(async () => undefined);
    act(() => result.current.updateSelection('realDelegateEnabled', key.includes('Delegate')));
    act(() => result.current.updateSelection(key, offer('beta') as never));
    const picked = () => nameOf(result.current.selections[key]);
    expect(picked()).toBe('beta');

    for (const names of [
        ['alpha', 'beta'],
        ['aaron', 'alpha', 'beta'],
        ['beta', 'gamma'],
    ]) {
        rerender({ names: read(names) });
        await act(async () => undefined);
        expect([names, picked()]).toEqual([names, 'beta']);
    }
    rerender({ names: read(['gamma']) });
    await act(async () => undefined);
    expect(picked()).toBe('gamma');
});
