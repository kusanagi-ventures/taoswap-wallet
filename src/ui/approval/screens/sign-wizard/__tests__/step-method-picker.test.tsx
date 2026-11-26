// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    EligibleProxyRelationship,
    MultisigDelegateEntry,
    ProxySigningPlan,
    PureProxyEntry,
} from '../../../../../domain/proxy-signing-plan';
import { setupI18nForTests } from '../../../../../i18n/test-setup';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../../../shared/types';
import { StepMethod } from '../StepMethod';
import type { WizardSelections } from '../types';

type StepMethodProps = Parameters<typeof StepMethod>[0];

const ADDR_MULTISIG = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYUM3aUFhA';
const ADDR_ALPHA = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_BRAVO = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_CHARLIE = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
const INCAPABLE_REASON = 'Proxy type "Staking" is not compatible with this transaction.';

const ACCOUNT_ALPHA = account('alpha', 'Alpha', ADDR_ALPHA);
const ACCOUNT_BRAVO = account('bravo', 'Bravo', ADDR_BRAVO);
const ACCOUNT_CHARLIE = account('charlie', 'Charlie', ADDR_CHARLIE);
const ACCOUNTS = [ACCOUNT_ALPHA, ACCOUNT_BRAVO, ACCOUNT_CHARLIE];

const clipboardWriteMock = vi.fn();

beforeAll(async () => {
    await setupI18nForTests();
});

beforeEach(() => {
    clipboardWriteMock.mockReset();
    clipboardWriteMock.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: clipboardWriteMock },
    });
});

afterEach(() => {
    cleanup();
});

function account(id: string, label: string, address: string): VaultAccountPublicInfo {
    return {
        id,
        label,
        address,
        createdAt: '',
        signer: { kind: KIND.software },
    } as VaultAccountPublicInfo;
}

function relationship(id: string, delegateAddress: string, realAddress: string, proxyType = 'Any'): ProxyRelationship {
    return {
        id,
        kind: KIND.proxy,
        delegateAddress,
        realAddress,
        proxyType,
        delay: 0,
        createdAt: '',
        realPaysFee: false,
    };
}

function eligible(
    relation: ProxyRelationship,
    canExecute: boolean,
    disabledReason = INCAPABLE_REASON,
): EligibleProxyRelationship {
    return canExecute ? { relationship: relation, canExecute } : { relationship: relation, canExecute, disabledReason };
}

function pureProxy(id: string, controllerAddress: string, realAddress: string): PureProxyEntry {
    return {
        controllerAddress,
        proxyFor: { realAddress, proxyType: 'Any', delay: 0 },
        delay: 0,
        relationshipId: id,
        realPaysFee: false,
    };
}

function multisigPlan(
    signatories: VaultAccountPublicInfo[],
    proxies: EligibleProxyRelationship[] = [],
    pureProxies: PureProxyEntry[] = [],
    ownDelegates: EligibleProxyRelationship[] = [],
): ProxySigningPlan {
    return {
        kind: KIND.multisig,
        feePayerAddress: signatories[0]?.address ?? ADDR_ALPHA,
        multisigAddress: ADDR_MULTISIG,
        signatoryAddress: signatories[0]?.address ?? ADDR_ALPHA,
        threshold: 2,
        allSignatories: signatories.map((item) => item.address),
        eligibleSignatories: signatories,
        proxies,
        pureProxies,
        ownDelegates,
        bestOwnDelegate: null,
    };
}

function realWithDelegatesPlan(
    delegates: EligibleProxyRelationship[],
    multisigDelegates: MultisigDelegateEntry[] = [],
): ProxySigningPlan {
    return {
        kind: 'real_with_delegates',
        feePayerAddress: ADDR_MULTISIG,
        bestDelegate: null,
        allDelegates: delegates,
        multisigDelegates,
    };
}

function delegateForRealsPlan(proxiedAccounts: EligibleProxyRelationship[]): ProxySigningPlan {
    const first = proxiedAccounts[0]!.relationship;
    return {
        kind: 'delegate_for_reals',
        feePayerAddress: ADDR_MULTISIG,
        proxiedAccounts,
        bestProxied: {
            realAddress: first.realAddress,
            proxyType: first.proxyType,
            delay: first.delay,
        },
    };
}

