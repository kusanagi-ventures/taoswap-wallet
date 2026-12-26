import { describe, expect, it, vi } from 'vitest';
import { MIN_RELAY_BALANCE_RAO } from '../../shared/constants';
import { KIND, type VaultAccountPublicInfo } from '../../shared/types';
import {
    computeRelayBalanceThresholdRao,
    isRelayEffective,
    resolveMevWrapperPaymentAddress,
    resolveStakingMevRelayFlags,
    resolveWrapperFeePayerAddress,
    canUseExternalRelay,
    validatePersonalRelay,
    normalizeStakingMevRelayFields,
    resolveRelayAvailability,
    resolveRelayServiceAvailability,
} from '../relay-policy';
import { isEffectiveMevShield } from '../mev-policy';
import type { StakingRoute } from '../../shared/staking-transaction-routes';
import { ROOT_SUBNET } from '../../shared/constants';
import type { StakingFeeContext } from '../staking-fee-lines';

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

const ROMAN = '5Roman';
const RELAY = '5Relay';

function baseCtx(overrides: Partial<StakingFeeContext> = {}): StakingFeeContext {
    return {
        operation: 'stake',
        innerFeeRao: '100000',
        wrapperFeeRao: '50000',
        mevShield: false,
        relayEnabled: false,
        relayMode: 'personal',
        compensateRelayFee: false,
        viaProxy: false,
        proxyDelay: 0,
        realPaysFee: false,
        stakingAccountAddress: ROMAN,
        executionSignerAddress: ROMAN,
        personalRelayAddress: null,
        ...overrides,
    };
}

function makeAccount(address: string, kind: string = KIND.software): VaultAccountPublicInfo {
    return {
        id: address,
        label: address,
        address,
        createdAt: new Date().toISOString(),
        signer: { kind } as VaultAccountPublicInfo['signer'],
    };
}

describe('relay fee helpers', () => {
    describe('resolveMevWrapperPaymentAddress', () => {
        it('uses relay when personal relay is active', () => {
            expect(resolveMevWrapperPaymentAddress('5Exec', true, RELAY)).toBe(RELAY);
        });

        it('uses execution signer when personal relay is inactive', () => {
            expect(resolveMevWrapperPaymentAddress('5Exec', false, RELAY)).toBe('5Exec');
            expect(resolveMevWrapperPaymentAddress('5Exec', true, undefined)).toBe('5Exec');
            expect(resolveMevWrapperPaymentAddress('5Exec', false, undefined)).toBe('5Exec');
        });
    });

    describe('resolveStakingMevRelayFlags', () => {
        it('returns useRelay false when mev off', () => {
            expect(resolveStakingMevRelayFlags(baseCtx({ mevShield: false }))).toEqual({ useRelay: false });
        });

        it('blocks relay via proxy (external mode)', () => {
            expect(
                resolveStakingMevRelayFlags(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'external',
                        viaProxy: true,
                    }),
                ),
            ).toEqual({ useRelay: false });
        });

        it('blocks personal relay via proxy', () => {
            expect(
                resolveStakingMevRelayFlags(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'personal',
                        personalRelayAddress: RELAY,
                        viaProxy: true,
                    }),
                ),
            ).toEqual({ useRelay: false });
        });

        it('returns personal relay fields when configured', () => {
            expect(
                resolveStakingMevRelayFlags(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'personal',
                        personalRelayAddress: RELAY,
                        compensateRelayFee: true,
                    }),
                ),
            ).toEqual({
                useRelay: true,
                relayAddress: RELAY,
                compensateRelayFee: true,
            });
        });
    });

    describe('resolveWrapperFeePayerAddress', () => {
        it('returns null for external relay', () => {
            expect(
                resolveWrapperFeePayerAddress(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'external',
                    }),
                ),
            ).toBeNull();
        });

        it('returns personal relay address for personal mode', () => {
            expect(
                resolveWrapperFeePayerAddress(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'personal',
                        personalRelayAddress: RELAY,
                    }),
                ),
            ).toBe(RELAY);
        });

        it('returns execution signer when relay is blocked by proxy', () => {
            expect(
                resolveWrapperFeePayerAddress(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'personal',
                        personalRelayAddress: RELAY,
                        viaProxy: true,
                    }),
                ),
            ).toBe(ROMAN);
        });
    });

    describe('computeRelayBalanceThresholdRao', () => {
        it('returns MIN_RELAY_BALANCE when compensate is on', () => {
            const threshold = computeRelayBalanceThresholdRao(
                baseCtx({
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: RELAY,
                    compensateRelayFee: true,
                }),
            );
            expect(threshold).toBe(BigInt(MIN_RELAY_BALANCE_RAO));
        });

        it('returns zero when the personal relay is inactive', () => {
            expect(computeRelayBalanceThresholdRao(baseCtx())).toBe(0n);
        });

        it('returns the wrapper fee when the relay pays it and it is above MIN_RELAY_BALANCE', () => {
            expect(
                computeRelayBalanceThresholdRao(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'personal',
                        personalRelayAddress: RELAY,
                        wrapperFeeRao: '200000',
                    }),
                ),
            ).toBe(200000n);
        });

        it('returns zero when relay is blocked by proxy', () => {
            expect(
                computeRelayBalanceThresholdRao(
                    baseCtx({
                        mevShield: true,
                        relayEnabled: true,
                        relayMode: 'personal',
                        personalRelayAddress: RELAY,
                        compensateRelayFee: true,
                        viaProxy: true,
                    }),
                ),
            ).toBe(0n);
        });
    });
});

