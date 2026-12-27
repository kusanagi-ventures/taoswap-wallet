/**
 * Unit tests for the second signature of a stake, that of the transaction which carries it.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../../../i18n';
import { KIND } from '../../../../../shared/types';
import { makePopupState } from '../../../../../test-helpers/popup-state';
import { screenStack } from '../../../../lib/navigate';
import { walletState } from '../../../../lib/store';
import { StakeRelaySignStep } from '../StakeRelaySignStep';

const { wizard } = vi.hoisted(() => ({ wizard: { current: {} as object } }));
vi.mock('../StakeWizardContext', () => ({ useStakeWizard: () => wizard.current }));

beforeAll(async () => void (await initLanguage()));
afterEach(cleanup);

it.each([
    ['waiting_user', false, true],
    ['waiting_user', true, false],
    ['submitting', false, false],
    ['in_block', false, false],
    ['error', true, true],
] as const)('is given up until the device is asked, or once it fails: %s, asked %s', (phase, isAsked, canLeave) => {
    const wrapperAccount = {
        id: 'ledger',
        label: 'Ledger',
        address: '5G',
        createdAt: '',
        signer: { kind: KIND.ledger },
    };
    wizard.current = {
        state: { activeOperationId: 'op', relaySignStarted: isAsked },
        data: {},
        derived: { wrapperTitle: 'Sign', isWrapperLedger: true, wizardSteps: [], wizardIndex: 0, wrapperAccount },
        submit: {},
        accounts: [wrapperAccount],
        txOperation: { operationId: 'op', kind: 'stake', signerKind: 'ledger', phase, createdAt: 0, updatedAt: 0 },
        deviceError: '',
        errorCode: null,
        showQrFlow: false,
    };
    walletState.value = makePopupState();
    screenStack.value = ['home', 'swap'];
    render(<StakeRelaySignStep />);
    expect(screen.queryByLabelText('Go back') !== null).toBe(canLeave);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Back' }).disabled).toBe(!canLeave);
});
