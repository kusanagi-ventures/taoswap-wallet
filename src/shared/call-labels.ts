import { raoToTaoString } from './utils';
import { MAX_U64, ROOT_SUBNET, SUBTENSOR_MODULE_PALLET } from './constants';
import { LENDING_AMOUNTS, LENDING_SECTION, type LendingAmountName } from './lending';
import type { DecodedCallInfo, LimitOrder } from './messages';
import type { LimitOrderFacts } from './types';

export const CALL_LABELS: Record<string, string> = {
    'balances.transfer': 'Transfer TAO',
    'balances.transferkeepalive': 'Transfer TAO',
    'balances.transferallowdeath': 'Transfer TAO',
    'balances.transferall': 'Transfer all TAO',
    'subtensormodule.setweights': 'Set weights',
    'subtensormodule.addstake': 'Stake',
    'subtensormodule.removestake': 'Unstake',
    'subtensormodule.register': 'Register',
    'subtensormodule.burnedregister': 'Burned register',
    'subtensormodule.serveaxon': 'Serve axon',
    'subtensormodule.unstakeall': 'Unstake all',
    'subtensormodule.unstakeallalpha': 'Unstake all alpha',
    'subtensormodule.movestake': 'Move stake',
    'subtensormodule.transferstake': 'Transfer stake',
    'subtensormodule.swapstake': 'Swap stake',
    'subtensormodule.addstakelimit': 'Stake (limit)',
    'subtensormodule.addstakeandlock': 'Stake and lock',
    'subtensormodule.movestakelimit': 'Move stake (limit)',
    'subtensormodule.removestakelimit': 'Unstake (limit)',
    'subtensormodule.swapstakelimit': 'Swap stake (limit)',
    'subtensormodule.recyclealpha': 'Recycle alpha',
    'subtensormodule.burnalpha': 'Burn alpha',
    'subtensormodule.removestakefulllimit': 'Unstake full (limit)',
    'subtensormodule.addstakeburn': 'Stake (burn)',
    'subtensormodule.lockstake': 'Lock stake',
    'subtensormodule.movelock': 'Move lock',
    'subtensormodule.setperpetuallock': 'Set perpetual lock',
    'subtensormodule.registerlimit': 'Register (limit)',
    'subtensormodule.claimroot': 'Claim root',
    'subtensormodule.claimrootwithhotkey': 'Claim root',
    'subtensormodule.stakeintobasket': 'Buy basket shares',
    'subtensormodule.redeembasket': 'Redeem basket shares',
    'subtensormodule.setrootclaimtype': 'Set root claim type',
    'utility.batch': 'Batch',
    'utility.batchall': 'Batch all',
    'utility.forcebatch': 'Force batch',
    'utility.ifelse': 'Either of two calls',
    'multisig.asmultithreshold1': 'Multisig execute',
    'multisig.asmulti': 'Multisig approve',
    'multisig.approveasmulti': 'Multisig approve',
    'multisig.cancelasmulti': 'Multisig cancel',
    'multisig.asmultithreshold1safe': 'Multisig execute',
    'multisig.asmultisafe': 'Multisig approve',
    'multisig.approveasmultisafe': 'Multisig approve',
    'multisig.cancelasmultisafe': 'Multisig cancel',
    'proxy.proxy': 'Proxy call',
    'proxy.addproxy': 'Add proxy',
    'proxy.removeproxy': 'Remove proxy',
    'proxy.removeproxies': 'Remove all proxies',
    'proxy.createpure': 'Create Pure Proxy',
    'proxy.killpure': 'Destroy Pure Proxy',
    'proxy.announce': 'Announce',
    'proxy.removeannouncement': 'Cancel announcement',
    'proxy.rejectannouncement': 'Reject announcement',
    'proxy.proxyannounced': 'Execute announcement',
    'mevshield.submitencrypted': 'MEV shield',
    'lending.openshort': 'Open short',
    'lending.openshortwithrootstake': 'Open short (root stake)',
    'lending.closeshort': 'Close short',
    'lending.openbuylong': 'Open long',
    'lending.closebuylong': 'Close long',
    'lending.closebuylongv2': 'Close long',
    'lending.openlong': 'Borrow TAO',
    'lending.closelong': 'Repay TAO',
};

