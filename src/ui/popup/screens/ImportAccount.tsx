import { PQ_MNEMONIC_WORDS } from '../../../shared/constants';
import { isCryptoProfile, isPostQuantumProfile } from '../../../domain/subtensor-crypto/types';
import { recoveryInputPayload } from '../../lib/recovery-input';
/**
 * Popup screen: ImportAccount.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { sendMessage } from '../../lib/api';
import { walletState } from '../../lib/store';
import { navigateToAccountByAddress } from '../../lib/account-navigation';
import { Header } from '../../components/Header';
import { ErrorSheet } from '../../components/ErrorSheet';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Button, Identicon, Input, Textarea } from '../../components/ui';
import { SurfaceButton } from '../../components/SurfaceButton';
import { truncateMiddle } from '../../lib/format';
import { isHexLike, isHexSeed, isHexSr25519SecretKey } from '../../../shared/utils';
import { CheckIcon } from '../../components/icons';
import { debug, errDetail } from '../../../shared/logger';
import { CryptoTypeSelector } from '../../components/CryptoTypeSelector';
import { DEFAULT_CRYPTO_TYPE, DERIVE_ADDRESS_DEBOUNCE_MS } from '../../../shared/constants';
import type { AccountType } from '../../../shared/types';
import { CRYPTO_TYPE } from '../../../shared/types';
import { useTranslation } from '../../../i18n/useTranslation';
import { defaultSoftwareAccountLabel } from '../../lib/account-labels';
import { WORD_COUNTS } from '../../components/WordCountSelector';
import { markHomeFirstAccountTourPendingIfNeeded } from '../../tour/tourTriggers';
import { resolveUiErrorMessage } from '../../lib/error-message';
import { useIsMounted } from '../../lib/useIsMounted';
import { KEY_JSON_MAX_FILE_BYTES } from '../../../domain/key-json';

type ImportMode = 'seed' | 'json';

export function ImportAccount() {
    const { t } = useTranslation('accounts');
    const isMounted = useIsMounted();
    const [importMode, setImportMode] = useState<ImportMode>('seed');
    const [importMnemonic, setImportMnemonic] = useState('');
    const [accountName, setAccountName] = useState(() =>
        defaultSoftwareAccountLabel(walletState.value.accounts.length),
    );
    const [loading, setLoading] = useState(false);
    const [derivedAddress, setDerivedAddress] = useState<string | null>(null);
    const [deriving, setDeriving] = useState(false);
    const [deriveError, setDeriveError] = useState('');
    const [error, setError] = useState('');
    const [cryptoType, setCryptoType] = useState<AccountType>(DEFAULT_CRYPTO_TYPE);
    const [recoveryPassphrase, setRecoveryPassphrase] = useState('');
    const [jsonFileName, setJsonFileName] = useState('');
    const [encryptedJson, setEncryptedJson] = useState('');
    const [exportPassword, setExportPassword] = useState('');
    const deriveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const deriveRequestEpoch = useRef(0);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const fileSelectionEpoch = useRef(0);
    const importModeRef = useRef<ImportMode>(importMode);

    const trimmed = importMnemonic.trim();
    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    const validWordCount = isPostQuantumProfile(cryptoType)
        ? wordCount === PQ_MNEMONIC_WORDS
        : (WORD_COUNTS as readonly number[]).includes(wordCount);
    const isExpandedHex = isHexSr25519SecretKey(trimmed);
    const validInput =
        (isCryptoProfile(cryptoType) && trimmed.startsWith('{')) ||
        validWordCount ||
        isHexSeed(trimmed) ||
        (isExpandedHex && cryptoType === CRYPTO_TYPE.sr25519);
    const isDuplicate = derivedAddress ? walletState.value.accounts.some((a) => a.address === derivedAddress) : false;
    const canImport = !!derivedAddress && !isDuplicate && !loading;
    const canImportJson = !!encryptedJson && !!exportPassword && !loading;

    const resetJsonInput = () => {
        setJsonFileName('');
        setEncryptedJson('');
        setExportPassword('');
        setError('');
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const clearJsonInput = () => {
        fileSelectionEpoch.current += 1;
        resetJsonInput();
    };

    const handleImportModeChange = (nextMode: ImportMode) => {
        if (nextMode === importMode) return;
        importModeRef.current = nextMode;
        clearJsonInput();
        setImportMode(nextMode);
    };

    useEffect(() => {
        if (deriveTimer.current) clearTimeout(deriveTimer.current);
        deriveRequestEpoch.current += 1;
        if (importMode !== 'seed' || !validInput) {
            setDerivedAddress(null);
            setDeriving(false);
            setDeriveError('');
            return;
        }
        setDeriving(true);
        setDerivedAddress(null);
        setDeriveError('');
        const requestEpoch = deriveRequestEpoch.current;
        deriveTimer.current = setTimeout(async () => {
            try {
                const { address } = await sendMessage('derive_address', {
                    ...recoveryInputPayload(importMnemonic, cryptoType, recoveryPassphrase),
                    cryptoType,
                });
                if (requestEpoch !== deriveRequestEpoch.current) return;
                setDerivedAddress(address);
                setDeriveError('');
            } catch (err) {
                debug('[ImportAccount]', 'derive address failed', errDetail(err));
                if (requestEpoch !== deriveRequestEpoch.current) return;
                setDerivedAddress(null);
                setDeriveError(resolveUiErrorMessage(err));
            } finally {
                if (requestEpoch !== deriveRequestEpoch.current) return;
                setDeriving(false);
            }
        }, DERIVE_ADDRESS_DEBOUNCE_MS);
        return () => {
            if (deriveTimer.current) clearTimeout(deriveTimer.current);
        };
    }, [importMnemonic, cryptoType, importMode, recoveryPassphrase]);

    const handleImport = async () => {
        if (!importMnemonic.trim()) return;
        setLoading(true);
        try {
            const previousAccountCount = walletState.value.accounts.length;
            const label = accountName.trim() || defaultSoftwareAccountLabel(walletState.value.accounts.length);
            const state = await sendMessage('add_account_import', {
                ...recoveryInputPayload(importMnemonic, cryptoType, recoveryPassphrase),
                label,
                cryptoType,
            });
            walletState.value = state;
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);
            if (isMounted()) navigateToAccountByAddress(state.accounts, derivedAddress);
        } catch (err) {
            debug('[ImportAccount]', 'import account failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    const handlePickJsonFile = () => {
        if (!loading) fileInputRef.current?.click();
    };

    const handleJsonFileSelected = async (event: Event) => {
        const target = event.target as HTMLInputElement;
        const file = target.files?.[0];
        const selectionEpoch = ++fileSelectionEpoch.current;
        target.value = '';
        if (!file || loading || importModeRef.current !== 'json') return;

        resetJsonInput();
        const isCurrentJsonSelection = () =>
            selectionEpoch === fileSelectionEpoch.current && importModeRef.current === 'json';

        if (file.size > KEY_JSON_MAX_FILE_BYTES) {
            if (!isCurrentJsonSelection()) return;
            setError(resolveUiErrorMessage(new Error('accounts:jsonImport.fileTooLarge')));
            return;
        }

        try {
            const json = await file.text();
            if (!isCurrentJsonSelection()) return;
            setJsonFileName(file.name);
            setEncryptedJson(json);
            setExportPassword('');
        } catch {
            debug('[ImportAccount]', 'key JSON file read failed', 'file_read_failed');
            if (!isCurrentJsonSelection()) return;
            setError(resolveUiErrorMessage(new Error('accounts:jsonImport.fileReadFailed')));
        }
    };

    const handleJsonImport = async () => {
        if (!encryptedJson || !exportPassword) return;
        setLoading(true);
        setError('');
        try {
            const previousAccountCount = walletState.value.accounts.length;
            const label = accountName.trim() || defaultSoftwareAccountLabel(walletState.value.accounts.length);
            const { state, importedAddress } = await sendMessage('import_key_json', {
                encryptedJson,
                password: exportPassword,
                label,
            });
            walletState.value = state;
            markHomeFirstAccountTourPendingIfNeeded(previousAccountCount, state.accounts);
            clearJsonInput();
            if (isMounted()) navigateToAccountByAddress(state.accounts, importedAddress);
        } catch (err) {
            debug('[ImportAccount]', 'key JSON account import failed', 'import_failed');
            setError(resolveUiErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('import.title')} />
            <div class="screen-content">
                <SegmentedControl
                    ariaLabel={t('jsonImport.methodLabel')}
                    disabled={loading}
                    onChange={handleImportModeChange}
                    options={[
                        { value: 'seed', label: t('jsonImport.modeSeed') },
                        { value: 'json', label: t('jsonImport.modeJson') },
                    ]}
                    value={importMode}
                />

                {importMode === 'seed' && derivedAddress && !isDuplicate && (
                    <div class="u-row-center u-gap-3 u-p-3 u-r-md derived-address-card">
                        <Identicon address={derivedAddress} size={32} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="option-title derived-address-card__title">{t('import.walletAddress')}</div>
                            <div class="account-address u-role-address u-color-2 u-break-all">
                                {truncateMiddle(derivedAddress, 12, 10)}
                            </div>
                        </div>
                        <CheckIcon size={16} color="var(--success)" strokeWidth={2} />
                    </div>
                )}
                {importMode === 'seed' ? (
                    <>
                        {deriving && (
                            <div class="u-text-xs u-color-3 u-text-center u-py-2 u-px-3">{t('import.deriving')}</div>
                        )}

                        <CryptoTypeSelector value={cryptoType} onChange={setCryptoType} />
                        {isCryptoProfile(cryptoType) && (
                            <Input
                                label={t('recovery.passphrase')}
                                type="password"
                                value={recoveryPassphrase}
                                onInput={(event) => setRecoveryPassphrase((event.target as HTMLInputElement).value)}
                            />
                        )}

                        <Textarea
                            label={t('import.seedInputLabel')}
                            placeholder={
                                isCryptoProfile(cryptoType)
                                    ? t('recovery.inputHint')
                                    : cryptoType === CRYPTO_TYPE.ed25519
                                      ? t('import.seedPlaceholderEd25519')
                                      : t('import.seedPlaceholderSr25519')
                            }
                            value={importMnemonic}
                            onInput={(e) => setImportMnemonic((e.target as HTMLTextAreaElement).value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    if (canImport) handleImport();
                                }
                            }}
                            error={
                                isExpandedHex && cryptoType === CRYPTO_TYPE.ed25519
                                    ? t('import.expandedHexEd25519Error')
                                    : isDuplicate
                                      ? t('import.alreadyExists')
                                      : deriveError
                                        ? deriveError
                                        : importMnemonic && !validInput
                                          ? isHexLike(trimmed)
                                              ? cryptoType === CRYPTO_TYPE.ed25519
                                                  ? t('import.hexInvalidEd25519')
                                                  : t('import.hexInvalidSr25519')
                                              : t('import.wordCount', { count: wordCount })
                                          : undefined
                            }
                        />
                    </>
                ) : (
                    <>
                        <SurfaceButton
                            surface="control"
                            disabled={loading}
                            onClick={handlePickJsonFile}
                            class="u-flex u-flex-col u-items-center u-justify-center u-gap-2 u-r-md u-cursor-pointer u-text-center u-p-4 u-w-full"
                            style={{
                                minHeight: 140,
                            }}
                        >
                            <div class="account-label">{t('jsonImport.selectFile')}</div>
                            <div class="option-desc">{t('jsonImport.selectFileDesc')}</div>
                        </SurfaceButton>

                        {jsonFileName && (
                            <div class="u-text-sm u-color-2 truncate" title={jsonFileName}>
                                {t('jsonImport.selectedFile', { name: jsonFileName })}
                            </div>
                        )}

                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".json"
                            style={{ display: 'none' }}
                            disabled={loading}
                            onChange={handleJsonFileSelected}
                        />

                        <Input
                            label={t('jsonImport.passwordLabel')}
                            placeholder={t('jsonImport.passwordPlaceholder')}
                            type="password"
                            value={exportPassword}
                            disabled={loading}
                            onInput={(e) => setExportPassword((e.target as HTMLInputElement).value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && canImportJson) handleJsonImport();
                            }}
                        />
                    </>
                )}

                <Input
                    label={t('generate.nameLabel')}
                    placeholder={t('import.accountNamePlaceholder')}
                    value={accountName}
                    disabled={importMode === 'json' && loading}
                    onInput={(e) => setAccountName((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && (importMode === 'seed' ? canImport : canImportJson)) {
                            if (importMode === 'seed') handleImport();
                            else handleJsonImport();
                        }
                    }}
                />
            </div>
            <div class="screen-footer">
                <Button
                    variant="primary"
                    fullWidth
                    disabled={importMode === 'seed' ? !canImport : !canImportJson}
                    onClick={importMode === 'seed' ? handleImport : handleJsonImport}
                >
                    {loading
                        ? importMode === 'seed'
                            ? t('import.importing')
                            : t('jsonImport.importing')
                        : importMode === 'seed'
                          ? t('import.importButton')
                          : t('jsonImport.importButton')}
                </Button>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
