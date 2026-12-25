/**
 * useStakingQuote: what an order takes, what it returns, how far it moves each pool and the price limit it signs, read
 * from the pools once the amount stops changing.
 */
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { sendMessage } from '../../../lib/api';
import { safeTaoStringToRao } from '../../../lib/input-filters';
import { formatPriceImpact } from '../../../../shared/price-impact';
import type { SimulateSwapResult } from '../../../../shared/messages';
import { DEFAULT_POOL_FEE_RATE, SIMULATE_DEBOUNCE_MS } from '../../../../shared/constants';
import { debug, errDetail } from '../../../../shared/logger';
import {
    calcLimitPriceStake,
    calcLimitPriceSwap,
    calcLimitPriceUnstake,
    orderPools,
    poolLeftBy,
    spotLimitPrice,
    type OrderPools,
} from './limitPrice';
import type { StakingOperation } from './stakeSides';

interface Figures {
    estimatedOutputRao: string | null;
    /** What the order takes, when it is its output that was typed. */
    estimatedInputRao: string | null;
    priceImpact: string | null;
    destPriceImpact: string | null;
    limitPriceRao: string | null;
    /** What the runtime holds to its minimum: the TAO a sale returns, or the fee a purchase pays before it is counted. */
    saleTaoRao: string | null;
    purchaseFeeRate: number;
}

export interface StakingQuote extends Figures {
    loading: boolean;
    isCurrent: boolean;
    error?: 'simulation';
    retry?: () => void;
}

interface UseStakingQuoteParams {
    operation: StakingOperation;
    selectedNetuid: number | null;
    destNetuid: number | null;
    amountStr: string;
    outputAmountStr: string;
    lastEditedField: 'input' | 'output';
    alphaPrices: Record<string, number>;
    slippagePercent: number;
    /** What the last call of a batch sells: the chain holds it to the limit once the others have moved the pools. */
    lastCallRao?: string;
}

const NO_FIGURES: Figures = {
    estimatedOutputRao: null,
    estimatedInputRao: null,
    priceImpact: null,
    destPriceImpact: null,
    limitPriceRao: null,
    saleTaoRao: null,
    purchaseFeeRate: 0,
};

/** Both halves of an order, the TAO of one being the other's: as they run, or backwards from the output typed. */
async function simulate({ sold, bought }: OrderPools, amountRao: string, exactOutput: boolean) {
    const sell = (amount: string) =>
        sold === null
            ? null
            : sendMessage('simulate_swap', {
                  netuid: sold,
                  amountRao: amount,
                  direction: 'alpha_to_tao' as const,
                  exactOutput,
              });
    const buy = (amount: string) =>
        bought === null
            ? null
            : sendMessage('simulate_swap', {
                  netuid: bought,
                  amountRao: amount,
                  direction: 'tao_to_alpha' as const,
                  feePaid: sold !== null,
                  exactOutput,
              });
    if (exactOutput) {
        const purchase = await buy(amountRao);
        return { purchase, sale: await sell(purchase?.taoAmountRao ?? amountRao) };
    }
    const sale = await sell(amountRao);
    return { sale, purchase: await buy(sale?.taoAmountRao ?? amountRao) };
}

function halfImpact(half: SimulateSwapResult | null, sells: boolean): string | null {
    if (!half) return null;
    const [tao, alpha] = [BigInt(half.taoAmountRao), BigInt(half.alphaAmountRao)];
    return formatPriceImpact(sells ? tao : alpha, sells ? alpha : tao, half.price, sells) || null;
}