export function humanizeCallDescription(description: string): string {
    return CALL_LABELS[description.toLowerCase()] ?? description;
}

export function getHumanLabel(section: string, method: string): string | null {
    return CALL_LABELS[`${section}.${method}`.toLowerCase()] ?? null;
}

export const BATCH_METHOD_NAMES: ReadonlySet<string> = new Set(['batch', 'batchAll', 'forceBatch']);

/** The arguments that hold a call in every pallet, in the order they run. */
export const CALL_ARGS: readonly string[] = ['calls', 'call', 'main', 'fallback'];

/** `section.method (Human Label)` — for technical-yet-readable display. */
export function formatCallLabel(key: string): string {
    const humanized = humanizeCallDescription(key);
    return humanized !== key ? `${key} (${humanized})` : key;
}

/** `section.method (Human Label)` — for technical-yet-readable display. */
export function formatCallTechnicalLabel(section: string, method: string): string {
    return formatCallLabel(`${section}.${method}`);
}

export const RAO_FIELD_NAMES = new Set([
    'value',
    'amount',
    'amount_staked',
    'amount_unstaked',
    'alpha_amount',
    'stake_amount',
    'limit',
    'limit_price',
    'origin_amount',
    'destination_amount',
    'alpha',
    'min_locked',
    'min_tao_out',
]);

function toSnakeCase(name: string): string {
    return name.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
}

export function isRaoField(name: string): boolean {
    return RAO_FIELD_NAMES.has(toSnakeCase(name));
}

/** `add_stake_burn` calls its own `limit`, every other staking call `limit_price`. */
export function isPriceLimit(name: string): boolean {
    return ['limit', 'limit_price'].includes(toSnakeCase(name));
}

/** The amount a lending call's argument names, null for any other argument. */
export function lendingAmountName(section: string | undefined, name: string): LendingAmountName | null {
    const key = toSnakeCase(name);
    return section === LENDING_SECTION && Object.hasOwn(LENDING_AMOUNTS, key) ? (key as LendingAmountName) : null;
}

const ADDRESS_FIELD_NAMES = new Set([
    'dest',
    'hotkey',
    'coldkey',
    'delegate',
    'real',
    'origin_hotkey',
    'destination_hotkey',
    'destination_coldkey',
    'new_coldkey',
    'new_hotkey',
]);

export function isAddressField(name: string): boolean {
    return ADDRESS_FIELD_NAMES.has(toSnakeCase(name));
}

const ARG_LABELS: Record<string, string> = {
    dest: 'Recipient',
    value: 'Amount',
    amount_staked: 'Stake amount',
    amount_unstaked: 'Unstake amount',
    alpha_amount: 'Alpha amount',
    hotkey: 'Hotkey',
    coldkey: 'Coldkey',
    netuid: 'Subnet',
    origin_hotkey: 'From hotkey',
    destination_hotkey: 'To hotkey',
    origin_netuid: 'From subnet',
    destination_netuid: 'To subnet',
    destination_coldkey: 'To coldkey',
    delegate: 'Delegate',
    proxy_type: 'Proxy type',
    delay: 'Delay',
    real: 'Real account',
    calls: 'Calls',
};

