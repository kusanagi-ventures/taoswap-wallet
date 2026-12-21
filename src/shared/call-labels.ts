import { raoToTaoString } from './utils';
import { ROOT_SUBNET, SUBTENSOR_MODULE_PALLET } from './constants';
import { LENDING_AMOUNTS, LENDING_SECTION, type LendingAmountName } from './lending';
import type { DecodedCallInfo } from './messages';
import { debug, errDetail } from './logger';

export const CALL_LABELS: Record<string, string> = {
    'balances.transfer': 'Transfer TAO',
    'balances.transferkeepalive': 'Transfer TAO',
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
    'subtensormodule.setrootclaimtype': 'Set root claim type',
    'utility.batch': 'Batch',
    'utility.batchall': 'Batch all',
    'utility.forcebatch': 'Force batch',
    'multisig.asmultithreshold1': 'Multisig execute',
    'multisig.asmulti': 'Multisig approve',
    'multisig.approveasmulti': 'Multisig approve',
    'multisig.cancelasmulti': 'Multisig cancel',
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
    'limit_price',
    'origin_amount',
    'destination_amount',
]);

function toSnakeCase(name: string): string {
    return name.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
}

export function isRaoField(name: string): boolean {
    return RAO_FIELD_NAMES.has(toSnakeCase(name));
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
export const STAKING_MOVE_METHODS: ReadonlySet<string> = new Set(['moveStake']);
export const STAKING_TRANSFER_METHODS: ReadonlySet<string> = new Set(['transferStake']);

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

/**
 * Determines whether a decoded call's amount fields represent TAO or Alpha.
 * Root subnet (netuid 0) always uses TAO; TAO-input staking methods use TAO;
 * all other subtensorModule methods use Alpha; non-subtensor pallets use TAO.
 */
export function resolveAmountUnit(
    section: string,
    method: string,
    args: ReadonlyArray<{ name: string; value: string }>,
): string {
    if (section !== SUBTENSOR_MODULE_PALLET) return ROOT_SUBNET.tokenName;
    const netuidArg = args.find((a) => toSnakeCase(a.name) === 'netuid');
    if (netuidArg && netuidArg.value === '0') return ROOT_SUBNET.tokenName;
    return TAO_INPUT_METHODS.has(method) ? ROOT_SUBNET.tokenName : 'Alpha';
}

/* ── Call summary for preview ── */

export interface CallPreview {
    label: string;
    detail: string | null;
}

/** The one amount a preview shows: of a lending call its collateral, the others being a debt and bounds. */
function previewedAmount({ section, method, args }: DecodedCallInfo): { value: string; unit: string } | null {
    for (const { name, value } of args) {
        const lending = lendingAmountName(section, name);
        if (lending?.startsWith('collateral')) return { value, unit: LENDING_AMOUNTS[lending].unit };
        if (section !== LENDING_SECTION && isRaoField(name))
            return { value, unit: resolveAmountUnit(section, method, args) };
    }
    return null;
}

export function summarizeCall(call: DecodedCallInfo): CallPreview | null {
    const label = getHumanLabel(call.section, call.method);
    if (!label) return null;

    const innerCalls = call.innerCalls ?? [];
    if (call.section === 'utility' && BATCH_METHOD_NAMES.has(call.method) && innerCalls.length > 0) {
        return { label, detail: `${innerCalls.length} call${innerCalls.length === 1 ? '' : 's'}` };
    }

    const amount = previewedAmount(call);
    if (amount && /^\d+$/.test(amount.value)) {
        try {
            return { label, detail: `${raoToTaoString(BigInt(amount.value))} ${amount.unit}` };
        } catch (err) {
            debug('[call-labels]', 'format call preview amount failed', errDetail(err));
            return { label, detail: null };
        }
    }

    return { label, detail: null };
}

/** The calls nested in `root`, depth first; one without a label goes by its own name rather than unseen. */
export function collectPreviewCalls(root: DecodedCallInfo, limit = 3): CallPreview[] {
    const results: CallPreview[] = [];
    function walk(calls: DecodedCallInfo[]) {
        for (const call of calls) {
            if (results.length >= limit) return;
            results.push(summarizeCall(call) ?? { label: `${call.section}.${call.method}`, detail: null });
            if (call.innerCalls) walk(call.innerCalls);
        }
    }
    walk(root.innerCalls ?? []);
    return results;
}