function defaultSelections(overrides: Partial<WizardSelections> = {}): WizardSelections {
    return {
        selectedPureProxy: null,
        selectedSignatory: null,
        multisigSigningMode: 'signatory',
        selectedMultisigProxy: null,
        selectedMultisigPureProxy: null,
        selectedMultisigDelegate: null,
        realDelegateEnabled: false,
        selectedRealDelegate: null,
        selectedMultisigDelegateEntry: null,
        selectedMultisigDelegateSignatory: null,
        delegateForRealEnabled: false,
        selectedProxiedAccount: null,
        ...overrides,
    };
}

function baseProps(proxyPlan: ProxySigningPlan): StepMethodProps {
    return {
        proxyPlan,
        accounts: ACCOUNTS,
        proxyRelationships: [],
        selections: defaultSelections(),
        onUpdateSelection: vi.fn() as StepMethodProps['onUpdateSelection'],
        onSetMultisigSigningMode: vi.fn(),
        eligiblePureProxies: [],
        multisigEligibleSignatories: [],
        multisigPureProxies: [],
        multisigOwnDelegates: [],
        multisigProxies: [],
        bestOwnDelegate: null,
        realDelegates: [],
        proxiedAccounts: [],
        signatoryBalances: new Map(),
        controllerBalanceRao: null,
        estimatedFee: null,
        multisigDepositRao: null,
        onNext: vi.fn(),
        onReject: vi.fn(),
    };
}

interface PickerScenario {
    sheetId: string;
    props: StepMethodProps;
    selectedLabel: string;
    selectedAddress: string;
    targetLabel: string;
    expectedSelection: readonly [keyof WizardSelections, unknown];
    expectedMode?: 'proxy' | 'pure_proxy';
    incapable?: { label: string; reason: string };
}

function pureProxyScenario(): PickerScenario {
    const selected = pureProxy('pure-alpha', ADDR_ALPHA, ADDR_MULTISIG);
    const target = pureProxy('pure-charlie', ADDR_CHARLIE, ADDR_MULTISIG);
    const entries = [selected, target];
    const proxyPlan: ProxySigningPlan = {
        kind: KIND.pure,
        feePayerAddress: ADDR_ALPHA,
        controllerAddress: ADDR_ALPHA,
        proxyFor: selected.proxyFor,
        proxyDelay: selected.delay,
        eligiblePureProxies: entries,
    };
    const props = baseProps(proxyPlan);
    props.eligiblePureProxies = entries;
    props.selections = defaultSelections({ selectedPureProxy: selected });
    return {
        sheetId: 'sign-request-pure-proxy-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedPureProxy', target],
    };
}

function multisigSignatoryScenario(): PickerScenario {
    const signatories = [ACCOUNT_ALPHA, ACCOUNT_CHARLIE];
    const props = baseProps(multisigPlan(signatories));
    props.multisigEligibleSignatories = signatories;
    props.selections = defaultSelections({ selectedSignatory: ACCOUNT_ALPHA });
    return {
        sheetId: 'sign-request-signatory-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedSignatory', ACCOUNT_CHARLIE],
    };
}

function multisigProxyScenario(): PickerScenario {
    const selected = eligible(relationship('proxy-alpha', ADDR_MULTISIG, ADDR_ALPHA), true);
    const incapable = eligible(relationship('proxy-bravo', ADDR_MULTISIG, ADDR_BRAVO, 'Staking'), false);
    const target = eligible(relationship('proxy-charlie', ADDR_MULTISIG, ADDR_CHARLIE), true);
    const proxies = [selected, incapable, target];
    const props = baseProps(multisigPlan([ACCOUNT_ALPHA], proxies));
    props.multisigEligibleSignatories = [ACCOUNT_ALPHA];
    props.multisigProxies = proxies;
    props.selections = defaultSelections({
        selectedSignatory: ACCOUNT_ALPHA,
        multisigSigningMode: 'proxy',
        selectedMultisigProxy: selected.relationship,
    });
    return {
        sheetId: 'sign-request-multisig-proxy-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedMultisigProxy', target.relationship],
        expectedMode: 'proxy',
        incapable: { label: 'Bravo', reason: INCAPABLE_REASON },
    };
}

