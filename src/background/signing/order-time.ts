import { ORDER_TIME_MS } from '../../shared/constants';
import { SILENT_NETWORK_ERROR } from '../../shared/tx-messages';

/**
 * How long an order is awaited, from the last thing a person did for it: the press of a button, or a signature on a
 * device. It goes with the order up to its signature and its sending, which nothing takes back: past it the order is
 * dropped, so that it does not add to the one asked again.
 */
export class OrderTime {
    private until = Date.now() + ORDER_TIME_MS;

    /** Gives the order all of its time again, and says until when. */
    restart(): number {
        return (this.until = Date.now() + ORDER_TIME_MS);
    }

    /** The record of the order opens: the popup follows it there from now on. */
    opened(): number {
        this.assertAwaited();
        return this.restart();
    }

    /** Throws past the time of the order, by the clock: a timer sleeps with the computer. */
    assertAwaited(): void {
        if (Date.now() > this.until)
            throw Object.assign(new Error('The order is no longer awaited.'), { i18nKey: SILENT_NETWORK_ERROR });
    }
}