describe('canUseExternalRelay', () => {
    it('returns true on Finney', () => {
        expect(
            canUseExternalRelay({
                genesisHash: '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03',
            } as any),
        ).toBe(true);
    });

    it('returns false on non-Finney', () => {
        expect(canUseExternalRelay({ genesisHash: '0xother' } as any)).toBe(false);
    });
});

describe('validatePersonalRelay', () => {
    const accounts = [makeAccount(RELAY), makeAccount('5Signer')];

    it('returns valid when relay account exists and is allowed', () => {
        expect(
            validatePersonalRelay({
                address: RELAY,
                accounts,
                signerAddress: '5Signer',
            }),
        ).toEqual({ valid: true });
    });

    it('returns no_personal_address when address missing', () => {
        expect(
            validatePersonalRelay({
                address: undefined,
                accounts,
                signerAddress: '5Signer',
            }),
        ).toEqual({ valid: false, reason: 'no_personal_address' });
    });

    it('returns account_not_found when address not in wallet', () => {
        expect(
            validatePersonalRelay({
                address: '5Missing',
                accounts,
                signerAddress: '5Signer',
            }),
        ).toEqual({ valid: false, reason: 'account_not_found' });
    });

    it('returns excluded_kind for watch-only relay', () => {
        const watchOnly = makeAccount('5Watch', KIND.watch_only);
        expect(
            validatePersonalRelay({
                address: watchOnly.address,
                accounts: [watchOnly],
                signerAddress: '5Signer',
            }),
        ).toEqual({ valid: false, reason: 'excluded_kind' });
    });

    it('returns signer_is_relay when relay matches signer', () => {
        expect(
            validatePersonalRelay({
                address: '5Signer',
                accounts,
                signerAddress: '5Signer',
            }),
        ).toEqual({ valid: false, reason: 'signer_is_relay' });
    });
});

