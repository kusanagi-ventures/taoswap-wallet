import type { PopupMessage, StartSendTaoResult } from '../shared/messages';

type Start = () => Promise<StartSendTaoResult>;

/** The orders started, each by the visit of a screen and the terms it was asked from. */
const started = new Map<string, Promise<StartSendTaoResult>>();

/**
 * Starts an order, unless the same visit of a screen already asked for the same one and it is under way: that one is then
 * followed. How it is authorized is no part of its terms.
 */
export function startOnce(
    { action, payload, visit }: PopupMessage,
    start: Start,
    isUnderWay: (operationId: string) => boolean,
): Promise<StartSendTaoResult> {
    if (!visit) return start();
    const terms = { ...(payload as object), password: undefined, passkeyPrfOutput: undefined };
    const key = JSON.stringify([visit, action, terms]);
    const former = started.get(key);
    const order = former
        ? former.then(
              (it) => (isUnderWay(it.operationId) ? it : start()),
              () => start(),
          )
        : start();
    started.set(key, order);
    return order;
}
