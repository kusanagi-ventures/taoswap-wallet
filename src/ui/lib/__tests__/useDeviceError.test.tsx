/**
 * Unit tests for useDeviceError hook.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { i18n } from '../../../i18n';
import ruTx from '../../../i18n/locales/ru/tx.json';
import { MULTISIG_FUNDING_ERROR_MESSAGES } from '../../../shared/tx-messages';
import { useDeviceError } from '../useDeviceError';

import enStaking from '../../../i18n/locales/en/staking.json';
import esStaking from '../../../i18n/locales/es/staking.json';
import frStaking from '../../../i18n/locales/fr/staking.json';
import jaStaking from '../../../i18n/locales/ja/staking.json';
import koStaking from '../../../i18n/locales/ko/staking.json';
import ptBRStaking from '../../../i18n/locales/pt-BR/staking.json';
import ruStaking from '../../../i18n/locales/ru/staking.json';
import zhStaking from '../../../i18n/locales/zh/staking.json';

const stakingLocales: Record<string, Record<string, string>> = {
    en: enStaking,
    es: esStaking,
    fr: frStaking,
    ja: jaStaking,
    ko: koStaking,
    'pt-BR': ptBRStaking,
    ru: ruStaking,
    zh: zhStaking,
};

function Harness({ transferError, ledger = true }: { transferError?: string | Error; ledger?: boolean } = {}) {
    const { error, errorCode, setDeviceError, clearDeviceError, clearDeviceCode } = useDeviceError();
    return (
        <div>
            <button onClick={() => setDeviceError(transferError, ledger)}>set-transfer-error</button>
            <span data-testid="error">{error}</span>
            <span data-testid="code">{errorCode ?? 'null'}</span>
            <button onClick={() => setDeviceError('some error', false)}>set-non-ledger</button>
            <button onClick={() => setDeviceError('some error', true)}>set-ledger-unknown</button>
            <button
                onClick={() =>
                    setDeviceError(Object.assign(new Error('timeout'), { code: 'LEDGER_DEVICE_BUSY' }), true)
                }
            >
                set-ledger-busy
            </button>
            <button onClick={() => setDeviceError('Transaction failed on-chain: Module error', true)}>
                set-chain-error
            </button>
            <button onClick={() => setDeviceError(MULTISIG_FUNDING_ERROR_MESSAGES.insufficientFeeAndDeposit, true)}>
                set-ledger-funding-error
            </button>
            <button onClick={() => setDeviceError(42, false)}>set-unknown-type</button>
            <button
                onClick={() =>
                    setDeviceError(
                        Object.assign(new Error('Passkey unlock failed.'), {
                            i18nKey: 'auth:passkey.unlockFailed',
                        }),
                        false,
                    )
                }
            >
                set-i18n-error
            </button>
            <button onClick={() => clearDeviceError()}>clear-all</button>
            <button onClick={() => clearDeviceCode()}>clear-code</button>
        </div>
    );
}

afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('en');
});

describe('useDeviceError', () => {
    it.each([false, true])('translates Error.message keys with ledger=%s', (ledger) => {
        for (const key of ['send:insufficientFee', 'send:insufficientBalance', 'accounts:messageAuthority.changed']) {
            const view = render(<Harness transferError={new Error(key)} ledger={ledger} />);
            fireEvent.click(screen.getByText('set-transfer-error'));
            expect(screen.getByTestId('error').textContent).toBe(i18n.t(key));
            expect(screen.getByTestId('error').textContent).not.toBe(key);
            expect(screen.getByTestId('code').textContent).toBe('null');
            view.unmount();
        }
    });

    it('keeps an explicit i18nKey ahead of a translated Error.message', () => {
        render(
            <Harness
                transferError={Object.assign(new Error('send:insufficientFee'), {
                    i18nKey: 'auth:passkey.unlockFailed',
                })}
            />,
        );
        fireEvent.click(screen.getByText('set-transfer-error'));
        expect(screen.getByTestId('error').textContent).toBe('Passkey unlock failed.');
    });
    it('initialises with empty error and null code', () => {
        render(<Harness />);
        expect(screen.getByTestId('error').textContent).toBe('');
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('sets error without code for non-Ledger signer', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-non-ledger'));
        expect(screen.getByTestId('error').textContent).toBe('some error');
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('classifies Ledger error and translates message via mapLedgerError', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-ledger-busy'));
        expect(screen.getByTestId('error').textContent).toBe(
            'Ledger is busy with another request. Wait a second and try again.',
        );
        expect(screen.getByTestId('code').textContent).toBe('LEDGER_DEVICE_BUSY');
    });

    it('classifies unknown Ledger error for plain string', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-ledger-unknown'));
        expect(screen.getByTestId('error').textContent).toBe('some error');
        expect(screen.getByTestId('code').textContent).toBe('LEDGER_UNKNOWN');
    });

    it('does NOT classify chain errors as Ledger errors', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-chain-error'));
        expect(screen.getByTestId('error').textContent).toBe('Transaction failed on-chain: Module error');
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('localizes a funding key without classifying it as a Ledger error', async () => {
        i18n.addResourceBundle('ru', 'tx', ruTx, true, true);
        await i18n.changeLanguage('ru');
        render(<Harness />);
        fireEvent.click(screen.getByText('set-ledger-funding-error'));
        expect(screen.getByTestId('error').textContent).toBe(
            'Недостаточно средств для оплаты комиссии сети и депозита Multisig.',
        );
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('handles non-string non-Error input via String()', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-unknown-type'));
        expect(screen.getByTestId('error').textContent).toBe('42');
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('clearDeviceError resets both error and code', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-ledger-busy'));
        expect(screen.getByTestId('code').textContent).toBe('LEDGER_DEVICE_BUSY');
        fireEvent.click(screen.getByText('clear-all'));
        expect(screen.getByTestId('error').textContent).toBe('');
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('clearDeviceCode clears only code, preserves error', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-ledger-busy'));
        expect(screen.getByTestId('error').textContent).toBe(
            'Ledger is busy with another request. Wait a second and try again.',
        );
        fireEvent.click(screen.getByText('clear-code'));
        expect(screen.getByTestId('error').textContent).toBe(
            'Ledger is busy with another request. Wait a second and try again.',
        );
        expect(screen.getByTestId('code').textContent).toBe('null');
    });

    it('translates error using i18nKey when present on error object', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('set-i18n-error'));
        expect(screen.getByTestId('error').textContent).toBe('Passkey unlock failed.');
        expect(screen.getByTestId('code').textContent).toBe('null');
    });
});

describe('Transfer Stake error translations', () => {
    const keys = [
        'transferDisallowed',
        'transferSubtokenDisabled',
        'transferAmountTooLow',
        'transferRootStakeLocked',
        'transferStakeUnavailable',
        'transferAccountRejectsLockedAlpha',
        'transferLockHotkeyMismatch',
        'transferVerificationUnknown',
    ];
    const english = [
        'Stake transfers are disabled on the source or destination subnet.',
        'The source or destination subnet is not accepting stake transfers.',
        'The transfer amount is below the network minimum.',
        'Root stake is still in its required holding period.',
        'Stake is unavailable because it is locked or reserved for miner collateral.',
        'The destination account does not accept locked alpha.',
        'The destination account has a lock assigned to a different validator.',
        'The stake transfer result could not be verified. Check the transaction before sending again.',
    ];
    for (const [language, resource] of Object.entries(stakingLocales)) {
        it('translates the neutral unverified title in ' + language, async () => {
            const title = resource.transferUnverifiedTitle;
            expect(title).toBeTruthy();
            if (language === 'en') expect(title).toBe('Transaction result unverified');
            else expect(title).not.toBe('Transaction result unverified');
            i18n.addResourceBundle(language, 'staking', resource, true, true);
            await i18n.changeLanguage(language);
            expect(i18n.t('staking:transferUnverifiedTitle')).toBe(title);
        });
        it.each(keys)('renders ' + language + ' %s through the existing error hook', async (key) => {
            const expected = resource['error.' + key];
            expect(expected).toBeTruthy();
            if (language === 'en') expect(expected).toBe(english[keys.indexOf(key)]);
            else expect(expected).not.toBe(english[keys.indexOf(key)]);
            i18n.addResourceBundle(language, 'staking', resource, true, true);
            await i18n.changeLanguage(language);
            render(<Harness transferError={'staking:error.' + key} />);
            fireEvent.click(screen.getByText('set-transfer-error'));
            expect(screen.getByTestId('error').textContent).toBe(expected);
            expect(screen.getByTestId('code').textContent).toBe('null');
        });
    }
});
