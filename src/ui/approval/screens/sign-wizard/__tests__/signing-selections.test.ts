/**
 * Unit tests for the picks of an approval, while its plan is read again.
 */
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/preact';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';
import type { ProxySigningPlan } from '../../../../../domain/proxy-signing-plan';
import type { MultisigSigningMode, WizardSelections } from '../types';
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

const pureProxy = (name: string) => ({
    relationshipId: name,
    controllerAddress: 'signer',
    proxyFor: proxyFor(name),
    delay: 0,
});
const ofMultisig = (offers: object) => ({
    kind: KIND.multisig,
    multisigAddress: 'multisig',
    eligibleSignatories: [account('signer')],
    pureProxies: [],
    ownDelegates: [],
    proxies: [],
    ...offers,
});

/** The offers of each sort of pick, the plan that makes them, what names the one picked, and the mode that asks for it. */
const PICKS: [
    string,
    keyof WizardSelections,
    (names: string[]) => object,
    (offer: string) => unknown,
    (picked: any) => string,
    MultisigSigningMode?,
][] = [
    [
        'a pure proxy',
        'selectedPureProxy',
        (names) => ({
            kind: KIND.pure,
            controllerAddress: 'signer',
            proxyFor: proxyFor(names[0]),
            eligiblePureProxies: names.map(pureProxy),
        }),
        pureProxy,
        (picked) => picked.relationshipId,
    ],
    [
        'a signatory',
        'selectedSignatory',
        (names) => ofMultisig({ eligibleSignatories: names.map(account) }),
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
    [
        'the pure proxy of a multisig',
        'selectedMultisigPureProxy',
        (names) => ofMultisig({ pureProxies: names.map(pureProxy) }),
        pureProxy,
        (picked) => picked.relationshipId,
        'pure_proxy',
    ],
    [
        'the account a multisig acts for',
        'selectedMultisigProxy',
        (names) => ofMultisig({ proxies: names.map((name) => relation('multisig', name)) }),
        (name) => relation('multisig', name).relationship,
        (picked) => picked.realAddress,
        'proxy',
    ],
    [
        'the delegate of a multisig',
        'selectedMultisigDelegate',
        (names) => ofMultisig({ ownDelegates: names.map((name) => relation(name, 'multisig')) }),
        (name) => relation(name, 'multisig').relationship,
        (picked) => picked.delegateAddress,
        'delegate',
    ],
];

it.each(PICKS)('keeps %s that was picked for as long as it is offered', async (_, key, plan, offer, nameOf, mode) => {
    const read = (names: string[]) => plan(names) as ProxySigningPlan;
    const { result, rerender } = renderHook(({ names }) => useSigningSelections(names, []), {
        initialProps: { names: read(['alpha', 'beta']) },
    });
    await act(async () => undefined);
    act(() => (mode ? result.current.setMultisigSigningMode(mode) : undefined));
    act(() => result.current.updateSelection('realDelegateEnabled', !mode && key.includes('Delegate')));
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
    if (!mode) return;
    rerender({ names: read([]) });
    await act(async () => undefined);
    expect(result.current.selections.multisigSigningMode).toBe('signatory');
});
