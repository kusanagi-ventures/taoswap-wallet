/**
 * Chain-aligned inner network fee payer for staking proxy routes.
 *
 * Fee propagation (ChargeTransactionPaymentWrapper) applies only to proxy.proxy.
 * proxy.announce (delay > 0) always charges the delegate (execution signer).
 */

export type ProxyNetworkFeePayerRole = 'real' | 'delegate';

export interface ProxyNetworkFeePayerInput {
    viaProxy: boolean;
    proxyDelay: number;
    realPaysFee: boolean;
}

export interface ProxyNetworkFeePayerAddressInput extends ProxyNetworkFeePayerInput {
    stakingAccountAddress: string;
    executionSignerAddress: string;
}

export function resolveProxyNetworkFeePayerRole(input: ProxyNetworkFeePayerInput): ProxyNetworkFeePayerRole {
    if (!input.viaProxy) return 'delegate';
    if (input.proxyDelay > 0) return 'delegate';
    return input.realPaysFee ? 'real' : 'delegate';
}

export function resolveProxyNetworkFeePayerAddress(input: ProxyNetworkFeePayerAddressInput): string {
    const role = resolveProxyNetworkFeePayerRole(input);
    return role === 'real' ? input.stakingAccountAddress : input.executionSignerAddress;
}
