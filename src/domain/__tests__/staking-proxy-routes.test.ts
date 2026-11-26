import { describe, expect, it } from 'vitest';
import { SUBTENSOR_MODULE_PALLET } from '../../shared/constants';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../shared/types';
import {
    applyStakingProxyRouteEligibility,
    buildStakingExecutionModel,
    buildStakingAccountCandidates,
    findStakingProxyRouteById,
    getStakingExecutionPlanForAccount,
    getStakingProxyRoutesForAccount,
} from '../staking-proxy-routes';

const REAL = '5Real';
const PURE = '5Pure';
const DELEGATE_A = '5DelegateA';
const DELEGATE_B = '5DelegateB';
const MULTISIG = '5Multisig';
const WATCH = '5Watch';
const ROMAN = '5Roman';
const TESTNET = '5Testnet';
const LEDGER = '5Ledger';

function account(
    address: string,
    kind: VaultAccountPublicInfo['signer']['kind'] = KIND.software,
    label = address,
): VaultAccountPublicInfo {
    return {
        id: address,
        address,
        label,
        createdAt: '2026-06-05T00:00:00.000Z',
        signer: { kind } as VaultAccountPublicInfo['signer'],
    };
}

function relationship(
    params: Partial<ProxyRelationship> & Pick<ProxyRelationship, 'realAddress' | 'delegateAddress' | 'proxyType'>,
): ProxyRelationship {
    return {
        id: `${params.realAddress}-${params.delegateAddress}-${params.proxyType}-${params.delay ?? 0}`,
        kind: params.kind ?? KIND.proxy,
        realAddress: params.realAddress,
        delegateAddress: params.delegateAddress,
        proxyType: params.proxyType,
        delay: params.delay ?? 0,
        createdAt: '2026-06-05T00:00:00.000Z',
        realPaysFee: params.realPaysFee ?? false,
    };
}

