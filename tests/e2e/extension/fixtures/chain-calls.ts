export const CHAIN_PALLETS = {
    adminUtils: 'AdminUtils',
    balances: 'Balances',
    hashedAccounts: 'HashedAccounts',
    multisig: 'Multisig',
    mevShield: 'MevShield',
    proxy: 'Proxy',
    subtensorModule: 'SubtensorModule',
    sudo: 'Sudo',
    system: 'System',
} as const;

export const CHAIN_CALLS = {
    claimRoot: 'claim_root',
    rootRegister: 'root_register',
    stakeIntoBasket: 'stake_into_basket',
    sudoAs: 'sudo_as',
    asMulti: 'as_multi',
    addProxy: 'add_proxy',
    announce: 'announce',
    approveAsMulti: 'approve_as_multi',
    proxy: 'proxy',
    proxyAnnounced: 'proxy_announced',
    addStake: 'add_stake',
    burnedRegister: 'burned_register',
    lockStake: 'lock_stake',
    registerNetwork: 'register_network',
    removeProxy: 'remove_proxy',
    startCall: 'start_call',
    setRejectLockedAlpha: 'set_reject_locked_alpha',
    setPerpetualLock: 'set_perpetual_lock',
    submitEncrypted: 'submit_encrypted',
    sudo: 'sudo',
    sudoSetNetworkRateLimit: 'sudo_set_network_rate_limit',
    sudoSetHashedAccountsEnabled: 'sudo_set_hashed_accounts_enabled',
    sudoSetSubnetEmissionEnabled: 'sudo_set_subnet_emission_enabled',
    sudoSetAdminFreezeWindow: 'sudo_set_admin_freeze_window',
    sudoSetTempo: 'sudo_set_tempo',
    transferKeepAlive: 'transfer_keep_alive',
    transferStake: 'transfer_stake',
} as const;

export const CHAIN_STORAGE = {
    hashedAccountsEnabled: 'HashedAccountsEnabled',
    basketShares: 'BasketShares',
    basketClaimed: 'BasketClaimed',
    announcements: 'Announcements',
    accountFlags: 'AccountFlags',
    lock: 'Lock',
    multisigs: 'Multisigs',
    networkRateLimit: 'NetworkRateLimit',
    networksAdded: 'NetworksAdded',
    subnetEmissionEnabled: 'SubnetEmissionEnabled',
    tempo: 'Tempo',
    networkRegisteredAt: 'NetworkRegisteredAt',
    number: 'Number',
    nextKey: 'NextKey',
    proxies: 'Proxies',
    systemAccount: 'Account',
    totalNetworks: 'TotalNetworks',
    totalHotkeyAlpha: 'TotalHotkeyAlpha',
    uids: 'Uids',
} as const;

export const CHAIN_CONSTANTS = {
    announcementDepositBase: 'AnnouncementDepositBase',
    announcementDepositFactor: 'AnnouncementDepositFactor',
    initialStartCallDelay: 'InitialStartCallDelay',
} as const;

export const CHAIN_RUNTIME_APIS = {
    transactionPaymentCall: 'TransactionPaymentCallApi',
    stakeInfo: 'StakeInfoRuntimeApi',
    swap: 'SwapRuntimeApi',
} as const;

export const CHAIN_RUNTIME_CALLS = {
    queryCallInfo: 'query_call_info',
    currentAlphaPrice: 'current_alpha_price',
    getStakeAvailabilityForColdkeys: 'get_stake_availability_for_coldkeys',
    getStakeInfoForColdkey: 'get_stake_info_for_coldkey',
} as const;
