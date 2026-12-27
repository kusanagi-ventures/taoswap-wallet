/**
 * Root React tree for the popup.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
    currentScreen,
    homeVisits,
    isRootScreen,
    replace,
    replaceStack,
    switchTab,
    type ScreenName,
} from '../lib/navigate';
import { openedLocked, walletState, updateState } from '../lib/store';
import { useSplitView } from '../lib/ui-mode';
import { sendMessage } from '../lib/api';
import { pollWhileVisible } from '../lib/poll-while-visible';
import { consumePendingReturnRoute, subscribeToPendingReturnRoute } from './lib/pendingReturnRoute';
import { EXTERNAL_ROUTE_GUARD_BYPASS_SCREENS, resolveExternalRouteStack } from './lib/externalRouteStack';
import { clearOnboarding } from './lib/onboardingFlow';
import { debug, errDetail, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import {
    endpointRequiresDevMode,
    getNetworkDisplayName,
    DEFAULT_NETWORK,
    STATE_OPEN_RETRY_MS,
    STATE_POLL_FALLBACK_MS,
} from '../../shared/constants';
import { subscribeToStateUpdates } from '../lib/state-subscription';
import { useActivityHeartbeat } from '../lib/useActivityHeartbeat';
import { AlertSheet } from '../components/AlertSheet';
import { NavBar } from '../components/NavBar';
import { ScreenTransition } from '../components/ScreenTransition';

import { Welcome } from './screens/Welcome';
import { CreatePassword } from './screens/CreatePassword';
import { CreateSeed } from './screens/CreateSeed';
import { VerifySeed } from './screens/VerifySeed';
import { ImportSeed } from './screens/ImportSeed';
import { OnboardLedger } from './screens/OnboardLedger';
import { OnboardVault } from './screens/OnboardVault';
import { Unlock } from './screens/Unlock';
import { ForgotPassword } from './screens/ForgotPassword';
import { RestoreBackup } from './screens/RestoreBackup';
import { Home } from './screens/Home';
import { Accounts } from './screens/Accounts';
import { AddAccount } from './screens/AddAccount';
import { GenerateAccount } from './screens/GenerateAccount';
import { ImportAccount } from './screens/ImportAccount';
import { LedgerConnect } from './screens/LedgerConnect';
import { VaultImport } from './screens/VaultImport';
import { MultisigAdd } from './screens/MultisigAdd';
import { MultisigCreate } from './screens/MultisigCreate';
import { MultisigDetails } from './screens/MultisigDetails';
import { MultisigInitiate } from './screens/MultisigInitiate';
import { MultisigExportSetup } from './screens/MultisigExportSetup';
import { MultisigImportSetup } from './screens/MultisigImportSetup';
import { WatchAdd } from './screens/WatchAdd';
import { Sites } from './screens/Sites';
import { Settings } from './screens/Settings';
import { SettingsNetwork } from './screens/SettingsNetwork';
import { SettingsSecurity } from './screens/SettingsSecurity';
import { SettingsSecurityPassword } from './screens/SettingsSecurityPassword';
import { SettingsSecurityAutolock } from './screens/SettingsSecurityAutolock';
import { SettingsSecurityPasskey } from './screens/SettingsSecurityPasskey';
import { SettingsAccountBackup } from './screens/SettingsAccountBackup';
import { SettingsAccountBackupExport } from './screens/SettingsAccountBackupExport';
import { SettingsAccountTransfer } from './screens/SettingsAccountTransfer';
import { SettingsAccountDelete } from './screens/SettingsAccountDelete';
import { SettingsDisplay } from './screens/SettingsDisplay';
import { SettingsDisplayViewmode } from './screens/SettingsDisplayViewmode';
import { SettingsDisplayTheme } from './screens/SettingsDisplayTheme';
import { SettingsDisplayCurrency } from './screens/SettingsDisplayCurrency';
import { SettingsDisplayLanguage } from './screens/SettingsDisplayLanguage';
import { SettingsDeveloper } from './screens/SettingsDeveloper';
import { DevCustomExtrinsic } from './screens/DevCustomExtrinsic';
import { DevAccounts } from './screens/DevAccounts';
import { SettingsAbout } from './screens/SettingsAbout';
import { SettingsFeedback } from './screens/SettingsFeedback';
import { SettingsStaking } from './screens/SettingsStaking';
import { SendTao } from './screens/SendTao';
import { ReceiveQr } from './screens/ReceiveQr';
import { ProxyAdd } from './screens/ProxyAdd';
import { ProxyImport } from './screens/ProxyImport';
import { ProxyDiscover } from './screens/ProxyDiscover';
import { VaultMetadataSetup } from './screens/VaultMetadataSetup';
import { ProxyCreate } from './screens/ProxyCreate';
import { ProxyDetails } from './screens/ProxyDetails';
import { PureProxyCreate } from './screens/PureProxyCreate';
import { PureProxyDetails } from './screens/PureProxyDetails';
import { PureProxyAddType } from './screens/PureProxyAddType';
import { MultisigProxySetup } from './screens/MultisigProxySetup';
import { Portfolio } from './screens/Portfolio';
import { Stakes } from './screens/Stakes';
import { StakeAction } from './screens/StakeAction';
import { LockedStake } from './screens/LockedStake';
import { ClaimRoot } from './screens/ClaimRoot';
import { LockAction } from './screens/LockAction';
import { Pending } from './screens/Pending';
import { Discover } from './screens/Discover';
import { SubnetDetail } from './screens/SubnetDetail';
import { LedgerDetails } from './screens/LedgerDetails';
import { VaultDetails } from './screens/VaultDetails';
import { useKonamiCode } from '../lib/useKonamiCode';
import { MatrixRainCanvas } from '../components/MatrixRainCanvas';
import { i18n } from '../../i18n';
import { useTranslation } from '../../i18n/useTranslation';
import { OrbitSpinner } from '../components/ui';
import { ProductTourHost } from '../tour/ProductTourHost';
import { ReviewPromptHost } from '../components/ReviewPrompt';
import { EarlierOrderSheet } from '../components/EarlierOrderSheet';

function LoadingScreen() {
    const { t } = useTranslation('common');
    return (
        <div class="center u-flex-1 u-gap-3">
            <OrbitSpinner />
            <p class="u-text-sm u-color-3">{t('syncingWallet')}</p>
        </div>
    );
}

const SCREEN_MAP: Record<ScreenName, () => preact.JSX.Element | null> = {
    loading: LoadingScreen,
    welcome: Welcome,
    'create-password': CreatePassword,
    'create-seed': CreateSeed,
    'verify-seed': VerifySeed,
    'import-seed': ImportSeed,
    'onboard-ledger': OnboardLedger,
    'onboard-vault': OnboardVault,
    unlock: Unlock,
    'forgot-password': ForgotPassword,
    'restore-backup': RestoreBackup,
    home: Home,
    accounts: Accounts,
    'add-account': AddAccount,
    'account-generate': GenerateAccount,
    'account-import': ImportAccount,
    'account-ledger': LedgerConnect,
    'account-vault': VaultImport,
    'multisig-add': MultisigAdd,
    'multisig-create': MultisigCreate,
    'multisig-details': MultisigDetails,
    'multisig-initiate': MultisigInitiate,
    'multisig-export-setup': MultisigExportSetup,
    'multisig-import-setup': MultisigImportSetup,
    'watch-add': WatchAdd,
    'proxy-add': ProxyAdd,
    'proxy-import': ProxyImport,
    'proxy-discover': ProxyDiscover,
    'vault-metadata-setup': VaultMetadataSetup,
    'proxy-create': ProxyCreate,
    'proxy-details': ProxyDetails,
    'pure-proxy-create': PureProxyCreate,
    'pure-proxy-details': PureProxyDetails,
    'pure-proxy-add-type': PureProxyAddType,
    'multisig-proxy-setup': MultisigProxySetup,
    portfolio: Portfolio,
    stakes: Stakes,
    swap: StakeAction,
    'locked-stake': LockedStake,
    'claim-root': ClaimRoot,
    'lock-action': LockAction,
    announcements: Pending,
    sites: Sites,
    settings: Settings,
    'settings-network': SettingsNetwork,
    'settings-security': SettingsSecurity,
    'settings-security-password': SettingsSecurityPassword,
    'settings-security-autolock': SettingsSecurityAutolock,
    'settings-security-passkey': SettingsSecurityPasskey,
    'settings-account-backup': SettingsAccountBackup,
    'settings-account-backup-export': SettingsAccountBackupExport,
    'settings-account-transfer': SettingsAccountTransfer,
    'settings-account-delete': SettingsAccountDelete,
    'settings-display': SettingsDisplay,
    'settings-display-viewmode': SettingsDisplayViewmode,
    'settings-display-theme': SettingsDisplayTheme,
    'settings-display-currency': SettingsDisplayCurrency,
    'settings-display-language': SettingsDisplayLanguage,
    'settings-staking': SettingsStaking,
    'settings-developer': SettingsDeveloper,
    'dev-custom-extrinsic': DevCustomExtrinsic,
    'dev-accounts': DevAccounts,
    'settings-about': SettingsAbout,
    'settings-feedback': SettingsFeedback,
    send: SendTao,
    receive: ReceiveQr,
    discover: Discover,
    'subnet-detail': SubnetDetail,
    'ledger-details': LedgerDetails,
    'vault-details': VaultDetails,
};

const ONBOARDING_SCREENS = EXTERNAL_ROUTE_GUARD_BYPASS_SCREENS;
const LOCKED_SCREEN: ScreenName = 'unlock';

/** An opened wallet with an account to show, on a screen that is not a step of its setup. */
function canSplit(screen: ScreenName): boolean {
    const { hasVault, isLocked, accounts } = walletState.value;
    const setup = screen === 'loading' || screen === LOCKED_SCREEN || ONBOARDING_SCREENS.includes(screen);
    return hasVault && !isLocked && accounts.length > 0 && !setup;
}