function multisigPureProxyScenario(): PickerScenario {
    const selected = pureProxy('multisig-pure-alpha', ADDR_MULTISIG, ADDR_ALPHA);
    const target = pureProxy('multisig-pure-charlie', ADDR_MULTISIG, ADDR_CHARLIE);
    const entries = [selected, target];
    const props = baseProps(multisigPlan([ACCOUNT_ALPHA], [], entries));
    props.multisigEligibleSignatories = [ACCOUNT_ALPHA];
    props.multisigPureProxies = entries;
    props.selections = defaultSelections({
        selectedSignatory: ACCOUNT_ALPHA,
        multisigSigningMode: 'pure_proxy',
        selectedMultisigPureProxy: selected,
    });
    return {
        sheetId: 'sign-request-multisig-proxy-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedMultisigPureProxy', target],
        expectedMode: 'pure_proxy',
    };
}

function multisigDelegateScenario(): PickerScenario {
    const selected = eligible(relationship('delegate-alpha', ADDR_ALPHA, ADDR_MULTISIG), true);
    const incapable = eligible(relationship('delegate-bravo', ADDR_BRAVO, ADDR_MULTISIG, 'Staking'), false);
    const target = eligible(relationship('delegate-charlie', ADDR_CHARLIE, ADDR_MULTISIG), true);
    const delegates = [selected, incapable, target];
    const props = baseProps(multisigPlan([ACCOUNT_ALPHA], [], [], delegates));
    props.multisigEligibleSignatories = [ACCOUNT_ALPHA];
    props.multisigOwnDelegates = delegates;
    props.selections = defaultSelections({
        selectedSignatory: ACCOUNT_ALPHA,
        multisigSigningMode: 'delegate',
        selectedMultisigDelegate: selected.relationship,
    });
    return {
        sheetId: 'sign-request-multisig-delegate-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedMultisigDelegate', target.relationship],
        incapable: { label: 'Bravo', reason: INCAPABLE_REASON },
    };
}

function realDelegateScenario(): PickerScenario {
    const selected = eligible(relationship('real-delegate-alpha', ADDR_ALPHA, ADDR_MULTISIG), true);
    const incapable = eligible(relationship('real-delegate-bravo', ADDR_BRAVO, ADDR_MULTISIG, 'Staking'), false);
    const target = eligible(relationship('real-delegate-charlie', ADDR_CHARLIE, ADDR_MULTISIG), true);
    const delegates = [selected, incapable, target];
    const props = baseProps(realWithDelegatesPlan(delegates));
    props.realDelegates = delegates;
    props.selections = defaultSelections({
        realDelegateEnabled: true,
        selectedRealDelegate: selected.relationship,
    });
    return {
        sheetId: 'sign-request-real-delegate-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedRealDelegate', target.relationship],
        incapable: { label: 'Bravo', reason: INCAPABLE_REASON },
    };
}

function multisigDelegateSignatoryScenario(): PickerScenario {
    const delegate = eligible(relationship('multisig-delegate', ADDR_MULTISIG, ADDR_ALPHA), true);
    const entry: MultisigDelegateEntry = {
        multisigAddress: ADDR_MULTISIG,
        threshold: 2,
        allSignatoryAddresses: [ADDR_ALPHA, ADDR_CHARLIE],
        eligibleSignatories: [ACCOUNT_ALPHA, ACCOUNT_CHARLIE],
        proxyRelationship: delegate.relationship,
    };
    const props = baseProps(realWithDelegatesPlan([delegate], [entry]));
    props.realDelegates = [delegate];
    props.multisigEligibleSignatories = [ACCOUNT_ALPHA];
    props.selections = defaultSelections({
        realDelegateEnabled: true,
        selectedRealDelegate: delegate.relationship,
        selectedMultisigDelegateEntry: entry,
        selectedMultisigDelegateSignatory: ACCOUNT_ALPHA,
    });
    return {
        sheetId: 'sign-request-multisig-delegate-signatory-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedMultisigDelegateSignatory', ACCOUNT_CHARLIE],
    };
}