describe('isRelayEffective with route-gated mevShield', () => {
    const relayPrefs = {
        relayEnabled: true,
        viaProxy: false,
        operation: 'stake' as const,
        relayMode: 'personal' as const,
        proxyDelay: 0,
    };

    function computeRelayReady(
        params: {
            mevShield: boolean;
            relayMode: 'personal' | 'external';
            personalRelayAddress: string;
            route: StakingRoute;
        },
        relayEnabled = relayPrefs.relayEnabled,
    ) {
        const effectiveRelayActive = isRelayEffective({
            mevShield: isEffectiveMevShield(params.mevShield, params.route),
            ...relayPrefs,
            relayEnabled,
        });
        return !(effectiveRelayActive && params.relayMode === 'personal' && !params.personalRelayAddress);
    }

    function computeNeedsWrapperSign(params: {
        mevShield: boolean;
        route: StakingRoute;
        isDeviceAccount: boolean;
        usingDeviceRelay: boolean;
    }): boolean {
        const effectiveMev = isEffectiveMevShield(params.mevShield, params.route);
        return params.usingDeviceRelay || (effectiveMev && params.isDeviceAccount);
    }

    function computeEffectiveRelayActive(
        mevShield: boolean,
        route: StakingRoute,
        relayEnabled = relayPrefs.relayEnabled,
    ): boolean {
        return isRelayEffective({
            mevShield: isEffectiveMevShield(mevShield, route),
            ...relayPrefs,
            relayEnabled,
        });
    }

    it('is false on root stake when relay prefs are on', () => {
        const route = { operation: 'stake' as const, selectedNetuid: ROOT_SUBNET.netuid };
        expect(
            isRelayEffective({
                mevShield: isEffectiveMevShield(true, route),
                ...relayPrefs,
            }),
        ).toBe(false);
    });

    it('is true on priced subnet stake with relay prefs', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };
        expect(
            isRelayEffective({
                mevShield: isEffectiveMevShield(true, route),
                ...relayPrefs,
            }),
        ).toBe(true);
    });

    it('does not block relayReady on root stake without personal relay address', () => {
        expect(
            computeRelayReady({
                mevShield: true,
                relayMode: 'personal',
                personalRelayAddress: '',
                route: { operation: 'stake', selectedNetuid: ROOT_SUBNET.netuid },
            }),
        ).toBe(true);
    });

    it('blocks relayReady on priced route when personal relay address is missing', () => {
        expect(
            computeRelayReady({
                mevShield: true,
                relayMode: 'personal',
                personalRelayAddress: '',
                route: { operation: 'stake', selectedNetuid: 1 },
            }),
        ).toBe(false);
    });

    it('root + MEV ON + device + relay ON + personal + no addr: no wrapper sign, relay inactive, relayReady', () => {
        const route = { operation: 'stake' as const, selectedNetuid: ROOT_SUBNET.netuid };
        expect(isEffectiveMevShield(true, route)).toBe(false);
        expect(
            computeNeedsWrapperSign({
                mevShield: true,
                route,
                isDeviceAccount: true,
                usingDeviceRelay: false,
            }),
        ).toBe(false);
        expect(computeEffectiveRelayActive(true, route)).toBe(false);
        expect(
            computeRelayReady({
                mevShield: true,
                relayMode: 'personal',
                personalRelayAddress: '',
                route,
            }),
        ).toBe(true);
    });

    it('non-root + MEV ON + device + relay OFF: wrapper sign required, relay inactive, relayReady', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };
        expect(isEffectiveMevShield(true, route)).toBe(true);
        expect(
            computeNeedsWrapperSign({
                mevShield: true,
                route,
                isDeviceAccount: true,
                usingDeviceRelay: false,
            }),
        ).toBe(true);
        expect(computeEffectiveRelayActive(true, route, false)).toBe(false);
        expect(
            computeRelayReady(
                {
                    mevShield: true,
                    relayMode: 'personal',
                    personalRelayAddress: '5Relay',
                    route,
                },
                false,
            ),
        ).toBe(true);
    });

    it('non-root + MEV ON + device + relay ON + personal + no addr: wrapper sign, relay active, relayReady blocked', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };
        expect(isEffectiveMevShield(true, route)).toBe(true);
        expect(
            computeNeedsWrapperSign({
                mevShield: true,
                route,
                isDeviceAccount: true,
                usingDeviceRelay: true,
            }),
        ).toBe(true);
        expect(computeEffectiveRelayActive(true, route)).toBe(true);
        expect(
            computeRelayReady({
                mevShield: true,
                relayMode: 'personal',
                personalRelayAddress: '',
                route,
            }),
        ).toBe(false);
    });

    it('non-root + MEV ON + software + relay ON + personal + addr: no wrapper sign, relay active, relayReady', () => {
        const route = { operation: 'stake' as const, selectedNetuid: 1 };
        expect(isEffectiveMevShield(true, route)).toBe(true);
        expect(
            computeNeedsWrapperSign({
                mevShield: true,
                route,
                isDeviceAccount: false,
                usingDeviceRelay: false,
            }),
        ).toBe(false);
        expect(computeEffectiveRelayActive(true, route)).toBe(true);
        expect(
            computeRelayReady({
                mevShield: true,
                relayMode: 'personal',
                personalRelayAddress: '5Relay',
                route,
            }),
        ).toBe(true);
    });

    it('same-subnet swap + MEV ON + device: no effective MEV, no wrapper sign, relay inactive, relayReady', () => {
        const route = { operation: 'swap' as const, selectedNetuid: 5, destinationNetuid: 5 };
        expect(isEffectiveMevShield(true, route)).toBe(false);
        expect(
            computeNeedsWrapperSign({
                mevShield: true,
                route,
                isDeviceAccount: true,
                usingDeviceRelay: false,
            }),
        ).toBe(false);
        expect(computeEffectiveRelayActive(true, route)).toBe(false);
        expect(
            computeRelayReady({
                mevShield: true,
                relayMode: 'personal',
                personalRelayAddress: '',
                route,
            }),
        ).toBe(true);
    });
});

