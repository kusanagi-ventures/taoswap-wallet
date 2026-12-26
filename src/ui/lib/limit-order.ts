/** The terms of a limit order as its signer reads them, each on a line and none cut. */
import { i18n } from '../../i18n/index';
import type { LimitOrder } from '../../shared/messages';
import { TAO_SUPPLY_RAO } from '../../shared/constants';
import { raoToTaoString } from '../../shared/utils';
import type { FormattedArg } from './format';

const PARTS_PER_PERCENT = 10_000_000;
/** The furthest date that a calendar of the browser holds. */
const LAST_DATE_MS = 8_640_000_000_000_000;

const share = (ppb: number) =>
    `${Number((ppb / PARTS_PER_PERCENT).toFixed(7)).toLocaleString('en-US', { maximumFractionDigits: 7 })}%`;
const term = (label: string, value: string, more: Partial<FormattedArg> = {}): FormattedArg => ({
    label: i18n.t(label),
    value,
    rawValue: value,
    kind: 'plain',
    lines: [value],
    ...more,
});
const subnetOf = ({ netuid, subnetName }: LimitOrder) => [`SN${netuid}`, subnetName].filter(Boolean).join(' ');

function price(rao: string | null, isUnlimited: (rao: bigint) => boolean): string {
    if (rao === null || isUnlimited(BigInt(rao))) return i18n.t('approval:sign.anyPrice');
    return `${raoToTaoString(BigInt(rao))} TAO/Alpha`;
}

function expiry(expiresAt: string): string {
    if (BigInt(expiresAt) > BigInt(LAST_DATE_MS)) return i18n.t('approval:order.never');
    return new Date(Number(expiresAt)).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
}

function amountOf({ type, amount }: LimitOrder): string {
    if ('rao' in amount) return `${raoToTaoString(BigInt(amount.rao))} ${type === 'LimitBuy' ? 'TAO' : 'Alpha'}`;
    return i18n.t('approval:order.linkedAmount', { share: share(amount.ppb), order: amount.ofOrder });
}

function executors({ relayers }: LimitOrder): FormattedArg {
    if (relayers && relayers.length > 0)
        return term('approval:order.executedBy', relayers.join(', '), { kind: 'address', lines: relayers });
    return term('approval:order.executedBy', i18n.t(`approval:order.${relayers ? 'nobody' : 'anyone'}`));
}

export function formatLimitOrder(order: LimitOrder): FormattedArg[] {
    const isPurchase = order.type === 'LimitBuy';
    const isAnyHigh = (rao: bigint) => rao >= TAO_SUPPLY_RAO;
    const isNothing = (rao: bigint) => rao === 0n;
    const yesNo = (value: boolean) => i18n.t(value ? 'common:yes' : 'common:no');
    return [
        term('approval:order.kind', i18n.t(`approval:order.${order.type}`)),
        term('approval:order.signer', order.signer, { kind: 'address' }),
        term('staking:details.amount', amountOf(order), { kind: 'amount' }),
        term('staking:form.subnetLabel', subnetOf(order)),
        term('staking:form.validatorConfirmLabel', order.hotkey, {
            kind: 'address',
            lines: [...(order.validatorName ? [order.validatorName] : []), order.hotkey],
        }),
        // A take-profit waits for a rise, a purchase and a stop for a fall.
        term(
            'approval:order.limitPrice',
            price(order.limitPriceRao, order.type === 'TakeProfit' ? isNothing : isAnyHigh),
            {
                kind: 'amount',
            },
        ),
        term('approval:order.worstPrice', price(order.worstPriceRao, isPurchase ? isAnyHigh : isNothing), {
            kind: 'amount',
        }),
        term('approval:order.expires', expiry(order.expiresAt)),
        term(
            'common:operationDetails.fee',
            order.feePpb > 0
                ? i18n.t('approval:order.feeOf', { share: share(order.feePpb) })
                : i18n.t('approval:order.noFee'),
        ),
        ...(order.feePpb > 0 ? [term('approval:order.feeTo', order.feeRecipient, { kind: 'address' })] : []),
        executors(order),
        term('approval:order.partialFills', yesNo(order.allowsPartialFills)),
        ...(order.feedsLinkedOrder ? [term('approval:order.linked', i18n.t('approval:order.linkedYes'))] : []),
        term('approval:order.nonce', order.nonce),
        term('approval:order.chain', order.chainId),
    ];
}

/** What a signer must not miss of an order: a fee for someone else, a sale of the whole position, or that it may be one. */
export function limitOrderNotes(order: LimitOrder): string[] {
    const { type, amount, feePpb, feeRecipient, sellsWholePosition } = order;
    const isUnread = sellsWholePosition === undefined && type !== 'LimitBuy' && 'rao' in amount;
    const note = (name: string, values: Record<string, string>) => i18n.t(`approval:order.${name}`, values);
    return [
        ...(feePpb > 0 ? [note('feeNote', { share: share(feePpb), address: feeRecipient })] : []),
        ...(sellsWholePosition ? [note('wholeNote', { subnet: subnetOf(order) })] : []),
        ...(isUnread ? [note('unreadNote', { subnet: subnetOf(order) })] : []),
    ];
}
