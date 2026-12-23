// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../../../i18n';
import { KIND, type VaultAccountPublicInfo } from '../../../../../shared/types';
import type { ProxySigningPlan } from '../../../../../domain/proxy-signing-plan';
import type { WizardSelections } from '../types';

beforeAll(async () => {
    await initLanguage();
});

import { SigningSummaryCards } from '../SigningSummaryCards';

afterEach(cleanup);

const ACCOUNT_A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ACCOUNT_B = '5FHneW46xGXgs5mUiveU4sbTyGBzmst7cx3nXU9BkXRDg5qH';
const ACCOUNTS: VaultAccountPublicInfo[] = [
    {
        id: 'multisig-account',
        label: 'Multisig account',
        address: ACCOUNT_A,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.watch_only },
    },
    {
        id: 'signatory-account',
        label: 'Signatory account',
        address: ACCOUNT_B,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    },
];

const EMPTY_SELECTIONS: WizardSelections = {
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
};

describe('SigningSummaryCards', () => {
    it('renders multisig signatory summary with execute-via and signing-as roles', () => {
        const plan: ProxySigningPlan = {
            kind: KIND.multisig,
            feePayerAddress: ACCOUNT_A,
            multisigAddress: ACCOUNT_A,
            signatoryAddress: ACCOUNT_B,
            threshold: 2,
            allSignatories: [ACCOUNT_B],
            eligibleSignatories: [{ address: ACCOUNT_B, name: 'Roman' } as any],
            proxies: [],
            pureProxies: [],
            ownDelegates: [],
            bestOwnDelegate: null,
        };
        const selections: WizardSelections = {
            ...EMPTY_SELECTIONS,
            selectedSignatory: { address: ACCOUNT_B, name: 'Roman' } as any,
        };

        const { container } = render(
            <SigningSummaryCards
                proxyPlan={plan}
                selections={selections}
                accounts={ACCOUNTS}
                signingAddress={ACCOUNT_A}
                signatoryBalanceRao="1"
                controllerBalanceRao={null}
                multisigBalanceRao="2"
            />,
        );

        expect(screen.getByText('Execute via')).toBeDefined();
        expect(screen.getByText('Signing as')).toBeDefined();
        const surfaces = container.querySelectorAll('[data-surface="control"]');
        expect(surfaces).toHaveLength(2);
        expect(surfaces[0]?.textContent).toContain('Multisig account');
        expect(surfaces[1]?.textContent).toContain('Signatory account');
        expect(container.querySelectorAll('.card-role-label')).toHaveLength(2);
    });

    it('names the grant that was chosen for a pure proxy a multisig controls, not the first one', () => {
        const grant = (proxyType: string, delay: number) => ({ realAddress: ACCOUNT_A, proxyType, delay });
        const plan: ProxySigningPlan = {
            kind: 'pure_via_multisig',
            feePayerAddress: ACCOUNT_B,
            pureProxyAddress: ACCOUNT_A,
            proxyFor: grant('Any', 0),
            multisigAddress: ACCOUNT_A,
            signatoryAddress: ACCOUNT_B,
            threshold: 2,
            allSignatories: [ACCOUNT_B],
            eligibleSignatories: [],
            eligiblePureProxies: [],
        };
        const { container } = render(
            <SigningSummaryCards
                proxyPlan={plan}
                selections={{ ...EMPTY_SELECTIONS, selectedPureProxy: { proxyFor: grant('Staking', 7) } as any }}
                accounts={ACCOUNTS}
                signingAddress={ACCOUNT_A}
                signatoryBalanceRao={null}
                controllerBalanceRao={null}
            />,
        );
        expect(container.textContent).toContain('Staking');
        expect(container.textContent).not.toContain('Any');
    });
});