describe('normalizeStakingMevRelayFields', () => {
    it('normalizes mev and relay off on root stake', () => {
        expect(
            normalizeStakingMevRelayFields(
                { mevShield: true, useRelay: true, relayAddress: '5Relay', compensateRelayFee: true },
                { operation: 'stake', selectedNetuid: 0 },
            ),
        ).toEqual({ mevShield: false, useRelay: false });
    });

    it('keeps relay fields on cross-subnet swap when requested', () => {
        expect(
            normalizeStakingMevRelayFields(
                { mevShield: true, useRelay: true, relayAddress: '5Relay', compensateRelayFee: true },
                { operation: 'swap', selectedNetuid: 1, destinationNetuid: 2 },
            ),
        ).toEqual({
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });
    });
});

describe('resolveRelayAvailability', () => {
    const accounts = [makeAccount(RELAY), makeAccount('5Signer')];
    const baseCtx = {
        isFinney: true,
        viaProxy: false,
        relayMode: 'external' as const,
        personalRelayAddress: RELAY,
        accounts,
        signerAddress: '5Signer',
    };

    it('inherits mev unavailability from route', () => {
        expect(resolveRelayAvailability({ operation: 'stake', selectedNetuid: 0 }, baseCtx, 'external')).toEqual({
            available: false,
            reason: 'root_subnet',
        });
    });

    it('blocks external relay on non-Finney', () => {
        expect(
            resolveRelayAvailability(
                { operation: 'stake', selectedNetuid: 1 },
                { ...baseCtx, isFinney: false },
                'external',
            ),
        ).toEqual({ available: false, reason: 'non_finney_external' });
    });

    it('blocks relay via proxy (external mode)', () => {
        expect(
            resolveRelayAvailability(
                { operation: 'stake', selectedNetuid: 1 },
                { ...baseCtx, viaProxy: true },
                'external',
            ),
        ).toEqual({ available: false, reason: 'via_proxy' });
    });

    it('blocks relay via proxy (personal mode)', () => {
        expect(
            resolveRelayAvailability(
                { operation: 'stake', selectedNetuid: 1 },
                { ...baseCtx, viaProxy: true },
                'personal',
            ),
        ).toEqual({ available: false, reason: 'via_proxy' });
    });
});

