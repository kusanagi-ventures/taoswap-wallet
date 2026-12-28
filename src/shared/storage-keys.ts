/** Persisted data in `chrome.storage.local`. */
export const STORAGE_KEYS = {
    encryptedVault: 'tao_wallet_encrypted_v1',
    /** Last known `VaultAccountPublicInfo[]` (no secrets) for UI when vault is locked. */
    accountsPublicCache: 'tao_wallet_accounts_public_v1',
    authorizedSites: 'tao_wallet_authorized_sites_v1',
    permissionState: 'tao_wallet_permission_state_v2',
    /** @deprecated Used only for one-time migration to vault. */
    multisigCallCache: 'tao_wallet_multisig_call_cache',
    passkeyCredentialId: 'tao_wallet_passkey_credential_id',
    passkeyWrappedSession: 'tao_wallet_passkey_wrapped_session',
    passkeyIv: 'tao_wallet_passkey_iv',
    passkeyPrfSalt: 'tao_wallet_passkey_prf_salt',
    passkeyAuthenticatorType: 'tao_wallet_passkey_authenticator_type',
    webauthnUserId: 'tao_wallet_webauthn_user_id',
    proxyRelationshipsCache: 'tao_wallet_proxy_relationships_cache_v1',
    networkConfigCache: 'tao_wallet_network_config_cache_v1',
    /** Cached runtime metadata hex blob, keyed by genesis+specVersion. */
    chainMetadataCache: 'tao_wallet_chain_metadata_cache_v1',
    /** Cached subnet metadata (name, logo, tokenSymbol, etc.) per endpoint. */
    subnetMetadataCache: 'tao_wallet_subnet_metadata_cache_v1',
    fiatCurrency: 'tao_wallet_fiat_currency',
    /** WAL shadow for multisig call data: crash-safe backup outside the encrypted vault. */
    callDataShadow: 'tao_wallet_call_data_shadow_v1',
    blockTimeSeconds: 'tao_wallet_block_time_seconds_v1',
    vaultV7Enabled: 'tao_wallet_vault_v7_enabled',
    unlockLockout: 'tao_wallet_unlock_lockout_v1',
    /** When the first transaction this wallet announced should be ready, in ms: a locked wallet reads no announcement. */
    announcementReadyAt: 'tao_wallet_announcement_ready_at_v1',
    minStakeRao: 'tao_wallet_min_stake_rao_v1',
    /** The nonce of each transaction sent whose end no block showed, by its signer. */
    signedOrders: 'tao_wallet_signed_orders_v1',
    uiMode: 'ui_mode',
    language: 'tao_wallet_language',
} as const;
