/**
 * Popup screen: Settings - Developer.
 */
import { useState } from 'preact/hooks';
import { walletState, updateState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { push } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { ChevronRightIcon, CheckIcon } from '../../components/icons';
import { AlertSheet } from '../../components/AlertSheet';
import { DEFAULT_NETWORK, endpointRequiresDevMode } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton } from '../../components/SurfaceButton';
import { ToggleSwitch } from '../../components/ToggleSwitch';
const AUTO_DISABLE_OPTIONS = [1, 2, 4, 8, 0] as const;

function DevToggleRow({
    label,
    descOn,
    descOff,
    checked,
    onToggle,
}: {
    label: string;
    descOn: string;
    descOff: string;
    checked: boolean;
    onToggle: () => void;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            data-surface="control"
            data-interactive="true"
            onClick={onToggle}
            class="dev-surface-card dev-surface-card--interactive u-flex u-items-center u-justify-between u-p-3 u-r-md u-cursor-pointer"
        >
            <div class="u-flex-1 u-min-w-0">
                <div class="account-label">{label}</div>
                <div class="option-desc">{checked ? descOn : descOff}</div>
            </div>
            <ToggleSwitch checked={checked} />
        </button>
    );
}

export function SettingsDeveloper() {
    const { t } = useTranslation('settings');
    const state = walletState.value;
    const devMode = state.developerMode;
    const devAutoH = state.devModeAutoDisableHours;
    const verbose = state.verboseLogging;
    const networkNeedsDevMode = endpointRequiresDevMode(state.network.rpcEndpoint);

    const formatAutoDisable = (h: number): string => (h === 0 ? t('common:off') : `${h}h`);

    const FEATURES = [
        { label: t('developer.customRpc'), desc: t('developer.customRpcDesc') },
        { label: t('developer.unencrypted'), desc: t('developer.unencryptedDesc') },
        { label: t('developer.verboseLogging'), desc: t('developer.verboseLoggingDesc') },
        { label: t('developer.approvalDebug'), desc: t('developer.approvalDebugDesc') },
        { label: t('developer.watchOnlyDapp'), desc: t('developer.watchOnlyDappDesc') },
    ];

    const [showEnableSheet, setShowEnableSheet] = useState(false);
    const [showDisableSheet, setShowDisableSheet] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const handleToggle = () => {
        if (devMode) {
            if (networkNeedsDevMode) {
                setShowDisableSheet(true);
            } else {
                void toggleDevMode(false);
            }
        } else {
            setShowEnableSheet(true);
        }
    };

    const toggleDevMode = async (enabled: boolean) => {
        setLoading(true);
        try {
            const newState = await sendMessage('update_developer_mode', { enabled });
            updateState(newState);
        } catch (err) {
            debug('[SettingsDeveloper]', 'toggle developer mode failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setLoading(false);
            setShowEnableSheet(false);
            setShowDisableSheet(false);
        }
    };

    const handleAutoDisableChange = async (hours: number) => {
        try {
            const newState = await sendMessage('update_developer_mode', { enabled: true, autoDisableHours: hours });
            updateState(newState);
        } catch (err) {
            debug('[SettingsDeveloper]', 'update auto-disable hours failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleVerboseToggle = async () => {
        try {
            const newState = await sendMessage('update_verbose_logging', { enabled: !verbose });
            updateState(newState);
        } catch (err) {
            debug('[SettingsDeveloper]', 'update verbose logging failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const handleTxCountdownToggle = async () => {
        try {
            const newState = await sendMessage('update_show_tx_countdown', { enabled: !state.showTxCountdown });
            updateState(newState);
        } catch (err) {
            debug('[SettingsDeveloper]', 'update tx countdown toggle failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    const openExplorer = async () => {
        try {
            const { openOperationDetailsTab } = await import('../../lib/operation-details-tab');
            await openOperationDetailsTab({
                variant: 'explorer',
                txHash: '',
                blockHash: '',
                genesisHash: state.network.genesisHash,
                rpcEndpoint: state.network.rpcEndpoint,
            });
        } catch (err) {
            debug('[SettingsDeveloper]', 'open block explorer failed', errDetail(err));
            setError((err as Error).message);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('developer.title')} />
            <div class="screen-content">
                {/* Toggle */}
                <button
                    type="button"
                    role="switch"
                    aria-checked={devMode}
                    data-surface="control"
                    data-interactive="true"
                    onClick={handleToggle}
                    class="dev-surface-card dev-surface-card--interactive u-flex u-items-center u-justify-between u-p-3 u-r-md u-cursor-pointer"
                >
                    <div class="u-flex-1 u-min-w-0">
                        <div class="account-label">{devMode ? t('developer.enabled') : t('developer.disabled')}</div>
                        <div class="option-desc">
                            {devMode ? t('developer.descEnabled') : t('developer.descDisabled')}
                        </div>
                    </div>
                    <ToggleSwitch checked={devMode} />
                </button>

                {/* Auto-disable (visible when enabled) */}
                {devMode && (
                    <div class="dev-surface-card u-p-3 u-r-md">
                        <div class="u-text-xs u-color-3 u-mb-2">{t('developer.autoDisableLabel')}</div>
                        <div class="dev-auto-options u-flex u-flex-wrap">
                            {AUTO_DISABLE_OPTIONS.map((h) => {
                                const active = devAutoH === h;
                                return (
                                    <button
                                        key={h}
                                        class={`dev-auto-option u-role-medium u-text-xs u-r-pill u-cursor-pointer${active ? ' dev-auto-option--active' : ''}`}
                                        onClick={() => {
                                            void handleAutoDisableChange(h);
                                        }}
                                    >
                                        {formatAutoDisable(h)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {devMode && (
                    <ListRowButton onClick={() => push('dev-custom-extrinsic')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('developer.customExtrinsic')}</div>
                            <div class="option-desc">{t('developer.customExtrinsicDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                )}
                {devMode && (
                    <ListRowButton onClick={() => push('dev-accounts')}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('developer.devAccounts')}</div>
                            <div class="option-desc">{t('developer.devAccountsDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                )}
                {devMode && (
                    <ListRowButton onClick={() => void openExplorer()}>
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('developer.blockExplorer')}</div>
                            <div class="option-desc">{t('developer.blockExplorerDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                )}
                {devMode && (
                    <DevToggleRow
                        label={t('developer.verboseLabel')}
                        descOn={t('developer.verboseDescOn')}
                        descOff={t('developer.verboseDescOff')}
                        checked={verbose}
                        onToggle={() => {
                            void handleVerboseToggle();
                        }}
                    />
                )}
                {devMode && (
                    <DevToggleRow
                        label={t('developer.txCountdownLabel')}
                        descOn={t('developer.txCountdownDescOn')}
                        descOff={t('developer.txCountdownDescOff')}
                        checked={state.showTxCountdown}
                        onToggle={() => {
                            void handleTxCountdownToggle();
                        }}
                    />
                )}
                {!devMode && (
                    <div class="u-mt-3">
                        <div class="u-text-xs u-color-3 u-mb-2">{t('developer.featuresTitle')}</div>
                        <div class="u-flex-col u-gap-2">
                            {[
                                { label: t('developer.customExtrinsic'), desc: t('developer.customExtrinsicDesc') },
                                { label: t('developer.devAccounts'), desc: t('developer.devAccountsDesc') },
                            ].map((f, i) => (
                                <div key={i} class="dev-surface-card u-flex u-items-start u-gap-2 u-py-2 u-px-3 u-r-md">
                                    <CheckIcon
                                        size={14}
                                        color="var(--success)"
                                        strokeWidth={2}
                                        class="u-flex-shrink-0 u-mt-1"
                                    />
                                    <div>
                                        <div class="account-label">{f.label}</div>
                                        <div class="option-desc">{f.desc}</div>
                                    </div>
                                </div>
                            ))}
                            {FEATURES.map((f, i) => (
                                <div key={i} class="dev-surface-card u-flex u-items-start u-gap-2 u-py-2 u-px-3 u-r-md">
                                    <CheckIcon
                                        size={14}
                                        color="var(--success)"
                                        strokeWidth={2}
                                        class="u-flex-shrink-0 u-mt-1"
                                    />
                                    <div>
                                        <div class="account-label">{f.label}</div>
                                        <div class="option-desc">{f.desc}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            <AlertSheet
                open={showEnableSheet}
                onClose={() => setShowEnableSheet(false)}
                tone="warning"
                title={t('developer.enableTitle')}
                description={t('developer.enableDesc', { autoDisable: formatAutoDisable(devAutoH) })}
                actions={[
                    {
                        label: loading ? t('developer.enableButtonLoading') : t('developer.enableButton'),
                        variant: 'primary',
                        onClick: () => {
                            void toggleDevMode(true);
                        },
                    },
                    { label: t('common:cancel'), variant: 'ghost-danger', onClick: () => setShowEnableSheet(false) },
                ]}
            />
            <AlertSheet
                open={showDisableSheet}
                onClose={() => setShowDisableSheet(false)}
                tone="warning"
                title={t('developer.disableTitle')}
                description={t('developer.disableDesc', { networkName: DEFAULT_NETWORK.name })}
                actions={[
                    {
                        label: loading
                            ? t('developer.disableButtonLoading')
                            : t('developer.disableButton', { networkName: DEFAULT_NETWORK.name }),
                        variant: 'primary',
                        onClick: () => {
                            void toggleDevMode(false);
                        },
                    },
                    {
                        label: t('developer.keepButton'),
                        variant: 'ghost-danger',
                        onClick: () => setShowDisableSheet(false),
                    },
                ]}
            />
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