export function useStakingQuote({
    operation,
    selectedNetuid,
    destNetuid,
    amountStr,
    outputAmountStr,
    lastEditedField,
    alphaPrices,
    slippagePercent,
    lastCallRao,
}: UseStakingQuoteParams): StakingQuote {
    const [figures, setFigures] = useState(NO_FIGURES);
    const [loading, setLoading] = useState(false);
    const [resolvedRequest, setResolvedRequest] = useState<object | null>(null);
    const [failedRequest, setFailedRequest] = useState<object | null>(null);
    const [retryVersion, setRetryVersion] = useState(0);
    const retry = useCallback(() => setRetryVersion((version) => version + 1), []);
    // The two prices are there to simulate again as the pools move.
    const queryKey = JSON.stringify([
        operation,
        selectedNetuid,
        destNetuid,
        amountStr,
        outputAmountStr,
        lastEditedField,
        alphaPrices[String(selectedNetuid)] ?? 0,
        alphaPrices[String(destNetuid)] ?? 0,
        slippagePercent,
        lastCallRao,
        retryVersion,
    ]);
    const request = useMemo(() => ({}), [queryKey]);

    useEffect(() => {
        const settle = (next: Figures) => {
            setFigures(next);
            setLoading(false);
            setResolvedRequest(request);
        };
        const isSwapLike = operation === 'swap' || operation === 'transfer';
        const exactOutput = lastEditedField === 'output';
        const typedStr = exactOutput ? outputAmountStr : amountStr;
        const typedRao = typedStr ? safeTaoStringToRao(typedStr) : 0n;
        if (typedRao <= 0n || selectedNetuid === null || (isSwapLike && destNetuid === null)) {
            settle(NO_FIGURES);
            return;
        }
        const typed = typedRao.toString();
        const pools = orderPools(operation, selectedNetuid, destNetuid);
        if (pools.sold === null && pools.bought === null) {
            settle({ ...NO_FIGURES, estimatedOutputRao: typed, estimatedInputRao: exactOutput ? typed : null });
            return;
        }

        const needsLoadingUi = (exactOutput ? figures.estimatedInputRao : figures.estimatedOutputRao) === null;
        if (needsLoadingUi) setLoading(true);
        let cancelled = false;
        const formerRao =
            pools.sold !== null && pools.bought !== null ? typedRao - BigInt(lastCallRao ?? typedRao) : 0n;
        const timer = setTimeout(() => {
            Promise.all([
                simulate(pools, typed, exactOutput),
                formerRao > 0n ? simulate(pools, formerRao.toString(), false) : null,
            ])
                .then(([{ sale, purchase }, former]) => {
                    if (cancelled) return;
                    const first = sale ?? purchase!;
                    const last = purchase ?? sale!;
                    const inputRao = sale ? first.alphaAmountRao : first.taoAmountRao;
                    const purchaseImpact = halfImpact(purchase, false);
                    let limitPriceRao;
                    if (former)
                        limitPriceRao = calcLimitPriceSwap(
                            poolLeftBy(former.sale!, true),
                            poolLeftBy(former.purchase!, false),
                            lastCallRao!,
                            slippagePercent,
                        );
                    else if (sale && purchase)
                        limitPriceRao = calcLimitPriceSwap(sale, purchase, inputRao, slippagePercent);
                    else if (last.priceAfter === null)
                        limitPriceRao = spotLimitPrice(pools, alphaPrices, slippagePercent);
                    else if (purchase) limitPriceRao = calcLimitPriceStake(last.priceAfter, slippagePercent);
                    else limitPriceRao = calcLimitPriceUnstake(last.priceAfter, slippagePercent);
                    settle({
                        estimatedOutputRao: purchase ? last.alphaAmountRao : last.taoAmountRao,
                        estimatedInputRao: exactOutput && inputRao !== '0' ? inputRao : null,
                        priceImpact: operation === 'stake' ? purchaseImpact : halfImpact(sale, true),
                        destPriceImpact: operation === 'stake' ? null : purchaseImpact,
                        limitPriceRao,
                        saleTaoRao: sale?.taoAmountRao ?? null,
                        purchaseFeeRate: purchase?.feeRate ?? 0,
                    });
                })
                .catch((err) => {
                    if (cancelled) return;
                    debug('[useStakingQuote]', `${operation} simulation failed`, errDetail(err));
                    if (operation !== 'transfer') {
                        const price = exactOutput ? 0 : (alphaPrices[String(pools.sold)] ?? 0);
                        settle({
                            ...NO_FIGURES,
                            limitPriceRao: spotLimitPrice(pools, alphaPrices, slippagePercent),
                            saleTaoRao: price > 0 ? String(BigInt(Math.floor(Number(typed) * price))) : null,
                            purchaseFeeRate: DEFAULT_POOL_FEE_RATE,
                        });
                        return;
                    }
                    setFigures(NO_FIGURES);
                    setLoading(false);
                    setFailedRequest(request);
                });
        }, SIMULATE_DEBOUNCE_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
            if (needsLoadingUi) setLoading(false);
        };
    }, [request]);

    return {
        ...figures,
        loading,
        isCurrent: resolvedRequest === request,
        error: failedRequest === request ? 'simulation' : undefined,
        retry,
    };
}