export function App() {
    useActivityHeartbeat();
    const screen = currentScreen.value;
    const state = walletState.value;
    const [devNoticeLoading, setDevNoticeLoading] = useState(false);
    const wide = useSplitView();
    const split = wide && canSplit(screen);
    const needsNetworkSwitch =
        state.devModeExpiredNotice && !state.developerMode && endpointRequiresDevMode(state.network.rpcEndpoint);
    const [matrixRain, setMatrixRain] = useState(false);
    useKonamiCode(() => setMatrixRain(true));

    useEffect(() => {
        let retry: ReturnType<typeof setTimeout> | undefined;
        let closed = false;
        const open = async () => {
            try {
                const s = await sendMessage('get_state');
                updateState(s);
                openedLocked.value = s.hasVault && s.isLocked;

                const pendingReturnScreen = await consumePendingReturnRoute();
                if (pendingReturnScreen) {
                    replaceStack(resolveExternalRouteStack(pendingReturnScreen, s));
                    return;
                }

                const params = new URLSearchParams(window.location.search);
                const requested = params.get('screen') as ScreenName | null;
                if (requested && SCREEN_MAP[requested]) {
                    replaceStack(resolveExternalRouteStack(requested, s));
                } else if (!s.hasVault) {
                    replace('welcome');
                } else if (s.isLocked) {
                    replace('unlock');
                } else {
                    replace('home');
                }
            } catch (err) {
                debug('[App]', 'initial get_state or screen routing failed', errDetail(err));
                // Never Welcome on a failure: it offers a new wallet to someone whose own did not answer.
                if (!closed) retry = setTimeout(() => void open(), STATE_OPEN_RETRY_MS);
            }
        };
        void open();
        return () => {
            closed = true;
            clearTimeout(retry);
        };
    }, []);

    useEffect(
        () =>
            subscribeToPendingReturnRoute((pendingReturnScreen) => {
                void (async () => {
                    try {
                        const s = await sendMessage('get_state');
                        updateState(s);
                        replaceStack(resolveExternalRouteStack(pendingReturnScreen, s));
                    } catch (err) {
                        debug('[App]', 'pending return route state refresh failed', errDetail(err));
                    }
                })();
            }),
        [],
    );

    const wasUnlocked = useRef(false);
    useEffect(() => {
        // A wallet that locks leaves every screen: restoring a backup or creating an account keeps a secret typed.
        // One left while it worked can still open its result: that leads back here too.
        const locks = wasUnlocked.current && state.hasVault && state.isLocked;
        wasUnlocked.current = state.hasVault && !state.isLocked;
        if (locks) clearOnboarding();
        if (screen === 'loading') return;
        if (!state.hasVault && !ONBOARDING_SCREENS.includes(screen)) {
            replace('welcome');
        } else if (
            state.hasVault &&
            state.isLocked &&
            screen !== LOCKED_SCREEN &&
            (locks || !ONBOARDING_SCREENS.includes(screen))
        ) {
            replace('unlock');
        }
    }, [state.hasVault, state.isLocked, screen]);

    const network = useRef<string | null>(null);
    useEffect(() => {
        // Switched from another window: what was typed or reviewed here was meant for the former network.
        const switched = network.current !== null && network.current !== state.network.genesisHash;
        network.current = state.hasVault ? state.network.genesisHash : null;
        if (switched && !isRootScreen(screen) && !screen.startsWith('settings')) switchTab('home');
    }, [state.hasVault, state.network.genesisHash]);

    useEffect(() => subscribeToStateUpdates(updateState), []);

    useEffect(() => {
        let inFlight = false;
        const poll = async () => {
            if (inFlight) return;
            inFlight = true;
            try {
                const s = await sendMessage('get_state');
                updateState(s);
            } catch (err) {
                debug('[App]', 'polling get_state failed', errDetail(err));
            } finally {
                inFlight = false;
            }
        };
        return pollWhileVisible(() => void poll(), STATE_POLL_FALLBACK_MS);
    }, []);

    useEffect(() => {
        setVerbose(
            isVerboseLoggingEnabled({
                developerMode: state.developerMode,
                verboseLogging: state.verboseLogging,
            }),
        );
    }, [state.developerMode, state.verboseLogging]);

    const showNav = split || isRootScreen(screen);
    // The home is already beside: where it would be, the positions of its account.
    const ScreenComponent = SCREEN_MAP[split && screen === 'home' ? 'stakes' : screen];

    return (
        <div class="app-shell" data-screen={screen} data-split={split || undefined}>
            {split && (
                <aside class="wallet-aside" aria-label={i18n.t('home:nav.home')}>
                    <div class="screen">
                        <Home aside />
                    </div>
                </aside>
            )}
            <div class="screen-area">
                <ScreenTransition>
                    {ScreenComponent ? <ScreenComponent key={homeVisits.value} /> : <LoadingScreen />}
                </ScreenTransition>
            </div>
            <ReviewPromptHost enabled={state.hasVault && !state.isLocked && !state.devModeExpiredNotice} />
            {state.hasVault && <EarlierOrderSheet />}
            {showNav && <NavBar />}
            <ProductTourHost />

            <AlertSheet
                open={state.devModeExpiredNotice}
                onClose={async () => {
                    try {
                        const s = await sendMessage('dismiss_dev_mode_notice');
                        updateState(s);
                    } catch (err) {
                        debug('[App]', 'dismiss_dev_mode_notice failed', errDetail(err));
                    }
                }}
                tone="warning"
                title={i18n.t('settings:devMode.disabledTitle')}
                description={
                    needsNetworkSwitch
                        ? i18n.t('settings:devMode.disabledNetworkSwitch', {
                              from: getNetworkDisplayName(state.network.rpcEndpoint),
                              to: DEFAULT_NETWORK.name,
                          })
                        : i18n.t('settings:devMode.disabledAutoTimeout', { hours: state.devModeAutoDisableHours })
                }
                hint={needsNetworkSwitch ? 'Click "Re-enable" to keep your current network.' : undefined}
                actions={[
                    {
                        label: devNoticeLoading ? 'Enabling...' : `Re-enable for ${state.devModeAutoDisableHours}h`,
                        variant: 'primary',
                        onClick: async () => {
                            setDevNoticeLoading(true);
                            try {
                                const s = await sendMessage('extend_dev_mode', {
                                    hours: state.devModeAutoDisableHours,
                                });
                                updateState(s);
                            } catch (err) {
                                debug('[App]', 'extend_dev_mode failed', errDetail(err));
                            }
                            setDevNoticeLoading(false);
                        },
                    },
                    {
                        label: needsNetworkSwitch ? `Switch to ${DEFAULT_NETWORK.name}` : 'OK',
                        variant: 'ghost-danger',
                        onClick: async () => {
                            try {
                                const s = await sendMessage('dismiss_dev_mode_notice');
                                updateState(s);
                            } catch (err) {
                                debug('[App]', 'dismiss_dev_mode_notice (OK action) failed', errDetail(err));
                            }
                        },
                    },
                ]}
            />

            <MatrixRainCanvas open={matrixRain} onClose={() => setMatrixRain(false)} />
        </div>
    );
}