describe('staking proxy routes', () => {
    it('prefers Staking over Any for staking execution', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A), account(DELEGATE_B)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' }),
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Staking' }),
        ]);

        expect(routes.map((route) => route.proxyType)).toEqual(['Staking', 'Any']);
    });

    it('treats pure proxy with one controller as forced proxy with a default route', () => {
        const pure = account(PURE, KIND.pure_proxy, 'Pure');
        const accounts = [pure, account(DELEGATE_A)];
        const rel = relationship({
            kind: KIND.pure_proxy,
            realAddress: PURE,
            delegateAddress: DELEGATE_A,
            proxyType: 'Any',
        });

        const plan = getStakingExecutionPlanForAccount(pure, accounts, [rel]);

        expect(plan.mode).toBe('forced_proxy');
        expect(plan.defaultRouteId).toBe(rel.id);
        expect(plan.routes[0].executionSignerAddress).toBe(DELEGATE_A);
    });

    it('does not silently select a default route when multiple proxy routes exist', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A), account(DELEGATE_B)];
        const plan = getStakingExecutionPlanForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Staking' }),
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Staking' }),
        ]);

        expect(plan.mode).toBe('optional_proxy');
        expect(plan.routes).toHaveLength(2);
        expect(plan.defaultRouteId).toBeUndefined();
    });

    it('requires delegate selection when a forced proxy has multiple executable routes', () => {
        const pure = account(PURE, KIND.pure_proxy, 'Pure');
        const relationships = [
            relationship({
                kind: KIND.pure_proxy,
                realAddress: PURE,
                delegateAddress: DELEGATE_A,
                proxyType: 'Any',
            }),
            relationship({
                kind: KIND.pure_proxy,
                realAddress: PURE,
                delegateAddress: DELEGATE_B,
                proxyType: 'Any',
            }),
        ];

        const model = buildStakingExecutionModel({
            input: {
                operation: 'stake',
                selectedNetuid: 1,
                selectedAccountAddress: PURE,
            },
            accounts: [pure, account(DELEGATE_A), account(DELEGATE_B)],
            proxyRelationships: relationships,
            proxyFilter: {
                specVersion: 1,
                types: [],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
        });

        expect(model.proxyExecution.mode).toBe('forced_proxy');
        expect(model.proxyExecution.routes).toHaveLength(2);
        expect(model.proxyExecution.selectedRouteId).toBeUndefined();
        expect(model.stakingUnavailableReason).toBeNull();
    });

    it('resolves route ids only from wallet relationships', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A)];
        const rel = relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Staking' });

        expect(findStakingProxyRouteById(rel.id, accounts, [rel])?.proxyFor).toEqual({
            realAddress: REAL,
            proxyType: 'Staking',
            delay: 0,
        });
        expect(findStakingProxyRouteById('missing', accounts, [rel])).toBeNull();
    });

    it('rejects self-proxy relationships in route lookup and route building', () => {
        const real = account(REAL, KIND.software, 'Real');
        const self = relationship({ realAddress: REAL, delegateAddress: REAL, proxyType: 'Any' });

        expect(getStakingProxyRoutesForAccount(real, [real], [self])).toEqual([]);
        expect(findStakingProxyRouteById(self.id, [real], [self])).toBeNull();
    });

    it('marks routes executable only when runtime proxy filter permits the exact staking call', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A), account(DELEGATE_B)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Staking' }),
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Registration' }),
        ]);

        const decorated = applyStakingProxyRouteEligibility(
            routes,
            {
                specVersion: 1,
                types: [],
                filters: [
                    {
                        proxyType: 'Staking',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: '*' }],
                    },
                    {
                        proxyType: 'Registration',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
                    },
                ],
            },
            'addStakeLimit',
        );

        expect(decorated.find((route) => route.proxyType === 'Staking')?.canExecute).toBe(true);
        expect(decorated.find((route) => route.proxyType === 'Registration')?.canExecute).toBe(false);
        expect(decorated.find((route) => route.proxyType === 'Registration')?.disabledReason).toEqual({
            key: 'common:execution.cannotExecute',
            params: { proxyType: 'Registration', callName: 'addStakeLimit' },
        });
    });

    it('marks a route executable only when runtime proxy filter permits at least one potential staking call', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A), account(DELEGATE_B)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Staking' }),
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Registration' }),
        ]);

        const decorated = applyStakingProxyRouteEligibility(
            routes,
            {
                specVersion: 1,
                types: [],
                filters: [
                    {
                        proxyType: 'Staking',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: '*' }],
                    },
                    {
                        proxyType: 'Registration',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
                    },
                ],
            },
            ['removeStake', 'removeStakeLimit', 'removeStakeFullLimit'],
        );

        expect(decorated.find((route) => route.proxyType === 'Staking')?.canExecute).toBe(true);
        expect(decorated.find((route) => route.proxyType === 'Registration')).toMatchObject({
            canExecute: false,
            disabledReason: { key: 'common:execution.cannotExecuteStaking', params: { proxyType: 'Registration' } },
        });
    });

    it('keeps route selection fail-closed for incomplete swap operation state', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A), account(DELEGATE_B)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' }),
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Registration' }),
        ]);

        const decorated = applyStakingProxyRouteEligibility(
            routes,
            {
                specVersion: 1,
                types: [],
                filters: [
                    {
                        proxyType: 'Any',
                        mode: 'AllowAll',
                        calls: [],
                    },
                    {
                        proxyType: 'Registration',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
                    },
                ],
            },
            ['swapStakeLimit', 'moveStake'],
        );

        expect(decorated.find((route) => route.proxyType === 'Any')?.canExecute).toBe(true);
        expect(decorated.find((route) => route.proxyType === 'Registration')?.canExecute).toBe(false);
    });

    it('fails open with a cautionary tooltip when runtime proxy permissions are unavailable', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Staking' }),
        ]);

        expect(applyStakingProxyRouteEligibility(routes, undefined, 'addStakeLimit')[0]).toMatchObject({
            canExecute: true,
            badgeVariant: 'proxy',
            tooltip: 'common:execution.permissionsUnverified',
            disabledReason: undefined,
        });
        expect(
            applyStakingProxyRouteEligibility(routes, { specVersion: 1, types: [], filters: [] }, 'addStakeLimit')[0],
        ).toMatchObject({
            canExecute: true,
            badgeVariant: 'proxy',
            tooltip: 'common:execution.permissionsUnverified',
            disabledReason: undefined,
        });
    });

    it('keeps an Any route usable with its broad-access warning when filter data is absent', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' }),
        ]);

        expect(applyStakingProxyRouteEligibility(routes, undefined, 'addStakeLimit')[0]).toMatchObject({
            canExecute: true,
            badgeVariant: 'proxy',
            tooltip: 'common:execution.anyProxyBroadAccessWarning',
            disabledReason: undefined,
        });
    });

    it('fails open when permission data is missing for the route proxy type', () => {
        const real = account(REAL);
        const accounts = [real, account(DELEGATE_A), account(DELEGATE_B)];
        const routes = getStakingProxyRoutesForAccount(real, accounts, [
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Staking' }),
            relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Registration' }),
        ]);

        const decorated = applyStakingProxyRouteEligibility(
            routes,
            {
                specVersion: 1,
                types: [],
                filters: [
                    {
                        proxyType: 'Staking',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: '*' }],
                    },
                ],
            },
            'addStakeLimit',
        );

        expect(decorated.find((route) => route.proxyType === 'Staking')?.canExecute).toBe(true);
        expect(decorated.find((route) => route.proxyType === 'Registration')).toMatchObject({
            canExecute: true,
            badgeVariant: 'proxy',
            tooltip: 'common:execution.permissionsUnverified',
            disabledReason: undefined,
        });
    });

    it('sorts execution model route rows by display label without changing selected route id', () => {
        const real = account(REAL, KIND.software, 'Real');
        const zed = account(DELEGATE_A, KIND.software, 'Zed');
        const alpha = account(DELEGATE_B, KIND.software, 'Alpha');
        const selected = relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' });
        const firstByName = relationship({ realAddress: REAL, delegateAddress: DELEGATE_B, proxyType: 'Staking' });

        const model = buildStakingExecutionModel({
            input: {
                operation: 'stake',
                selectedNetuid: 1,
                selectedAccountAddress: REAL,
                selectedExecutionRouteId: selected.id,
            },
            accounts: [real, zed, alpha],
            proxyRelationships: [selected, firstByName],
            proxyFilter: {
                specVersion: 1,
                types: [],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
        });

        expect(model.routes.map((route) => route.displayLabel)).toEqual(['Alpha', 'Zed']);
        expect(model.selectedRouteId).toBe(selected.id);
    });

    it('uses real account display fields for delegate-first proxy route rows', () => {
        const delegate = account(DELEGATE_A, KIND.software, 'Delegate');
        const rel = relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' });

        const model = buildStakingExecutionModel({
            input: {
                operation: 'stake',
                selectedNetuid: 1,
                selectedAccountAddress: DELEGATE_A,
                selectedExecutionRouteId: rel.id,
            },
            accounts: [delegate],
            proxyRelationships: [rel],
            proxyFilter: {
                specVersion: 1,
                types: [],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
        });

        expect(model.routes[0]).toMatchObject({
            kind: 'delegate_for_real',
            displayAddress: REAL,
            displayLabel: REAL,
            summaryLabel: REAL,
            stakingAccountAddress: REAL,
            executionSignerAddress: DELEGATE_A,
        });
        expect(model.feePayer).toMatchObject({ address: DELEGATE_A, label: 'Delegate' });
    });

    it('validates route lookup against staking account and execution signer context', () => {
        const real = account(REAL);
        const delegate = account(DELEGATE_A, KIND.software, 'Delegate');
        const rel = relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' });

        expect(
            findStakingProxyRouteById(rel.id, [real, delegate], [rel], {
                stakingAccountAddress: REAL,
                executionSignerAddress: DELEGATE_A,
            }),
        ).not.toBeNull();
        expect(
            findStakingProxyRouteById(rel.id, [real, delegate], [rel], {
                stakingAccountAddress: DELEGATE_A,
                executionSignerAddress: DELEGATE_A,
            }),
        ).toBeNull();
    });

    it('disables Registration consistently for Buy, Sell, and Swap from one eligibility source', () => {
        const real = account(REAL);
        const delegate = account(DELEGATE_A, KIND.software, 'Delegate');
        const rel = relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Registration' });
        const proxyFilter = {
            specVersion: 1,
            types: [],
            filters: [
                {
                    proxyType: 'Registration',
                    mode: 'Allow' as const,
                    calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
                },
            ],
        };

        for (const input of [
            { operation: 'stake' as const, selectedNetuid: 1 },
            { operation: 'unstake' as const, selectedNetuid: 1 },
            { operation: 'swap' as const, selectedNetuid: 1, destinationNetuid: 2 },
        ]) {
            const model = buildStakingExecutionModel({
                input: { ...input, selectedAccountAddress: REAL },
                accounts: [real, delegate],
                proxyRelationships: [rel],
                proxyFilter,
            });
            expect(model.routes[0]).toMatchObject({
                proxyType: 'Registration',
                canExecute: false,
                badgeVariant: 'warning',
            });
        }
    });

    it('separates execute-via-proxy routes from act-on-behalf routes for a delegate account', () => {
        const roman = account(ROMAN, KIND.software, 'Roman');
        const testnet = account(TESTNET, KIND.software, 'Testnet');
        const ledger = account(LEDGER, KIND.software, 'Ledger 0');
        const relTestnetToLedger = relationship({
            realAddress: TESTNET,
            delegateAddress: LEDGER,
            proxyType: 'Any',
            delay: 5,
        });
        const relRomanToTestnetAny = relationship({
            realAddress: ROMAN,
            delegateAddress: TESTNET,
            proxyType: 'Any',
            delay: 0,
        });
        const relRomanToTestnetRegistration = relationship({
            realAddress: ROMAN,
            delegateAddress: TESTNET,
            proxyType: 'Registration',
            delay: 0,
        });

        const model = buildStakingExecutionModel({
            input: { operation: 'stake', selectedNetuid: 1, selectedAccountAddress: TESTNET },
            accounts: [roman, testnet, ledger],
            proxyRelationships: [relTestnetToLedger, relRomanToTestnetAny, relRomanToTestnetRegistration],
            proxyFilter: {
                specVersion: 1,
                types: [],
                filters: [
                    { proxyType: 'Any', mode: 'AllowAll', calls: [] },
                    {
                        proxyType: 'Registration',
                        mode: 'Allow',
                        calls: [{ palletName: SUBTENSOR_MODULE_PALLET, callName: 'register' }],
                    },
                ],
            },
        });

        expect(model.proxyExecution.routes.map((route) => route.kind)).toEqual(['real_delegate']);
        expect(model.proxyExecution.routes.map((route) => route.primaryLabel)).toEqual(['Ledger 0']);
        expect(model.actOnBehalfExecution.routes.map((route) => route.kind)).toEqual([
            'delegate_for_real',
            'delegate_for_real',
        ]);
        expect(model.actOnBehalfExecution.routes.map((route) => route.primaryLabel)).toEqual(['Roman', 'Roman']);
        expect(model.actOnBehalfExecution.routes.find((route) => route.proxyType === 'Registration')).toMatchObject({
            canExecute: false,
            badgeVariant: 'warning',
            tooltip: {
                key: 'common:execution.cannotExecute',
                params: { proxyType: 'Registration', callName: 'addStakeLimit' },
            },
        });
    });

    it('resolves act-on-behalf selection to real staking account and selected delegate signer', () => {
        const testnet = account(TESTNET, KIND.software, 'Testnet');
        const rel = relationship({
            realAddress: ROMAN,
            delegateAddress: TESTNET,
            proxyType: 'Any',
            realPaysFee: true,
        });

        const model = buildStakingExecutionModel({
            input: {
                operation: 'stake',
                selectedNetuid: 1,
                selectedAccountAddress: TESTNET,
                selectedExecutionRouteId: rel.id,
            },
            accounts: [testnet],
            proxyRelationships: [rel],
            proxyFilter: {
                specVersion: 1,
                types: [],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
        });

        expect(model.effectiveExecution).toMatchObject({
            kind: 'act_on_behalf',
            stakingAccountAddress: ROMAN,
            executionSignerAddress: TESTNET,
            selectedExecutionRouteId: rel.id,
        });
        expect(model.effectiveExecution.feePayer).toMatchObject({
            address: ROMAN,
            label: ROMAN,
            description: 'common:fee.realPaysFee',
        });
    });

    it('resolves fee payer to delegate when delay>0 even with realPaysFee', () => {
        const testnet = account(TESTNET, KIND.software, 'Testnet');
        const rel = relationship({
            realAddress: ROMAN,
            delegateAddress: TESTNET,
            proxyType: 'Any',
            delay: 5,
            realPaysFee: true,
        });

        const model = buildStakingExecutionModel({
            input: {
                operation: 'stake',
                selectedNetuid: 1,
                selectedAccountAddress: ROMAN,
                selectedExecutionRouteId: rel.id,
            },
            accounts: [testnet, account(ROMAN, KIND.software, 'Roman')],
            proxyRelationships: [rel],
            proxyFilter: {
                specVersion: 1,
                types: [],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
        });

        expect(model.effectiveExecution.feePayer).toMatchObject({
            address: TESTNET,
            description: 'common:fee.delegatePaysFee',
        });
    });
});

describe('staking account candidates', () => {
    it('classifies direct signers and direct multisig accounts', () => {
        const direct = account(REAL);
        const multisig = account(MULTISIG, KIND.multisig, 'Multisig');
        const candidates = buildStakingAccountCandidates({
            accounts: [multisig, direct],
            proxyRelationships: [],
        });

        expect(candidates.find((candidate) => candidate.account.address === REAL)).toMatchObject({
            status: 'selectable',
        });
        expect(candidates.find((candidate) => candidate.account.address === MULTISIG)).toMatchObject({
            status: 'multisig_redirect',
            multisigAddress: MULTISIG,
            redirectKind: 'direct_multisig',
        });
    });

    it('keeps stale pure proxies visible but disabled', () => {
        const pure = account(PURE, KIND.pure_proxy, 'Pure');
        const candidates = buildStakingAccountCandidates({
            accounts: [pure],
            proxyRelationships: [],
            pureProxyChainStatuses: {
                [PURE]: { status: 'not_found', genesisHash: '0xgenesis', checkedAt: 1 },
            },
        });

        expect(candidates[0]).toMatchObject({
            status: 'disabled',
            disabledReason: 'common:execution.pureProxyNotFound',
            badgeVariant: 'warning',
        });
    });

    it('classifies pure proxy controllers without treating multisig controllers as missing', () => {
        const pure = account(PURE, KIND.pure_proxy, 'Pure');
        const delegate = account(DELEGATE_A);
        const multisig = account(MULTISIG, KIND.multisig, 'Multisig');

        expect(
            buildStakingAccountCandidates({
                accounts: [pure, delegate],
                proxyRelationships: [
                    relationship({
                        kind: KIND.pure_proxy,
                        realAddress: PURE,
                        delegateAddress: DELEGATE_A,
                        proxyType: 'Staking',
                    }),
                ],
            })[1],
        ).toMatchObject({ status: 'selectable' });

        expect(
            buildStakingAccountCandidates({
                accounts: [pure, multisig],
                proxyRelationships: [
                    relationship({
                        kind: KIND.pure_proxy,
                        realAddress: PURE,
                        delegateAddress: MULTISIG,
                        proxyType: 'Staking',
                    }),
                ],
            }).find((candidate) => candidate.account.address === PURE),
        ).toMatchObject({
            status: 'multisig_redirect',
            multisigAddress: MULTISIG,
            redirectKind: 'pure_proxy_owned_by_multisig',
        });
    });

    it('classifies regular proxy accounts controlled by signers or multisig', () => {
        const real = account(REAL, KIND.watch_only, 'Proxy Real');
        const delegate = account(DELEGATE_A);
        const multisig = account(MULTISIG, KIND.multisig, 'Multisig');

        expect(
            buildStakingAccountCandidates({
                accounts: [real, delegate],
                proxyRelationships: [
                    relationship({ realAddress: REAL, delegateAddress: DELEGATE_A, proxyType: 'Any' }),
                ],
            }).find((candidate) => candidate.account.address === REAL),
        ).toMatchObject({ status: 'selectable' });

        expect(
            buildStakingAccountCandidates({
                accounts: [real, multisig],
                proxyRelationships: [relationship({ realAddress: REAL, delegateAddress: MULTISIG, proxyType: 'Any' })],
            }).find((candidate) => candidate.account.address === REAL),
        ).toMatchObject({
            status: 'multisig_redirect',
            multisigAddress: MULTISIG,
            redirectKind: 'proxy_owned_by_multisig',
        });
    });

    it('disables accounts without a staking signer', () => {
        const pure = account(PURE, KIND.pure_proxy, 'Pure');
        const watch = account(WATCH, KIND.watch_only, 'Watch');
        const candidates = buildStakingAccountCandidates({
            accounts: [pure, watch],
            proxyRelationships: [],
        });

        expect(candidates.find((candidate) => candidate.account.address === PURE)).toMatchObject({
            status: 'disabled',
            disabledReason: 'common:execution.noPureProxyController',
        });
        expect(candidates.find((candidate) => candidate.account.address === WATCH)).toMatchObject({
            status: 'disabled',
            disabledReason: 'common:execution.watchOnlyCannotStake',
        });
    });
});