describe('resolveRelayServiceAvailability', () => {
    it('blocks relay service when proxy is active', () => {
        expect(resolveRelayServiceAvailability({ operation: 'stake', selectedNetuid: 1 }, { viaProxy: true })).toEqual({
            available: false,
            reason: 'via_proxy',
        });
    });

    it('allows relay service when proxy is inactive on priced route', () => {
        expect(resolveRelayServiceAvailability({ operation: 'stake', selectedNetuid: 1 }, { viaProxy: false })).toEqual(
            { available: true },
        );
    });

    it('blocks relay service on unpriced route regardless of proxy', () => {
        expect(resolveRelayServiceAvailability({ operation: 'stake', selectedNetuid: 0 }, { viaProxy: false })).toEqual(
            { available: false, reason: 'root_subnet' },
        );
    });
});

describe('Transfer Stake proxy relay boundary', () => {
    it('keeps policy, effective flags and capabilities aligned across the route matrix', async () => {
        const { getStakingRouteCapabilities } = await import('../../shared/staking-transaction-routes');
        const accounts = [makeAccount(ROMAN), makeAccount(RELAY)];
        for (const operation of ['stake', 'unstake', 'swap', 'transfer'] as const)
            for (const selectedNetuid of [null, 0, 1])
                for (const destinationNetuid of [null, 0, 1, 2])
                    for (const viaProxy of [false, true])
                        for (const proxyDelay of [0, 5])
                            for (const relayMode of ['personal', 'external'] as const)
                                for (const mevShield of [false, true])
                                    for (const relayEnabled of [false, true])
                                        for (const compensateRelayFee of [false, true]) {
                                            const route = { operation, selectedNetuid, destinationNetuid };
                                            const priced =
                                                selectedNetuid !== null &&
                                                (operation === 'stake' || operation === 'unstake'
                                                    ? selectedNetuid !== 0
                                                    : destinationNetuid !== null &&
                                                      destinationNetuid !== selectedNetuid);
                                            const personalSupported =
                                                !viaProxy || (operation === 'transfer' && proxyDelay === 0);
                                            const modeSupported =
                                                relayMode === 'personal' ? personalSupported : !viaProxy;
                                            const ctx = baseCtx({
                                                operation,
                                                viaProxy,
                                                proxyDelay,
                                                relayMode,
                                                mevShield: isEffectiveMevShield(mevShield, route),
                                                relayEnabled,
                                                compensateRelayFee,
                                                personalRelayAddress: RELAY,
                                            });
                                            const active = priced && mevShield && relayEnabled && modeSupported;
                                            expect(resolveStakingMevRelayFlags(ctx)).toEqual({
                                                useRelay: active,
                                                relayAddress: active && relayMode === 'personal' ? RELAY : undefined,
                                                compensateRelayFee:
                                                    active && relayMode === 'personal'
                                                        ? !viaProxy && compensateRelayFee
                                                        : undefined,
                                            });
                                            const policy = { ...ctx, isFinney: true, accounts, signerAddress: ROMAN };
                                            expect(resolveRelayServiceAvailability(route, policy).available).toBe(
                                                priced && personalSupported,
                                            );
                                            expect(resolveRelayAvailability(route, policy, relayMode).available).toBe(
                                                priced && modeSupported,
                                            );
                                            const caps = getStakingRouteCapabilities(route, ctx);
                                            expect(caps.supportsPersonalRelay).toBe(priced && personalSupported);
                                            expect(caps.supportsExternalRelay).toBe(priced && !viaProxy);
                                            const directCaps = getStakingRouteCapabilities(route);
                                            expect({
                                                ...caps,
                                                supportsPersonalRelay: false,
                                                supportsExternalRelay: false,
                                                supportsFeeCompensation: false,
                                            }).toEqual({
                                                ...directCaps,
                                                supportsPersonalRelay: false,
                                                supportsExternalRelay: false,
                                                supportsFeeCompensation: false,
                                            });
                                        }
    });

    it('does not assume an unknown proxy delay is zero', () => {
        expect(
            resolveRelayServiceAvailability(
                { operation: 'transfer', selectedNetuid: 1, destinationNetuid: 2 },
                { viaProxy: true },
            ),
        ).toEqual({ available: false, reason: 'via_proxy' });
    });
});