function proxiedAccountScenario(): PickerScenario {
    const selected = eligible(relationship('proxied-alpha', ADDR_MULTISIG, ADDR_ALPHA), true);
    const incapable = eligible(relationship('proxied-bravo', ADDR_MULTISIG, ADDR_BRAVO, 'Staking'), false);
    const target = eligible(relationship('proxied-charlie', ADDR_MULTISIG, ADDR_CHARLIE), true);
    const proxiedAccounts = [selected, incapable, target];
    const props = baseProps(delegateForRealsPlan(proxiedAccounts));
    props.proxiedAccounts = proxiedAccounts;
    props.selections = defaultSelections({
        delegateForRealEnabled: true,
        selectedProxiedAccount: selected.relationship,
    });
    return {
        sheetId: 'sign-request-delegate-for-real-sheet',
        props,
        selectedLabel: 'Alpha',
        selectedAddress: ADDR_ALPHA,
        targetLabel: 'Charlie',
        expectedSelection: ['selectedProxiedAccount', target.relationship],
        incapable: { label: 'Bravo', reason: INCAPABLE_REASON },
    };
}

const PICKER_SCENARIOS = [
    { name: 'pure proxy rows', make: pureProxyScenario },
    { name: 'multisig signatory rows', make: multisigSignatoryScenario },
    { name: 'multisig proxy rows', make: multisigProxyScenario },
    { name: 'multisig Pure Proxy rows', make: multisigPureProxyScenario },
    { name: 'multisig delegate rows', make: multisigDelegateScenario },
    { name: 'real delegate rows', make: realDelegateScenario },
    { name: 'multisig delegate signatory rows', make: multisigDelegateSignatoryScenario },
    { name: 'proxied account rows', make: proxiedAccountScenario },
] as const;

const INCAPABLE_SCENARIOS = PICKER_SCENARIOS.filter(({ make }) => make().incapable !== undefined);

function openPicker(scenario: PickerScenario) {
    const result = render(<StepMethod {...scenario.props} />);
    const trigger = document.querySelector<HTMLButtonElement>(`button[aria-controls="${scenario.sheetId}"]`);
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger?.getAttribute('data-surface')).toBe('control');
    expect(trigger?.classList.contains('picker-trigger')).toBe(true);
    fireEvent.click(trigger!);
    const dialog = document.getElementById(scenario.sheetId);
    expect(dialog).not.toBeNull();
    return { ...result, trigger: trigger!, dialog: dialog! };
}

function findRow(dialog: HTMLElement, label: string): HTMLElement {
    const row = Array.from(dialog.querySelectorAll<HTMLElement>('[data-list-row="true"]')).find((item) =>
        item.textContent?.includes(label),
    );
    expect(row).not.toBeUndefined();
    return row!;
}

function primaryAction(row: HTMLElement): HTMLButtonElement {
    const primary = row.querySelector<HTMLButtonElement>('.list-row__action');
    expect(primary).not.toBeNull();
    return primary!;
}

function copyAction(row: HTMLElement): HTMLButtonElement {
    const copy = row.querySelector<HTMLButtonElement>('.copy-btn');
    expect(copy).not.toBeNull();
    return copy!;
}

function expectSelection(scenario: PickerScenario): void {
    expect(scenario.props.onUpdateSelection).toHaveBeenCalledWith(...scenario.expectedSelection);
    if (scenario.expectedMode) {
        expect(scenario.props.onSetMultisigSigningMode).toHaveBeenCalledWith(scenario.expectedMode);
    }
}