export function humanizeArgName(name: string): string {
    const key = toSnakeCase(name);
    if (ARG_LABELS[key]) return ARG_LABELS[key];
    const words = key.replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/* ── Amount unit resolution ── */

/** Staking methods where the user inputs TAO (blockchain converts to Alpha). */
export const TAO_INPUT_METHODS: ReadonlySet<string> = new Set(['addStake', 'addStakeBurn', 'addStakeLimit']);
export const STAKING_REMOVAL_METHODS: ReadonlySet<string> = new Set([
    'removeStake',
    'removeStakeLimit',
    'removeStakeFullLimit',
]);
export const STAKING_SWAP_METHODS: ReadonlySet<string> = new Set(['swapStake', 'swapStakeLimit']);
export const STAKING_MOVE_METHODS: ReadonlySet<string> = new Set(['moveStake', 'moveStakeLimit']);
export const STAKING_TRANSFER_METHODS: ReadonlySet<string> = new Set(['transferStake']);

/** Whether a sale takes the whole position: the chain caps it at what is held, so the largest amount is all of it. */
export function sellsWholePosition(callName: string, amountRao: string): boolean {
    return STAKING_REMOVAL_METHODS.has(callName) && (callName === 'removeStakeFullLimit' || amountRao === MAX_U64);
}

/** Paid or received in TAO whatever the call. `limit_price` is the most a registration may cost. */
const TAO_FIELDS: ReadonlySet<string> = new Set(['amount_staked', 'min_tao_out', 'limit_price']);

/** High-level intent of a decoded Subtensor staking call, used to drive review headings. */
export type StakingOperationKind = 'stake' | 'unstake' | 'swap' | 'move' | 'transfer' | 'other';

/**
 * Classifies a decoded staking call by intent. Methods like `recycleAlpha`/`burnAlpha`
 * are not staking movements and resolve to `other` so callers fall back to a neutral label.
 */
export function classifyStakingCall(callName: string | null | undefined): StakingOperationKind {
    if (!callName) return 'other';
    if (TAO_INPUT_METHODS.has(callName)) return 'stake';
    if (STAKING_REMOVAL_METHODS.has(callName)) return 'unstake';
    if (STAKING_SWAP_METHODS.has(callName)) return 'swap';
    if (STAKING_MOVE_METHODS.has(callName)) return 'move';
    if (STAKING_TRANSFER_METHODS.has(callName)) return 'transfer';
    return 'other';
}

const ALPHA = 'Alpha';
const ORIGIN_NETUID_FIELDS = ['netuid', 'origin_netuid'];

/** The unit of the amount `name` carries: TAO out of the staking pallet and on root, a price for a limit. */
export function resolveAmountUnit(
    section: string,
    method: string,
    args: ReadonlyArray<{ name: string; value: string }>,
    name: string,
): string {
    const { tokenName } = ROOT_SUBNET;
    if (section !== SUBTENSOR_MODULE_PALLET) return tokenName;
    const staked = (fields: string[]) => {
        const netuid = args.find((arg) => fields.includes(toSnakeCase(arg.name)))?.value;
        return netuid === String(ROOT_SUBNET.netuid) ? tokenName : ALPHA;
    };
    const field = toSnakeCase(name);
    if (isPriceLimit(name) && method !== 'registerLimit') {
        const received = args.some((arg) => toSnakeCase(arg.name) === 'destination_netuid')
            ? staked(['destination_netuid'])
            : tokenName;
        return `${received}/${staked(ORIGIN_NETUID_FIELDS)}`;
    }
    if (TAO_FIELDS.has(field) || (field === 'amount' && (TAO_INPUT_METHODS.has(method) || method === 'mintGamma'))) {
        return tokenName;
    }
    if (field === 'amount' && method.endsWith('Gamma')) return 'Gamma';
    return staked(ORIGIN_NETUID_FIELDS);
}

/* ── Call summary for preview ── */

export interface CallPreview {
    label: string;
    detail: string | null;
    /** Who the call pays, acts for, empowers or stakes with. */
    party: string | null;
}

/** The first of these a call names is the one to check before signing it. */
const PARTY_FIELDS = [
    'dest',
    'destination_coldkey',
    'new_coldkey',
    'real',
    'delegate',
    'new_hotkey',
    'destination_hotkey',
    'hotkey',
];

/** What a trade must respect, never what it moves. */
const BOUND_FIELDS: ReadonlySet<string> = new Set(['limit', 'limit_price', 'min_tao_out']);

/** The one amount a preview shows: never a bound, and of a lending call its collateral, the others being a debt and bounds. */
function previewedAmount({ section, method, args }: DecodedCallInfo): { value: string; unit: string } | null {
    for (const { name, value } of args) {
        const lending = lendingAmountName(section, name);
        if (lending?.startsWith('collateral')) return { value, unit: LENDING_AMOUNTS[lending].unit };
        if (section === LENDING_SECTION || !isRaoField(name) || BOUND_FIELDS.has(toSnakeCase(name))) continue;
        return { value, unit: resolveAmountUnit(section, method, args, name) };
    }
    return null;
}

/** A call in a line; one without a label goes by its own name rather than unseen. */
export function summarizeCall(call: DecodedCallInfo): CallPreview {
    const label = getHumanLabel(call.section, call.method) ?? `${call.section}.${call.method}`;
    const party =
        PARTY_FIELDS.map((field) => call.args.find(({ name }) => toSnakeCase(name) === field)?.value).find(Boolean) ??
        null;

    const innerCalls = call.innerCalls ?? [];
    if (call.section === 'utility' && BATCH_METHOD_NAMES.has(call.method) && innerCalls.length > 0) {
        return { label, detail: `${innerCalls.length} call${innerCalls.length === 1 ? '' : 's'}`, party };
    }

    const shares = call.method === 'redeemBasket' ? call.args.find(({ name }) => name === 'shares')?.value : undefined;
    if (shares !== undefined && /^\d*$/.test(shares)) {
        return { label, detail: shares ? `${BigInt(shares).toLocaleString('en-US')} shares` : 'All', party };
    }

    const amount = previewedAmount(call);
    const detail =
        amount && /^\d+$/.test(amount.value)
            ? sellsWholePosition(call.method, amount.value)
                ? 'All'
                : `${raoToTaoString(BigInt(amount.value))} ${amount.unit}`
            : null;
    return { label, detail, party };
}

const PREVIEW_CALLS = 3;

/** The first calls nested in `root`, depth first. */
export function collectPreviewCalls(root: DecodedCallInfo): CallPreview[] {
    const results: CallPreview[] = [];
    function walk(calls: DecodedCallInfo[]) {
        for (const call of calls) {
            if (results.length >= PREVIEW_CALLS) return;
            results.push(summarizeCall(call));
            if (call.innerCalls) walk(call.innerCalls);
        }
    }
    walk(root.innerCalls ?? []);
    return results;
}

/** Whether a call approves a limit order for the chain, itself or by a call it carries. */
export function placesLimitOrder({ section, method, innerCalls }: DecodedCallInfo): boolean {
    return (section === 'limitOrders' && method === 'authorizeOrder') || Boolean(innerCalls?.some(placesLimitOrder));
}

/** The limit orders that a call authorizes, itself or by the calls it carries, as far as their terms are known. */
export function limitOrdersIn({ limitOrder, innerCalls = [] }: DecodedCallInfo): LimitOrder[] {
    return [...(limitOrder ? [limitOrder] : []), ...innerCalls.flatMap(limitOrdersIn)];
}

/** The same call, each of its limit orders with its facts, given as `limitOrdersIn` lists them. */
export function withOrderFacts(root: DecodedCallInfo, facts: readonly LimitOrderFacts[]): DecodedCallInfo {
    const left = [...facts];
    const told = (call: DecodedCallInfo): DecodedCallInfo => ({
        ...call,
        ...(call.limitOrder ? { limitOrder: { ...call.limitOrder, ...left.shift() } } : {}),
        ...(call.innerCalls ? { innerCalls: call.innerCalls.map(told) } : {}),
    });
    return told(root);
}
