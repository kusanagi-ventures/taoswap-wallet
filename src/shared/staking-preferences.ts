import { FINNEY_GENESIS_HASH } from './constants';
import type { StakingPreferences, VaultAccountPublicInfo, NetworkConfig } from './types';
import { debug } from './logger';
import { canUseExternalRelay, validatePersonalRelay } from '../domain/relay-policy';
import { i18n } from '../i18n';

export function stakingSettingsDesc(prefs: StakingPreferences): string {
    const t = i18n.t.bind(i18n);
    if (!prefs.mevShield) return t('settings.mevShieldOff', { ns: 'staking' });
    if (!prefs.relayEnabled) return t('settings.mevShieldOn', { ns: 'staking' });
    return t('settings.mevShieldRelay', { ns: 'staking' });
}

export const DEFAULT_STAKING_PREFERENCES: StakingPreferences = {
    mevShield: true,
    relayEnabled: false,
    relayMode: 'external',
    personalRelayAddress: undefined,
    compensateRelayFee: true,
};

export interface ReconcileContext {
    saved: StakingPreferences;
    network: NetworkConfig;
    accounts: VaultAccountPublicInfo[];
    signerAddress: string | undefined;
}

export function isFinney(network: NetworkConfig): boolean {
    return network.genesisHash === FINNEY_GENESIS_HASH;
}

export function reconcilePreferences(ctx: ReconcileContext): StakingPreferences {
    const r: StakingPreferences = { ...ctx.saved };

    if (!r.mevShield) {
        if (r.relayEnabled) {
            debug('[reconcilePreferences]', 'Relay disabled because MEV Shield is off', {
                saved: r.relayEnabled,
                applied: false,
            });
        }
        r.relayEnabled = false;
        return r;
    }

    if (!r.relayEnabled) return r;

    if (r.relayMode === 'external' && !canUseExternalRelay(ctx.network)) {
        if (r.personalRelayAddress) {
            debug('[reconcilePreferences]', 'External relay unavailable on non-Finney, falling back to personal', {
                saved: 'external',
                applied: 'personal',
            });
            r.relayMode = 'personal';
        } else {
            debug('[reconcilePreferences]', 'External relay unavailable on non-Finney, no personal relay configured', {
                saved: true,
                applied: false,
            });
            r.relayEnabled = false;
            return r;
        }
    }

    if (r.relayMode === 'personal') {
        const validation = validatePersonalRelay({
            address: r.personalRelayAddress,
            accounts: ctx.accounts,
            signerAddress: ctx.signerAddress,
        });

        if (!validation.valid) {
            if (validation.reason === 'no_personal_address') {
                debug('[reconcilePreferences]', 'Personal relay enabled but no address configured', {
                    saved: undefined,
                    applied: false,
                });
            } else if (validation.reason === 'account_not_found') {
                debug('[reconcilePreferences]', 'Personal relay account not found in wallet', {
                    saved: r.personalRelayAddress,
                    applied: undefined,
                });
            } else if (validation.reason === 'excluded_kind') {
                debug('[reconcilePreferences]', 'Personal relay account type is excluded', {
                    kind: ctx.accounts.find((a) => a.address === r.personalRelayAddress)?.signer.kind,
                    applied: false,
                });
            } else if (validation.reason === 'signer_is_relay') {
                debug('[reconcilePreferences]', 'Personal relay cannot be the transaction signer (nonce collision)', {
                    saved: r.personalRelayAddress,
                    applied: false,
                });
            }
            r.personalRelayAddress = undefined;
            r.relayEnabled = false;
            return r;
        }
    }

    return r;
}
