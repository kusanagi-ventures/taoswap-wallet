/**
 * useStakingQuote — debounced swap simulation for staking operations.
 * Extracted from StakeAction.tsx simulation useEffect (lines ~465-571).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { sendMessage } from '../../../lib/api';
import { safeTaoStringToRao } from '../../../lib/input-filters';
import { formatPriceImpact } from '../../../../shared/price-impact';
import { SIMULATE_DEBOUNCE_MS, ROOT_SUBNET } from '../../../../shared/constants';
import { debug, errDetail } from '../../../../shared/logger';
import {
    calcLimitPriceStake,
    calcLimitPriceUnstake,
    calcLimitPriceSwap,
    calcLimitPriceFallbackStake,
    calcLimitPriceFallbackUnstake,
    calcLimitPriceFallbackSwap,
} from './limitPrice';

export interface StakingQuote {
    estimatedOutputRao: string | null;
    estimatedInputRao: string | null;
    priceImpact: string | null;
    destPriceImpact: string | null;
    limitPriceRao: string | null;
    loading: boolean;
    isCurrent: boolean;
    error?: 'prices' | 'simulation';
    retry?: () => void;
}

interface UseStakingQuoteParams {
    operation: 'stake' | 'unstake' | 'swap' | 'transfer';
    selectedNetuid: number | null;
    destNetuid: number | null;
    amountStr: string;
    outputAmountStr: string;
    lastEditedField: 'input' | 'output';
    alphaPrices: Record<string, number>;
    slippagePercent: number;
}

const RAO_PER_TAO = 1_000_000_000n;

export function useStakingQuote({
    operation,
    selectedNetuid,
    destNetuid,
    amountStr,
    outputAmountStr,
    lastEditedField,
    alphaPrices,
    slippagePercent,
}: UseStakingQuoteParams): StakingQuote {
    const isSwapLike = operation === 'swap' || operation === 'transfer';
    const [estimatedOutputRao, setEstimatedOutputRao] = useState<string | null>(null);
    const [estimatedInputRao, setEstimatedInputRao] = useState<string | null>(null);
    const [priceImpact, setPriceImpact] = useState<string | null>(null);
    const [destPriceImpact, setDestPriceImpact] = useState<string | null>(null);
    const [limitPriceRao, setLimitPriceRao] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [resolvedQueryKey, setResolvedQueryKey] = useState<string | null>(null);

    const [retryVersion, setRetryVersion] = useState(0);
    const retry = useCallback(() => setRetryVersion((version) => version + 1), []);
    const rawSourcePrice = selectedNetuid === null ? null : (alphaPrices[String(selectedNetuid)] ?? 0);
    const rawDestinationPrice = destNetuid === null ? null : (alphaPrices[String(destNetuid)] ?? 0);
    const sourcePrice = operation === 'transfer' && !Number.isFinite(rawSourcePrice) ? 0 : rawSourcePrice;
    const destinationPrice =
        operation === 'transfer' && !Number.isFinite(rawDestinationPrice) ? 0 : rawDestinationPrice;
    const queryKey = JSON.stringify([
        operation,
        selectedNetuid,
        destNetuid,
        amountStr,
        outputAmountStr,
        lastEditedField,
        sourcePrice,
        destinationPrice,
        slippagePercent,
        operation === 'transfer' ? retryVersion : 0,
    ]);
    const transferRequest = useMemo(() => ({}), [queryKey]);
    const [resolvedTransferRequest, setResolvedTransferRequest] = useState<object | null>(null);
    const [transferError, setTransferError] = useState<{
        request: object;
        reason: 'prices' | 'simulation';
    } | null>(null);

    const estimatedOutputRaoRef = useRef<string | null>(null);
    const priceImpactRef = useRef<string | null>(null);
    const destPriceImpactRef = useRef<string | null>(null);

    useEffect(() => {
        estimatedOutputRaoRef.current = estimatedOutputRao;
    }, [estimatedOutputRao]);
    useEffect(() => {
        priceImpactRef.current = priceImpact;
    }, [priceImpact]);
    useEffect(() => {
        destPriceImpactRef.current = destPriceImpact;
    }, [destPriceImpact]);

    useEffect(() => {
        const resolveCurrentQuery = () => {
            setLoading(false);
            setResolvedQueryKey(queryKey);
            if (operation === 'transfer') setResolvedTransferRequest(transferRequest);
        };
        const resetQuote = () => {
            setEstimatedInputRao(null);
            setEstimatedOutputRao(null);
            estimatedOutputRaoRef.current = null;
            setPriceImpact(null);
            priceImpactRef.current = null;
            setDestPriceImpact(null);
            destPriceImpactRef.current = null;
            setLimitPriceRao(null);
        };
        const failTransferQuery = (reason: 'prices' | 'simulation') => {
            setLoading(false);
            setResolvedTransferRequest(null);
            setTransferError({ request: transferRequest, reason });
            resetQuote();
        };
        const isCrossSubnetSwap =
            isSwapLike && selectedNetuid !== null && destNetuid !== null && selectedNetuid !== destNetuid;
        const isIncompleteTransferRoute = operation === 'transfer' && (selectedNetuid === null || destNetuid === null);
        const sourcePriceImpactApplies =
            selectedNetuid !== null && selectedNetuid !== ROOT_SUBNET.netuid && (!isSwapLike || isCrossSubnetSwap);
        const destPriceImpactApplies = isCrossSubnetSwap && destNetuid !== ROOT_SUBNET.netuid;

        if (!sourcePriceImpactApplies) {
            setPriceImpact(null);
            priceImpactRef.current = null;
        }
        if (!destPriceImpactApplies) {
            setDestPriceImpact(null);
            destPriceImpactRef.current = null;
        }

        // Reverse calculation (bidirectional output mode)
        if (lastEditedField === 'output') {
            const outputRao = outputAmountStr ? safeTaoStringToRao(outputAmountStr) : 0n;
            if (outputRao <= 0n || isIncompleteTransferRoute) {
                resetQuote();
                resolveCurrentQuery();
                return;
            }

            const isRoot =
                selectedNetuid === ROOT_SUBNET.netuid &&
                (operation === 'stake' || operation === 'unstake' || destNetuid === ROOT_SUBNET.netuid);
            const isSameNetuidSwap = isSwapLike && selectedNetuid === destNetuid;

            if (isRoot || isSameNetuidSwap) {
                setEstimatedInputRao(outputRao.toString());
                if (operation === 'transfer') setEstimatedOutputRao(outputRao.toString());
                setLimitPriceRao(null);
                resolveCurrentQuery();
                return;
            }

            let computedInputRao: bigint | null = null;

            if (operation === 'stake' && selectedNetuid !== null) {
                const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                if (spot > 0) {
                    const spotScaled = BigInt(Math.round(spot * 1e9));
                    computedInputRao = (outputRao * spotScaled) / RAO_PER_TAO;
                    setEstimatedInputRao(computedInputRao.toString());
                    setLimitPriceRao(calcLimitPriceFallbackStake(spot, slippagePercent));
                }
            } else if (operation === 'unstake' && selectedNetuid !== null) {
                const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                if (spot > 0) {
                    const spotScaled = BigInt(Math.round(spot * 1e9));
                    computedInputRao = (outputRao * RAO_PER_TAO) / spotScaled;
                    setEstimatedInputRao(computedInputRao.toString());
                    setLimitPriceRao(calcLimitPriceFallbackUnstake(spot, slippagePercent));
                }
            } else if (isSwapLike && selectedNetuid !== null && destNetuid !== null) {
                const sourceSpot =
                    operation === 'transfer' && selectedNetuid === ROOT_SUBNET.netuid
                        ? 1
                        : (alphaPrices[String(selectedNetuid)] ?? 0);
                const destSpot =
                    operation === 'transfer' && destNetuid === ROOT_SUBNET.netuid
                        ? 1
                        : (alphaPrices[String(destNetuid)] ?? 0);
                if (
                    operation === 'transfer' &&
                    (!Number.isFinite(sourceSpot * Number(RAO_PER_TAO)) ||
                        !Number.isFinite(destSpot * Number(RAO_PER_TAO)) ||
                        Math.round(sourceSpot * Number(RAO_PER_TAO)) <= 0 ||
                        Math.round(destSpot * Number(RAO_PER_TAO)) <= 0)
                ) {
                    failTransferQuery('prices');
                    return;
                }
                if (sourceSpot > 0 && destSpot > 0) {
                    const sourceSpotScaled = BigInt(Math.round(sourceSpot * 1e9));
                    const destSpotScaled = BigInt(Math.round(destSpot * 1e9));
                    computedInputRao = (outputRao * destSpotScaled) / sourceSpotScaled;
                    setEstimatedInputRao(computedInputRao.toString());
                    setLimitPriceRao(calcLimitPriceFallbackSwap(sourceSpot, destSpot, slippagePercent));
                }
            }

            if (computedInputRao === null || computedInputRao <= 0n) {
                if (operation === 'transfer') failTransferQuery('prices');
                else resolveCurrentQuery();
                return;
            }

            // Async forward simulation for price impact (matches tao.app pattern)
            let cancelled = false;
            const needsLoadingUi =
                priceImpactRef.current === null && (!isSwapLike || destPriceImpactRef.current === null);
            if (needsLoadingUi) setLoading(true);
            const timer = setTimeout(() => {
                if (operation === 'stake' && selectedNetuid !== null) {
                    const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                    void sendMessage('simulate_swap', {
                        netuid: selectedNetuid,
                        amountRao: computedInputRao!.toString(),
                        direction: 'tao_to_alpha' as const,
                    })
                        .then((res) => {
                            if (cancelled) return;
                            setPriceImpact(
                                formatPriceImpact(BigInt(res.alphaAmountRao), computedInputRao!, spot, false) || null,
                            );
                            setLimitPriceRao(
                                calcLimitPriceStake(
                                    Number(computedInputRao),
                                    Number(res.alphaAmountRao),
                                    spot,
                                    slippagePercent,
                                ),
                            );
                        })
                        .catch((err) => {
                            if (!cancelled) debug('[useStakingQuote]', 'reverse stake sim failed', errDetail(err));
                        })
                        .finally(() => {
                            if (!cancelled) resolveCurrentQuery();
                        });
                } else if (operation === 'unstake' && selectedNetuid !== null) {
                    const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                    void sendMessage('simulate_swap', {
                        netuid: selectedNetuid,
                        amountRao: computedInputRao!.toString(),
                        direction: 'alpha_to_tao' as const,
                    })
                        .then((res) => {
                            if (cancelled) return;
                            setPriceImpact(
                                formatPriceImpact(BigInt(res.taoAmountRao), computedInputRao!, spot, true) || null,
                            );
                            setLimitPriceRao(
                                calcLimitPriceUnstake(
                                    Number(computedInputRao),
                                    Number(res.taoAmountRao),
                                    spot,
                                    slippagePercent,
                                ),
                            );
                        })
                        .catch((err) => {
                            if (!cancelled) debug('[useStakingQuote]', 'reverse unstake sim failed', errDetail(err));
                        })
                        .finally(() => {
                            if (!cancelled) resolveCurrentQuery();
                        });
                } else if (isSwapLike && selectedNetuid !== null && destNetuid !== null) {
                    const sourceSpot = alphaPrices[String(selectedNetuid)] ?? 0;
                    const destSpot = alphaPrices[String(destNetuid)] ?? 0;
                    const promises: Promise<void>[] = [];

                    const reverseSourceSim =
                        selectedNetuid !== ROOT_SUBNET.netuid
                            ? sendMessage('simulate_swap', {
                                  netuid: selectedNetuid,
                                  amountRao: computedInputRao!.toString(),
                                  direction: 'alpha_to_tao' as const,
                              })
                            : null;

                    if (reverseSourceSim) {
                        promises.push(
                            reverseSourceSim.then((res) => {
                                if (cancelled) return;
                                if (operation === 'transfer' && destNetuid === ROOT_SUBNET.netuid) {
                                    setEstimatedOutputRao(res.taoAmountRao);
                                }
                                setPriceImpact(
                                    formatPriceImpact(BigInt(res.taoAmountRao), computedInputRao!, sourceSpot, true) ||
                                        null,
                                );
                            }),
                        );
                    }

                    if (destNetuid !== ROOT_SUBNET.netuid) {
                        const getDestInput = reverseSourceSim
                            ? reverseSourceSim.then((res) => BigInt(res.taoAmountRao))
                            : Promise.resolve(computedInputRao!);

                        promises.push(
                            getDestInput.then((taoRao) =>
                                sendMessage('simulate_swap', {
                                    netuid: destNetuid,
                                    amountRao: taoRao.toString(),
                                    direction: 'tao_to_alpha' as const,
                                }).then((res) => {
                                    if (cancelled) return;
                                    if (operation === 'transfer') setEstimatedOutputRao(res.alphaAmountRao);
                                    setDestPriceImpact(
                                        formatPriceImpact(BigInt(res.alphaAmountRao), taoRao, destSpot, false) || null,
                                    );
                                    if (selectedNetuid === ROOT_SUBNET.netuid) {
                                        setLimitPriceRao(
                                            calcLimitPriceStake(
                                                Number(computedInputRao),
                                                Number(res.alphaAmountRao),
                                                destSpot,
                                                slippagePercent,
                                            ),
                                        );
                                    } else {
                                        setLimitPriceRao(
                                            calcLimitPriceSwap(
                                                Number(computedInputRao),
                                                Number(res.alphaAmountRao),
                                                slippagePercent,
                                            ),
                                        );
                                    }
                                }),
                            ),
                        );
                    }

                    void Promise.allSettled(promises)
                        .then((results) => {
                            if (cancelled) return;
                            const rejected = results.filter((r) => r.status === 'rejected');
                            if (rejected.length > 0) {
                                debug(
                                    '[useStakingQuote]',
                                    'reverse swap sim partially failed',
                                    rejected
                                        .map((r) => (r as PromiseRejectedResult).reason?.message ?? 'unknown')
                                        .join('; '),
                                );
                            }
                            if (operation === 'transfer') {
                                if (rejected.length > 0) failTransferQuery('simulation');
                                else resolveCurrentQuery();
                            }
                        })
                        .finally(() => {
                            if (!cancelled) {
                                if (operation === 'transfer') setLoading(false);
                                else resolveCurrentQuery();
                            }
                        });
                } else {
                    resolveCurrentQuery();
                }
            }, SIMULATE_DEBOUNCE_MS);
            return () => {
                cancelled = true;
                clearTimeout(timer);
                if (needsLoadingUi) setLoading(false);
            };
        }

        // Forward calculation (normal input mode)
        const amountRao = amountStr ? safeTaoStringToRao(amountStr) : 0n;
        if (amountRao <= 0n || isIncompleteTransferRoute) {
            resetQuote();
            resolveCurrentQuery();
            return;
        }

        // Root subnet has no AMM — conversion is always 1:1
        if (
            selectedNetuid === ROOT_SUBNET.netuid &&
            (operation === 'stake' || operation === 'unstake' || destNetuid === ROOT_SUBNET.netuid)
        ) {
            setEstimatedOutputRao(amountRao.toString());
            setLimitPriceRao(null);
            resolveCurrentQuery();
            return;
        }

        let cancelled = false;

        if (operation === 'stake' && selectedNetuid !== null && selectedNetuid !== ROOT_SUBNET.netuid) {
            const needsLoadingUi = estimatedOutputRaoRef.current === null;
            if (needsLoadingUi) setLoading(true);
            const timer = setTimeout(() => {
                void sendMessage('simulate_swap', {
                    netuid: selectedNetuid,
                    amountRao: amountRao.toString(),
                    direction: 'tao_to_alpha' as const,
                })
                    .then((res) => {
                        if (cancelled) return;
                        setEstimatedOutputRao(res.alphaAmountRao);
                        const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                        const result = formatPriceImpact(BigInt(res.alphaAmountRao), amountRao, spot, false);
                        setPriceImpact(result || null);
                        setLimitPriceRao(
                            calcLimitPriceStake(Number(amountRao), Number(res.alphaAmountRao), spot, slippagePercent),
                        );
                    })
                    .catch((err) => {
                        if (!cancelled) {
                            debug('[useStakingQuote]', 'stake simulation failed', errDetail(err));
                            setPriceImpact(null);
                            const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                            setLimitPriceRao(calcLimitPriceFallbackStake(spot, slippagePercent));
                        }
                    })
                    .finally(() => {
                        if (!cancelled) resolveCurrentQuery();
                    });
            }, SIMULATE_DEBOUNCE_MS);
            return () => {
                cancelled = true;
                clearTimeout(timer);
                if (needsLoadingUi) setLoading(false);
            };
        }

        if (operation === 'unstake' && selectedNetuid !== null && selectedNetuid !== ROOT_SUBNET.netuid) {
            const needsLoadingUi = estimatedOutputRaoRef.current === null;
            if (needsLoadingUi) setLoading(true);
            const timer = setTimeout(() => {
                void sendMessage('simulate_swap', {
                    netuid: selectedNetuid,
                    amountRao: amountRao.toString(),
                    direction: 'alpha_to_tao' as const,
                })
                    .then((res) => {
                        if (cancelled) return;
                        setEstimatedOutputRao(res.taoAmountRao);
                        const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                        const result = formatPriceImpact(BigInt(res.taoAmountRao), amountRao, spot, true);
                        setPriceImpact(result || null);
                        setLimitPriceRao(
                            calcLimitPriceUnstake(Number(amountRao), Number(res.taoAmountRao), spot, slippagePercent),
                        );
                    })
                    .catch((err) => {
                        if (!cancelled) {
                            debug('[useStakingQuote]', 'unstake simulation failed', errDetail(err));
                            setPriceImpact(null);
                            const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                            setLimitPriceRao(calcLimitPriceFallbackUnstake(spot, slippagePercent));
                        }
                    })
                    .finally(() => {
                        if (!cancelled) resolveCurrentQuery();
                    });
            }, SIMULATE_DEBOUNCE_MS);
            return () => {
                cancelled = true;
                clearTimeout(timer);
                if (needsLoadingUi) setLoading(false);
            };
        }

        if (isSwapLike && selectedNetuid !== null && destNetuid !== null) {
            if (selectedNetuid === destNetuid) {
                setEstimatedOutputRao(amountRao.toString());
                setLimitPriceRao(null);
                resolveCurrentQuery();
                return;
            }
            const needsLoadingUi = estimatedOutputRaoRef.current === null;
            if (needsLoadingUi) setLoading(true);
            const timer = setTimeout(() => {
                const promises: Promise<void>[] = [];
                let limitPriceSet = false;

                const sourceSimResult =
                    selectedNetuid !== ROOT_SUBNET.netuid
                        ? sendMessage('simulate_swap', {
                              netuid: selectedNetuid,
                              amountRao: amountRao.toString(),
                              direction: 'alpha_to_tao' as const,
                          })
                        : null;

                if (sourceSimResult) {
                    promises.push(
                        sourceSimResult.then((res) => {
                            if (cancelled) return;
                            const spot = alphaPrices[String(selectedNetuid)] ?? 0;
                            const result = formatPriceImpact(BigInt(res.taoAmountRao), amountRao, spot, true);
                            setPriceImpact(result || null);
                            if (destNetuid === ROOT_SUBNET.netuid) {
                                setEstimatedOutputRao(res.taoAmountRao);
                            }
                        }),
                    );
                }

                if (destNetuid !== ROOT_SUBNET.netuid) {
                    const getDestInput = sourceSimResult
                        ? sourceSimResult.then((res) => BigInt(res.taoAmountRao))
                        : Promise.resolve(amountRao);

                    promises.push(
                        getDestInput.then((taoRao) =>
                            sendMessage('simulate_swap', {
                                netuid: destNetuid,
                                amountRao: taoRao.toString(),
                                direction: 'tao_to_alpha' as const,
                            }).then((res) => {
                                if (cancelled) return;
                                setEstimatedOutputRao(res.alphaAmountRao);
                                const destSpot = alphaPrices[String(destNetuid)] ?? 0;
                                const result = formatPriceImpact(BigInt(res.alphaAmountRao), taoRao, destSpot, false);
                                setDestPriceImpact(result || null);

                                if (selectedNetuid === ROOT_SUBNET.netuid) {
                                    setLimitPriceRao(
                                        calcLimitPriceStake(
                                            Number(amountRao),
                                            Number(res.alphaAmountRao),
                                            destSpot,
                                            slippagePercent,
                                        ),
                                    );
                                } else {
                                    setLimitPriceRao(
                                        calcLimitPriceSwap(
                                            Number(amountRao),
                                            Number(res.alphaAmountRao),
                                            slippagePercent,
                                        ),
                                    );
                                }
                                limitPriceSet = true;
                            }),
                        ),
                    );
                }

                void Promise.allSettled(promises)
                    .then((results) => {
                        if (cancelled) return;
                        const rejected = results.filter((r) => r.status === 'rejected');
                        if (rejected.length > 0) {
                            debug(
                                '[useStakingQuote]',
                                'swap simulation partially failed',
                                rejected
                                    .map((r) => (r as PromiseRejectedResult).reason?.message ?? 'unknown')
                                    .join('; '),
                            );
                        }
                        if (operation === 'transfer' && rejected.length > 0) {
                            failTransferQuery('simulation');
                            return;
                        }
                        if (!limitPriceSet) {
                            const sourceSpot = alphaPrices[String(selectedNetuid)] ?? 0;
                            const destSpot = alphaPrices[String(destNetuid)] ?? 0;
                            if (selectedNetuid === ROOT_SUBNET.netuid) {
                                setLimitPriceRao(calcLimitPriceFallbackStake(destSpot, slippagePercent));
                            } else if (destNetuid === ROOT_SUBNET.netuid) {
                                setLimitPriceRao(calcLimitPriceFallbackUnstake(sourceSpot, slippagePercent));
                            } else {
                                setLimitPriceRao(calcLimitPriceFallbackSwap(sourceSpot, destSpot, slippagePercent));
                            }
                        }
                        if (operation === 'transfer') resolveCurrentQuery();
                    })
                    .finally(() => {
                        if (!cancelled) {
                            if (operation === 'transfer') setLoading(false);
                            else resolveCurrentQuery();
                        }
                    });
            }, SIMULATE_DEBOUNCE_MS);
            return () => {
                cancelled = true;
                clearTimeout(timer);
                if (needsLoadingUi) setLoading(false);
            };
        }
        resolveCurrentQuery();
    }, [
        operation,
        selectedNetuid,
        destNetuid,
        amountStr,
        outputAmountStr,
        lastEditedField,
        sourcePrice,
        destinationPrice,
        slippagePercent,
        queryKey,
        transferRequest,
    ]);

    return {
        estimatedOutputRao,
        estimatedInputRao,
        priceImpact,
        destPriceImpact,
        limitPriceRao,
        loading,
        isCurrent:
            operation === 'transfer' ? resolvedTransferRequest === transferRequest : resolvedQueryKey === queryKey,
        error:
            operation === 'transfer' && transferError?.request === transferRequest ? transferError.reason : undefined,
        retry,
    };
}