describe.each(PICKER_SCENARIOS)('StepMethod $name', ({ make }) => {
    it('keeps selected state on the native primary and Copy as a non-selecting sibling', async () => {
        const scenario = make();
        const { dialog } = openPicker(scenario);
        const row = findRow(dialog, scenario.selectedLabel);
        const primary = primaryAction(row);
        const copy = copyAction(row);

        expect(row.getAttribute('data-selected')).toBe('true');
        expect(row.classList.contains('sign-picker-row')).toBe(true);
        expect(row.getAttribute('data-interactive')).toBe('false');
        expect(row.getAttribute('role')).toBeNull();
        expect(row.getAttribute('tabindex')).toBeNull();
        expect(primary.tagName).toBe('BUTTON');
        expect(primary.getAttribute('aria-pressed')).toBe('true');
        expect(primary.contains(copy)).toBe(false);
        expect(primary.querySelector('.account-info-card__label')).not.toBeNull();

        fireEvent.click(copy);
        await Promise.resolve();

        expect(clipboardWriteMock).toHaveBeenCalledWith(scenario.selectedAddress);
        expect(scenario.props.onUpdateSelection).not.toHaveBeenCalled();
        expect(document.getElementById(scenario.sheetId)).not.toBeNull();
    });

    it('selects a capable row through its native primary action', () => {
        const scenario = make();
        const { dialog } = openPicker(scenario);
        fireEvent.click(primaryAction(findRow(dialog, scenario.targetLabel)));

        expectSelection(scenario);
        expect(document.getElementById(scenario.sheetId)).toBeNull();
    });
});

describe.each(INCAPABLE_SCENARIOS)('StepMethod incapable $name', ({ make }) => {
    it('keeps the primary focusable with a stable persistent reason', () => {
        const scenario = make();
        const { dialog, rerender } = openPicker(scenario);
        const row = findRow(dialog, scenario.incapable!.label);
        const primary = primaryAction(row);
        const descriptionId = primary.getAttribute('aria-describedby');

        expect(row.getAttribute('aria-disabled')).toBeNull();
        expect(primary.getAttribute('aria-disabled')).toBe('true');
        expect(primary.disabled).toBe(false);
        primary.focus();
        expect(document.activeElement).toBe(primary);
        expect(descriptionId).not.toBeNull();
        expect(document.getElementById(descriptionId!)?.textContent).toBe(scenario.incapable!.reason);

        rerender(<StepMethod {...scenario.props} />);
        const rerenderedPrimary = primaryAction(
            findRow(document.getElementById(scenario.sheetId)!, scenario.incapable!.label),
        );
        expect(rerenderedPrimary.getAttribute('aria-describedby')).toBe(descriptionId);
        expect(document.getElementById(descriptionId!)?.textContent).toBe(scenario.incapable!.reason);
    });

    it('does not select or close from mouse or Copy', async () => {
        const scenario = make();
        const { dialog } = openPicker(scenario);
        const row = findRow(dialog, scenario.incapable!.label);
        const primary = primaryAction(row);

        fireEvent.click(primary);
        fireEvent.click(copyAction(row));
        await Promise.resolve();

        expect(scenario.props.onUpdateSelection).not.toHaveBeenCalled();
        expect(scenario.props.onSetMultisigSigningMode).not.toHaveBeenCalled();
        expect(document.getElementById(scenario.sheetId)).not.toBeNull();
    });
});

it('keeps the signatory picker closed while delegate mode disables its shared trigger', () => {
    const delegate = eligible(relationship('disabled-signatory-trigger', ADDR_ALPHA, ADDR_MULTISIG), true);
    const signatories = [ACCOUNT_ALPHA, ACCOUNT_CHARLIE];
    const props = baseProps(multisigPlan(signatories, [], [], [delegate]));
    props.multisigEligibleSignatories = signatories;
    props.multisigOwnDelegates = [delegate];
    props.selections = defaultSelections({
        selectedSignatory: ACCOUNT_ALPHA,
        multisigSigningMode: 'delegate',
        selectedMultisigDelegate: delegate.relationship,
    });

    render(<StepMethod {...props} />);
    const sheetId = 'sign-request-signatory-sheet';
    const trigger = document.querySelector<HTMLButtonElement>(`button[aria-controls="${sheetId}"]`);

    expect(trigger?.disabled).toBe(true);
    expect(trigger?.getAttribute('aria-disabled')).toBe('true');
    expect(trigger?.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(trigger!);
    expect(document.getElementById(sheetId)).toBeNull();
});
