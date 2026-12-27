import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../../i18n';
import { buildStakingExecutionModel } from '../../../domain/staking-proxy-routes';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../shared/types';
import { claimCost, claimNotes, claimVerdict, claimWay } from '../root-claim';

const account = (address: string, kind: string, more = {}) =>
    ({ id: address, label: address, address, createdAt: '', signer: { kind }, ...more }) as VaultAccountPublicInfo;
const OWNER = account('5Owner', KIND.software);
const WATCHED = account('5Watched', KIND.watch_only);
const PURE = account('5Pure', KIND.pure_proxy);
const MULTISIG = account('5Multisig', KIND.multisig, {
    signer: { kind: KIND.multisig, signatories: [], threshold: 2 },
});
const allowsClaims = (proxyType: string) => ({
    proxyType,
    mode: 'Allow',
    calls: [{ palletName: 'subtensorModule', callName: 'claimRootWithHotkey' }],
});

let relationships = 0;
const through = (real: string, delegate: string, proxyType = 'Staking', delay = 0, kind: string = KIND.proxy) =>
    ({
        id: `route-${++relationships}`,
        kind,
        realAddress: real,
        delegateAddress: delegate,
        proxyType,
        delay,
        createdAt: '',
        realPaysFee: false,
    }) as ProxyRelationship;

const wayOf = (selected: VaultAccountPublicInfo, proxyRelationships: ProxyRelationship[] = []) =>
    claimWay(
        buildStakingExecutionModel({
            input: { operation: 'claim', selectedNetuid: 0, selectedAccountAddress: selected.address },
            accounts: [OWNER, WATCHED, PURE, MULTISIG],
            proxyRelationships,
            proxyFilter: {
                specVersion: 602,
                types: [],
                filters: [
                    allowsClaims('Staking'),
                    allowsClaims('RootClaim'),
                    { proxyType: 'Transfer', mode: 'Allow', calls: [{ palletName: 'balances', callName: '*' }] },
                ],
            } as never,
        }),
    );

describe('who signs a claim', () => {
    it('is the account itself, whatever proxies it has', () => {
        expect(wayOf(OWNER, [through('5Owner', '5Watched')])).toEqual({ kind: 'direct' });
    });

    it('is a proxy that may claim, one without a delay first', () => {
        const slow = through('5Watched', '5Owner', 'Staking', 100);
        const fast = through('5Watched', '5Owner', 'RootClaim');
        const way = wayOf(WATCHED, [slow, through('5Watched', '5Owner', 'Transfer'), fast]);
        expect(way.kind === 'proxy' && way.routes.map(({ id }) => id)).toEqual([fast.id, slow.id]);
    });

    it('is the multisig, by an operation', () => {
        expect(wayOf(MULTISIG)).toEqual({
            kind: 'multisig',
            multisigAddress: '5Multisig',
            redirectKind: 'direct_multisig',
        });
        expect(wayOf(PURE, [through('5Pure', '5Multisig', 'Any', 0, KIND.pure_proxy)])).toEqual({
            kind: 'multisig',
            multisigAddress: '5Multisig',
            redirectKind: 'pure_proxy_owned_by_multisig',
        });
    });

    it('is nobody here for an account that is only watched', () => {
        expect(wayOf(WATCHED)).toEqual({ kind: 'none', reason: 'common:execution.watchOnlyCannotSign' });
        expect(wayOf(PURE)).toEqual({ kind: 'none', reason: 'common:execution.pureProxyControllerMissing' });
    });
});

describe('what a claim is worth', () => {
    beforeAll(async () => {
        await initLanguage();
    });
    const claim = (claimableRao: string, forfeitedRao = '0') => ({
        hotkey: '',
        name: '',
        accruedRao: '9',
        claimableRao,
        forfeitedRao,
        callDataHex: '0x',
    });

    it('is weighed against its fee, once known', () => {
        expect(claimVerdict(claim('0'), null)).toBe('tooLittle');
        expect(claimVerdict(claim('6890997'), null)).toBe('pays');
        expect(claimVerdict(claim('6890997'), 7534512n)).toBe('costsMore');
        expect(claimVerdict(claim('7534512'), 7534512n)).toBe('costsMore');
        expect(claimVerdict(claim('7534513'), 7534512n)).toBe('pays');
    });

    it('is weighed against both fees when it is announced first', () => {
        expect(claimCost({ estimatedFeeRao: '7534512' })).toBe(7534512n);
        expect(claimCost({ estimatedFeeRao: '100000', executionFeeRao: '7600000' })).toBe(7700000n);
    });

    it('is said to use up every share, and what it leaves to others when that can be read', () => {
        expect(claimNotes(claim('6890997'))).toEqual([expect.stringMatching(/uses up all your shares/)]);
        expect(claimNotes(claim('6890997', '49999'))).toHaveLength(1);
        expect(claimNotes(claim('6890997', '2928406'))[1]).toMatch(/^About 0\.0029 TAO stays with/);
    });
});
