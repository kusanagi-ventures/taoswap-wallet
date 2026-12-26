import { sidesFromOperationNetuids } from './stakeSides';
import { useState, useEffect, useCallback, useMemo } from 'preact/hooks';
import { sendMessage } from '../../../lib/api';
import { pollWhileVisible } from '../../../lib/poll-while-visible';
import type { StakePositionEntry, SubnetMeta } from '../../../../shared/types';
import type { StakingOperation } from './stakeSides';
import {
    ALPHA_PRICE_POLL_MS,
    ROOT_SUBNET,
    SIMULATE_DEBOUNCE_MS,
    STAKE_FEE_ESTIMATE_PROBE_RAO,
    RECOMMENDED_VALIDATOR,
} from '../../../../shared/constants';
import { computeFeeReserveAllocation } from '../../../../domain/staking-fee-lines';
import { debug, errDetail, catchDebug } from '../../../../shared/logger';
import {
    buildStakingFeeContext,
    buildStakingRelayMessageFields,
    type StakingFeeWizardSnapshot,
} from './stake-fee-context';
import type { StakingProxyRoute } from '../../../../domain/staking-proxy-routes';
import {
    destinationValidatorQueriesEqual,
    type DestinationValidatorQuery,
    type DestinationValidatorResource,
} from './recommendedValidator';

const IDLE_DESTINATION_VALIDATOR_RESOURCE: DestinationValidatorResource = { status: 'idle' };
const EMPTY_DESTINATION_VALIDATOR_NAMES: Record<string, string> = {};
const EMPTY_POSITIONS: StakePositionEntry[] = [];

export interface UseStakeDataParams {
    pickerAccountAddress: string | undefined;
    stakingAccountAddress: string | undefined;
    executionSignerAddress: string | undefined;
    selectedExecutionRouteId: string | undefined;
    viaProxy: boolean;
    operation: StakingOperation;
    selectedNetuid: number | null;
    destNetuid: number | null;
    personalRelayAddress: string | undefined;
    mevShield: boolean;
    relayEnabled: boolean;
    relayMode: 'external' | 'personal';
    compensateRelayFee: boolean;
    selectedExecutionRoute: StakingProxyRoute | undefined;
    networkGenesisHash: string;
    rpcEndpoint: string;
    loadDestinationValidators: boolean;
}

export interface StakeData {
    positions: StakePositionEntry[];
    positionsLoaded: boolean;
    alphaPrices: Record<string, number>;
    setAlphaPrices: (prices: Record<string, number>) => void;
    subnets: SubnetMeta[];
    validatorNames: Record<string, string>;
    destinationValidatorQuery: DestinationValidatorQuery | null;
    destinationValidatorResource: DestinationValidatorResource;
    retryDestinationValidators: () => void;
    senderBalanceRao: string | null;
    pickerAccountBalanceRao: string | null;
    personalRelayBalanceRao: string | null;
    executionSignerBalanceRao: string | null;
    innerFeeEstimateRao: string | null;
    wrapperFeeEstimateRao: string | null;
    feeReserveAllocation: Record<string, bigint>;
    subtokenEnabled: boolean;
}

