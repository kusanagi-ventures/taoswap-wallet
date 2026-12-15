/**
 * Popup screen: Settings — Staking infrastructure preferences.
 *
 * Manages persistent staking settings (MEV Shield, Relay Service).
 * Per-operation settings (slippage, partial stake, recommended validator)
 * are handled in StakeAction and are not shown here.
 */
import { useState, useEffect } from 'preact/hooks';
import { walletState, updateState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { Header } from '../../components/Header';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { ToggleRow } from '../../components/ToggleRow';
import { AccountInfoCard } from '../../approval/screens/sign-wizard/AccountInfoCard';
import { WarningCallout } from '../../components/WarningCallout';
import { RelayAccountPicker } from './stake/RelayAccountPicker';
import { i18n } from '../../../i18n';
import { EXTERNAL_RELAY, FINNEY_GENESIS_HASH, RELAY_EXCLUDED_KINDS } from '../../../shared/constants';
import type { StakingPreferences } from '../../../shared/types';
import { catchDebug } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton, RadioGroup, RadioRow } from '../../components/SurfaceButton';
type RelayMode = 'external' | 'personal';

export function SettingsStaking() {
    const { t } = useTranslation('settings');
    const state = walletState.value;
    const prefs = state.stakingPreferences;
    const accounts = state.accounts ?? [];
    const isFinney = state.network.genesisHash === FINNEY_GENESIS_HASH;
    const externalUnavailableNote = !EXTERNAL_RELAY
        ? t('staking.noRelayService')
        : !isFinney
          ? t('staking.finneyOnly')
          : null;

    const [showRelayPicker, setShowRelayPicker] = useState(false);
    const [relayBalanceRao, setRelayBalanceRao] = useState<string | null>(null);

    useEffect(() => {
        if (!prefs.personalRelayAddress) {
            setRelayBalanceRao(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [prefs.personalRelayAddress] })
            .then((r) => {
                if (!cancelled) setRelayBalanceRao(String(r[prefs.personalRelayAddress!] ?? '0'));
            })
            .catch(catchDebug('[SettingsStaking]', 'get relay account balance failed'));
        return () => {
            cancelled = true;
        };
    }, [prefs.personalRelayAddress]);

    const RELAY_MODE_OPTIONS: readonly { value: RelayMode; label: string; desc: string }[] = [
        { value: 'external', label: t('staking.relayExternal'), desc: t('staking.relayExternalDesc') },
        { value: 'personal', label: t('staking.relayPersonal'), desc: t('staking.relayPersonalDesc') },
    ];

    const relayAccounts = accounts.filter((a) => !RELAY_EXCLUDED_KINDS.has(a.signer.kind));

    const save = (patch: Partial<StakingPreferences>) => {
        const updated: StakingPreferences = { ...prefs, ...patch };
        return sendMessage('save_staking_preferences', { preferences: updated })
            .then(updateState)
            .catch(catchDebug('[SettingsStaking]', 'save staking preferences failed'));
    };

    const handleMevShieldChange = () => {
        const nextMev = !prefs.mevShield;
        if (!nextMev) {
            save({ mevShield: false, relayEnabled: false });
        } else {
            save({ mevShield: true });
        }
    };

    const handleRelayChange = () => {
        save({ relayEnabled: !prefs.relayEnabled });
    };

    const handleRelayModeChange = (mode: RelayMode) => {
        return save({ relayMode: mode });
    };

    const handleRelayAccountSelect = (address: string) => {
        setShowRelayPicker(false);
        save({ personalRelayAddress: address });
    };

    const relayAccount = prefs.personalRelayAddress
        ? (accounts.find((a) => a.address === prefs.personalRelayAddress) ?? null)
        : null;

    return (
        <div class="screen-body">
            <Header title={t('staking.title')} />
            <div class="screen-content">
                <ListRowButton
                    type="button"
                    role="switch"
                    aria-checked={prefs.mevShield}
                    onClick={handleMevShieldChange}
                >
                    <div class="u-flex-1 u-min-w-0">
                        <div class="account-label">{i18n.t('common:mevShield')}</div>
                        <div class="option-desc">{t('staking.mevShieldTip')}</div>
                    </div>
                    <ToggleSwitch checked={prefs.mevShield} />
                </ListRowButton>

                {prefs.mevShield && (
                    <>
                        <ListRowButton
                            type="button"
                            role="switch"
                            aria-checked={prefs.relayEnabled}
                            onClick={handleRelayChange}
                        >
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{i18n.t('common:relayService')}</div>
                                <div class="option-desc">{t('staking.relayServiceTip')}</div>
                            </div>
                            <ToggleSwitch checked={prefs.relayEnabled} />
                        </ListRowButton>

                        {prefs.relayEnabled && (
                            <div class="u-flex-col u-gap-2 u-pl-3">
                                <RadioGroup class="list-group" aria-label={i18n.t('common:relayService')}>
                                    {RELAY_MODE_OPTIONS.map((opt) => {
                                        const isDisabled = opt.value === 'external' && externalUnavailableNote !== null;
                                        return (
                                            <RadioRow
                                                key={opt.value}
                                                type="button"
                                                selected={prefs.relayMode === opt.value}
                                                onClick={() => handleRelayModeChange(opt.value)}
                                                disabled={isDisabled}
                                            >
                                                <div class="u-flex-1 u-min-w-0">
                                                    <div class="account-label">
                                                        {opt.label}
                                                        {isDisabled && (
                                                            <span class="u-text-xs u-color-3 u-ml-1">
                                                                ({externalUnavailableNote})
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div class="option-desc">{opt.desc}</div>
                                                </div>
                                            </RadioRow>
                                        );
                                    })}
                                </RadioGroup>

                                {externalUnavailableNote !== null && prefs.relayMode === 'external' && (
                                    <WarningCallout messages={[externalUnavailableNote]} />
                                )}

                                {prefs.relayMode === 'personal' && (
                                    <>
                                        <div class="u-text-xs u-color-3 u-uppercase">
                                            {t('staking.personalRelayLabel')}
                                        </div>
                                        {relayAccount ? (
                                            <ListRowButton
                                                type="button"
                                                class="confirm-info-card confirm-info-card--selectable"
                                                onClick={() => setShowRelayPicker(true)}
                                            >
                                                <AccountInfoCard
                                                    address={relayAccount.address}
                                                    accounts={accounts}
                                                    balanceRao={relayBalanceRao}
                                                />
                                            </ListRowButton>
                                        ) : (
                                            <ListRowButton
                                                type="button"
                                                class="confirm-info-card confirm-info-card--selectable"
                                                onClick={() => setShowRelayPicker(true)}
                                            >
                                                <span class="u-text-xs u-color-accent">
                                                    {t('staking.selectRelayAccount')}
                                                </span>
                                            </ListRowButton>
                                        )}

                                        {prefs.personalRelayAddress && (
                                            <ToggleRow
                                                label={i18n.t('common:compensateRelayFee')}
                                                tip={i18n.t('common:compensateRelayFeeTip')}
                                                checked={prefs.compensateRelayFee}
                                                onChange={(v) => save({ compensateRelayFee: v })}
                                            />
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>

            <RelayAccountPicker
                open={showRelayPicker}
                onClose={() => setShowRelayPicker(false)}
                onSelect={handleRelayAccountSelect}
                accounts={relayAccounts}
                signerAddress=""
                selectedAddress={prefs.personalRelayAddress}
            />
        </div>
    );
}
