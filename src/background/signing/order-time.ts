import { ORDER_TIME_MS } from '../../shared/constants';
import type { OrderSummary } from '../../shared/order-summary';
import { SILENT_NETWORK_ERROR } from '../../shared/tx-messages';
import { holdSession, type OpenVault } from './session';
import type { SignerAdapter } from './types';

/**
 * How long an order is awaited, from the last thing a person did for it: the press of a button, or a signature on a
 * device. It goes with the order up to its signature and its sending, which nothing takes back: past it, or once the
 * wallet is no longer the one of the press, the order is dropped, so that it does not add to the one asked again.
 */
export class OrderTime {
    private readonly askedAt = Date.now();
    private until = this.askedAt + ORDER_TIME_MS;
    private readonly assertSameWallet: () => void;

    constructor(vault: OpenVault) {
        const network = vault.unlockedState?.settings.network;
        const assertSession = holdSession(vault);
        this.assertSameWallet = () => assertSession(network);
    }

    /** Gives the order all of its time again, and says until when. */
    restart(): number {
        return (this.until = Date.now() + ORDER_TIME_MS);
    }

    /** The record of the order opens, under its name: the popup follows it there from now on. */
    opened(summary: OrderSummary): { askedAt: number; deadlineAt: number; summary: OrderSummary } {
        this.assertAwaited();
        return { askedAt: this.askedAt, deadlineAt: this.restart(), summary };
    }

    /**
     * Throws once the wallet of the press is locked or changed, once it has let one of these signers go, or past the time of
     * the order, by the clock: a timer sleeps with the computer.
     */
    assertAwaited(...signers: SignerAdapter[]): void {
        this.assertSameWallet();
        for (const signer of signers) signer.assertActive?.();
        if (Date.now() > this.until)
            throw Object.assign(new Error('The order is no longer awaited.'), { i18nKey: SILENT_NETWORK_ERROR });
    }
}