export function useStakeData(params: UseStakeDataParams): StakeData {
    const {
        pickerAccountAddress,
        stakingAccountAddress,
        executionSignerAddress,
        selectedExecutionRouteId,
        viaProxy,
        operation,
        selectedNetuid,
        destNetuid,
        personalRelayAddress,
        mevShield,
        relayEnabled,
        relayMode,
        compensateRelayFee,
        selectedExecutionRoute,
        networkGenesisHash,
        rpcEndpoint,
        loadDestinationValidators,
    } = params;
    const destinationValidatorNetuid =
        operation === 'stake' ? selectedNetuid : operation === 'swap' ? destNetuid : null;

    const [positionsRead, setPositionsRead] = useState<{ address: string; entries: StakePositionEntry[] } | null>(null);
    // Those of another account would fill the amount of this one's sale until its own are read.
    const positionsLoaded = positionsRead !== null && positionsRead.address === stakingAccountAddress;
    const positions = positionsLoaded ? positionsRead.entries : EMPTY_POSITIONS;
    const [alphaPrices, setAlphaPricesState] = useState<Record<string, number>>({});
    const [subnets, setSubnets] = useState<SubnetMeta[]>([]);
    const [positionValidatorNames, setPositionValidatorNames] = useState<Record<string, string>>({});
    const [destinationValidatorNames, setDestinationValidatorNames] = useState<Record<string, string>>(
        EMPTY_DESTINATION_VALIDATOR_NAMES,
    );
    const [destinationValidatorResourceState, setDestinationValidatorResourceState] =
        useState<DestinationValidatorResource>(IDLE_DESTINATION_VALIDATOR_RESOURCE);
    const [destinationValidatorRequestVersion, setDestinationValidatorRequestVersion] = useState(0);
    const [senderBalanceRao, setSenderBalanceRao] = useState<string | null>(null);
    const [pickerAccountBalanceRao, setPickerAccountBalanceRao] = useState<string | null>(null);
    const [personalRelayBalanceRao, setPersonalRelayBalanceRao] = useState<string | null>(null);
    const [executionSignerBalanceRao, setExecutionSignerBalanceRao] = useState<string | null>(null);
    const [innerFeeEstimateRao, setInnerFeeEstimateRao] = useState<string | null>(null);
    const [wrapperFeeEstimateRao, setWrapperFeeEstimateRao] = useState<string | null>(null);
    const [subtokenEnabled, setSubtokenEnabled] = useState(false);

    const setAlphaPrices = useCallback((prices: Record<string, number>) => {
        setAlphaPricesState((prev) => {
            const next = JSON.stringify(prices);
            return next !== JSON.stringify(prev) ? prices : prev;
        });
    }, []);

    const validatorNames = useMemo(
        () => ({ ...positionValidatorNames, ...destinationValidatorNames }),
        [positionValidatorNames, destinationValidatorNames],
    );

    const destinationValidatorQuery = useMemo<DestinationValidatorQuery | null>(
        () =>
            !loadDestinationValidators || destinationValidatorNetuid === null
                ? null
                : {
                      netuid: destinationValidatorNetuid,
                      networkGenesisHash,
                      rpcEndpoint,
                  },
        [destinationValidatorNetuid, loadDestinationValidators, networkGenesisHash, rpcEndpoint],
    );
    const destinationValidatorResource = useMemo<DestinationValidatorResource>(() => {
        if (!destinationValidatorQuery) return IDLE_DESTINATION_VALIDATOR_RESOURCE;
        if (
            destinationValidatorResourceState.status === 'idle' ||
            !destinationValidatorQueriesEqual(destinationValidatorResourceState.query, destinationValidatorQuery)
        ) {
            return { status: 'loading', query: destinationValidatorQuery };
        }
        return destinationValidatorResourceState;
    }, [destinationValidatorQuery, destinationValidatorResourceState]);
    const retryDestinationValidators = useCallback(() => {
        setDestinationValidatorRequestVersion((version) => version + 1);
    }, []);

    // Alpha prices: initial fetch + polling
    useEffect(() => {
        const fetchPrices = () => {
            sendMessage('get_alpha_prices', {})
                .then((res: { prices: Record<string, number> }) => setAlphaPrices(res.prices))
                .catch(catchDebug('[useStakeData]', 'fetch alpha prices failed', () => setAlphaPrices({})));
        };

        fetchPrices();
        return pollWhileVisible(fetchPrices, ALPHA_PRICE_POLL_MS);
    }, []);

    // Balances batch: staking account, execution signer, optional relay
    useEffect(() => {
        const addresses = [
            pickerAccountAddress,
            stakingAccountAddress,
            executionSignerAddress,
            personalRelayAddress,
        ].filter((addr, index, arr): addr is string => Boolean(addr) && arr.indexOf(addr) === index);

        if (addresses.length === 0) {
            setSenderBalanceRao(null);
            setPickerAccountBalanceRao(null);
            setExecutionSignerBalanceRao(null);
            setPersonalRelayBalanceRao(null);
            return;
        }

        let cancelled = false;
        void sendMessage('get_account_balances', { addresses })
            .then((result: Record<string, unknown>) => {
                if (cancelled) return;
                const read = (addr: string | undefined) => {
                    if (!addr) return null;
                    const raw = result[addr];
                    return raw != null ? String(raw) : null;
                };
                setSenderBalanceRao(read(stakingAccountAddress));
                setPickerAccountBalanceRao(read(pickerAccountAddress));
                setExecutionSignerBalanceRao(read(executionSignerAddress));
                setPersonalRelayBalanceRao(read(personalRelayAddress));
            })
            .catch(
                catchDebug('[useStakeData]', 'fetch balances failed', () => {
                    if (!cancelled) {
                        setSenderBalanceRao(null);
                        setPickerAccountBalanceRao(null);
                        setExecutionSignerBalanceRao(null);
                        setPersonalRelayBalanceRao(null);
                    }
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [pickerAccountAddress, stakingAccountAddress, executionSignerAddress, personalRelayAddress]);

    // Positions
    useEffect(() => {
        setPositionsRead(null);
        if (!stakingAccountAddress) return;
        let cancelled = false;
        const settle = (entries: StakePositionEntry[]) => {
            if (!cancelled) setPositionsRead({ address: stakingAccountAddress, entries });
        };
        void sendMessage('get_stake_positions', { address: stakingAccountAddress })
            .then((res: { positions: StakePositionEntry[] }) => settle(res.positions))
            .catch(catchDebug('[useStakeData]', 'fetch positions failed', () => settle([])));
        return () => {
            cancelled = true;
        };
    }, [stakingAccountAddress, operation]);

    // Subnet metadata
    useEffect(() => {
        sendMessage('get_subnet_metadata', {})
            .then((res: SubnetMeta[]) => setSubnets(res))
            .catch(catchDebug('[useStakeData]', 'fetch subnet metadata failed', () => setSubnets([])));
    }, []);

    // Validator names (unstake/swap only)
    useEffect(() => {
        if (selectedNetuid === null || operation === 'stake') return;
        const subnetPositions = positions.filter((p) => p.netuid === selectedNetuid);
        const hotkeys = [...new Set(subnetPositions.map((p) => p.hotkey))];
        if (hotkeys.length === 0) return;
        sendMessage('get_validator_names', { hotkeys })
            .then((res: Record<string, string>) => setPositionValidatorNames(res))
            .catch(
                catchDebug('[useStakeData]', 'fetch position validator names failed', () =>
                    setPositionValidatorNames({}),
                ),
            );
    }, [selectedNetuid, operation, positions]);

    // Destination validators are shared by Recommended selection and ValidatorPicker.
    useEffect(() => {
        if (!destinationValidatorQuery) {
            setDestinationValidatorNames(EMPTY_DESTINATION_VALIDATOR_NAMES);
            setDestinationValidatorResourceState(IDLE_DESTINATION_VALIDATOR_RESOURCE);
            return;
        }

        let cancelled = false;
        const query = destinationValidatorQuery;
        setDestinationValidatorNames(EMPTY_DESTINATION_VALIDATOR_NAMES);
        setDestinationValidatorResourceState((current) =>
            current.status === 'loading' && destinationValidatorQueriesEqual(current.query, query)
                ? current
                : { status: 'loading', query },
        );

        void sendMessage('get_validators_for_subnet', { netuid: query.netuid })
            .then((res: { validators: string[] }) => {
                if (cancelled) return;
                const validators = res.validators;
                setDestinationValidatorResourceState({ status: 'ready', query, validators });
                if (validators.length === 0) return;
                void sendMessage('get_validator_names', { hotkeys: validators })
                    .then((names: Record<string, string>) => {
                        if (!cancelled) setDestinationValidatorNames(names);
                    })
                    .catch(
                        catchDebug('[useStakeData]', 'fetch destination validator names failed', () => {
                            if (!cancelled) setDestinationValidatorNames(EMPTY_DESTINATION_VALIDATOR_NAMES);
                        }),
                    );
            })
            .catch(
                catchDebug('[useStakeData]', 'fetch destination validators failed', () => {
                    if (!cancelled) {
                        setDestinationValidatorResourceState({ status: 'error', query });
                    }
                }),
            );

        return () => {
            cancelled = true;
        };
    }, [destinationValidatorQuery, destinationValidatorRequestVersion]);

    // Subtoken check
    useEffect(() => {
        if (selectedNetuid === null || selectedNetuid === ROOT_SUBNET.netuid) {
            setSubtokenEnabled(false);
            return;
        }
        sendMessage('check_subtoken_enabled', { netuid: selectedNetuid })
            .then((res: { enabled: boolean }) => setSubtokenEnabled(res.enabled))
            .catch(catchDebug('[useStakeData]', 'check subtoken enabled failed', () => setSubtokenEnabled(false)));
    }, [selectedNetuid]);

    // Relay-only snapshot — no fee estimate state in deps so the estimate effect
    // does not re-trigger itself after receiving a result.
    const buildRelaySnapshot = useCallback((): StakingFeeWizardSnapshot | null => {
        if (!stakingAccountAddress || !executionSignerAddress) return null;
        return {
            state: (() => {
                const sides = sidesFromOperationNetuids(operation, selectedNetuid, destNetuid);
                return {
                    source: sides.source,
                    dest: sides.dest,
                    entryIntent: operation,
                    mevShield,
                    relayEnabled,
                    relayMode,
                    compensateRelayFee,
                    personalRelayAddress,
                    feeStr: '',
                    wrapperFeeStr: '',
                };
            })(),
            stakingAccountAddress,
            executionSignerAddress,
            selectedExecutionRoute,
            alphaFeeAvailable: false,
            data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
        };
    }, [
        operation,
        selectedNetuid,
        destNetuid,
        stakingAccountAddress,
        executionSignerAddress,
        mevShield,
        relayEnabled,
        relayMode,
        compensateRelayFee,
        personalRelayAddress,
        selectedExecutionRoute,
    ]);

    // Full snapshot — includes fee estimates for feeReserveAllocation useMemo.
    const buildSnapshot = useCallback((): StakingFeeWizardSnapshot | null => {
        if (!stakingAccountAddress || !executionSignerAddress) return null;
        return {
            state: (() => {
                const sides = sidesFromOperationNetuids(operation, selectedNetuid, destNetuid);
                return {
                    source: sides.source,
                    dest: sides.dest,
                    entryIntent: operation,
                    mevShield,
                    relayEnabled,
                    relayMode,
                    compensateRelayFee,
                    personalRelayAddress,
                    feeStr: '',
                    wrapperFeeStr: '',
                };
            })(),
            stakingAccountAddress,
            executionSignerAddress,
            selectedExecutionRoute,
            alphaFeeAvailable: false,
            data: {
                innerFeeEstimateRao,
                wrapperFeeEstimateRao,
            },
        };
    }, [
        operation,
        selectedNetuid,
        destNetuid,
        stakingAccountAddress,
        executionSignerAddress,
        mevShield,
        relayEnabled,
        relayMode,
        compensateRelayFee,
        personalRelayAddress,
        selectedExecutionRoute,
        innerFeeEstimateRao,
        wrapperFeeEstimateRao,
    ]);

    // Fee reserve estimate (stake operation only, debounced)
    useEffect(() => {
        if (operation !== 'stake' || !executionSignerAddress) {
            setInnerFeeEstimateRao(null);
            setWrapperFeeEstimateRao(null);
            return;
        }
        const snapshot = buildRelaySnapshot();
        const feeCtx = snapshot ? buildStakingFeeContext(snapshot, 'form') : null;
        let cancelled = false;
        const timer = setTimeout(() => {
            sendMessage('estimate_stake_fee', {
                fromAddress: executionSignerAddress,
                selectedExecutionRouteId: viaProxy ? selectedExecutionRouteId : undefined,
                hotkey: RECOMMENDED_VALIDATOR,
                netuid: selectedNetuid ?? ROOT_SUBNET.netuid,
                amountRao: STAKE_FEE_ESTIMATE_PROBE_RAO,
                operation: 'stake',
                mevShield: feeCtx?.mevShield ?? false,
                ...(feeCtx ? buildStakingRelayMessageFields(snapshot!) : {}),
            })
                .then((res: { estimatedFeeRao: string; estimatedWrapperFeeRao?: string }) => {
                    if (cancelled) return;
                    setInnerFeeEstimateRao(res.estimatedFeeRao);
                    setWrapperFeeEstimateRao(res.estimatedWrapperFeeRao ?? null);
                })
                .catch((err: unknown) => {
                    if (!cancelled) {
                        debug('[useStakeData]', 'fee reserve estimate failed', errDetail(err));
                        setInnerFeeEstimateRao(null);
                        setWrapperFeeEstimateRao(null);
                    }
                });
        }, SIMULATE_DEBOUNCE_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [
        operation,
        executionSignerAddress,
        selectedExecutionRouteId,
        viaProxy,
        selectedNetuid,
        destNetuid,
        mevShield,
        relayEnabled,
        relayMode,
        compensateRelayFee,
        personalRelayAddress,
        selectedExecutionRoute,
        buildRelaySnapshot,
    ]);

    const feeReserveAllocation = useMemo(() => {
        if (operation !== 'stake' || innerFeeEstimateRao == null) {
            return {};
        }
        const snapshot = buildSnapshot();
        if (!snapshot) return {};
        return computeFeeReserveAllocation(buildStakingFeeContext(snapshot, 'form'));
    }, [
        operation,
        selectedNetuid,
        destNetuid,
        stakingAccountAddress,
        executionSignerAddress,
        innerFeeEstimateRao,
        wrapperFeeEstimateRao,
        mevShield,
        relayEnabled,
        relayMode,
        compensateRelayFee,
        personalRelayAddress,
        selectedExecutionRoute,
        buildSnapshot,
    ]);

    return {
        positions,
        positionsLoaded,
        alphaPrices,
        setAlphaPrices,
        subnets,
        validatorNames,
        destinationValidatorQuery,
        destinationValidatorResource,
        retryDestinationValidators,
        senderBalanceRao,
        pickerAccountBalanceRao,
        personalRelayBalanceRao,
        executionSignerBalanceRao,
        innerFeeEstimateRao,
        wrapperFeeEstimateRao,
        feeReserveAllocation,
        subtokenEnabled,
    };
}
