/**
 * Shared ledger connect/onboard screen state: step transitions, scroll, rename.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { LEDGER_ERROR, type LedgerErrorCode } from '../../../shared/ledger-errors';

type LedgerStep = 'setup' | 'accounts';

export function useLedgerScreenState(
    accountsLength: number,
    devicesLength: number,
    errorCode: LedgerErrorCode | null,
    resetFlow: () => void,
) {
    const [ledgerStep, setLedgerStep] = useState<LedgerStep>('setup');
    const scrollRef = useRef<HTMLDivElement>(null);
    const prevAccountsLenRef = useRef(accountsLength);

    useEffect(() => {
        if (accountsLength > 0 && ledgerStep === 'setup') {
            setLedgerStep('accounts');
        }
    }, [accountsLength, ledgerStep]);

    useEffect(() => {
        if (ledgerStep !== 'accounts') return;
        if (
            devicesLength === 0 ||
            errorCode === LEDGER_ERROR.DISCONNECTED ||
            errorCode === LEDGER_ERROR.APP_NOT_OPEN ||
            errorCode === LEDGER_ERROR.LOCKED
        ) {
            resetFlow();
            setLedgerStep('setup');
        }
    }, [ledgerStep, devicesLength, errorCode, resetFlow]);

    useEffect(() => {
        if (accountsLength > prevAccountsLenRef.current && scrollRef.current) {
            scrollRef.current.scrollTo({
                top: scrollRef.current.scrollHeight,
                behavior: 'smooth',
            });
        }
        prevAccountsLenRef.current = accountsLength;
    }, [accountsLength]);

    const handleBackFromAccounts = () => {
        resetFlow();
        setLedgerStep('setup');
    };

    return { ledgerStep, scrollRef, handleBackFromAccounts };
}

export function useLedgerRename(renameAccount: (address: string, label: string) => void) {
    const [editingName, setEditingName] = useState<string | null>(null);
    const [editValue, setEditValue] = useState('');

    const startRename = (address: string, currentLabel: string, e: Event) => {
        e.stopPropagation();
        setEditingName(address);
        setEditValue(currentLabel);
    };

    const saveRename = () => {
        const addr = editingName;
        if (!addr) return;
        setEditingName(null);
        const trimmed = editValue.trim();
        if (trimmed) renameAccount(addr, trimmed);
    };

    return {
        editingName,
        editValue,
        setEditValue,
        startRename,
        saveRename,
        cancelRename: () => setEditingName(null),
    };
}
