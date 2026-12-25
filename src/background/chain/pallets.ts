/**
 * Pallet and call name constants for the Subtensor runtime.
 *
 * These match the metadata-native PascalCase pallet names and snake_case call
 * names used by PAPI DynamicBuilder.buildCall(). Verified against Finney
 * specVersion 432; HashedAccounts entries against pinned runtime 487; Lending entries against Finney 602; verify
 * against the active runtime metadata.
 */

export const PALLETS = {
    AdminUtils: 'AdminUtils',
    AlphaAssets: 'AlphaAssets',
    HashedAccounts: 'HashedAccounts',
    Balances: 'Balances',
    SubtensorModule: 'SubtensorModule',
    Utility: 'Utility',
    Proxy: 'Proxy',
    Multisig: 'Multisig',
    MevShield: 'MevShield',
    Lending: 'Lending',
    Swap: 'Swap',
    System: 'System',
    Timestamp: 'Timestamp',
    TransactionPayment: 'TransactionPayment',
} as const;

export const CALLS = {
    System: { remark: 'remark' },
    HashedAccounts: {
        register: 'register',
        check_registered: 'check_registered',
    },
    Balances: {
        transfer_keep_alive: 'transfer_keep_alive',
        transfer_all: 'transfer_all',
    },
    SubtensorModule: {
        add_stake: 'add_stake',
        add_stake_limit: 'add_stake_limit',
        remove_stake: 'remove_stake',
        remove_stake_limit: 'remove_stake_limit',
        remove_stake_full_limit: 'remove_stake_full_limit',
        swap_stake_limit: 'swap_stake_limit',
        move_stake: 'move_stake',
        move_stake_limit: 'move_stake_limit',
        transfer_stake: 'transfer_stake',
        lock_stake: 'lock_stake',
        move_lock: 'move_lock',
        set_perpetual_lock: 'set_perpetual_lock',
    },
    Utility: {
        batch_all: 'batch_all',
        batch: 'batch',
    },
    Proxy: {
        proxy: 'proxy',
        announce: 'announce',
        add_proxy: 'add_proxy',
        remove_proxy: 'remove_proxy',
        create_pure: 'create_pure',
        create_protected_pure: 'create_protected_pure',
        kill_pure: 'kill_pure',
        proxy_announced: 'proxy_announced',
        remove_announcement: 'remove_announcement',
        reject_announcement: 'reject_announcement',
        set_real_pays_fee: 'set_real_pays_fee',
    },
    Multisig: {
        as_multi: 'as_multi',
        as_multi_threshold1: 'as_multi_threshold_1',
        approve_as_multi: 'approve_as_multi',
        cancel_as_multi: 'cancel_as_multi',
        as_multi_safe: 'as_multi_safe',
        as_multi_threshold1_safe: 'as_multi_threshold_1_safe',
        approve_as_multi_safe: 'approve_as_multi_safe',
    },
    MevShield: {
        submit_encrypted: 'submit_encrypted',
    },
} as const;

export const STORAGE = {
    AdminUtils: { HashedAccountsEnabled: 'HashedAccountsEnabled' },
    HashedAccounts: {
        Accounts: 'Accounts',
        MlDsaAccounts: 'MlDsaAccounts',
        DerivedAuthorities: 'DerivedAuthorities',
    },
    System: {
        Account: 'Account',
        Events: 'Events',
        Number: 'Number',
        BlockHash: 'BlockHash',
    },
    Proxy: {
        Proxies: 'Proxies',
        Announcements: 'Announcements',
        AnnouncementValidFrom: 'AnnouncementValidFrom',
        RealPaysFeeConsentV1: 'RealPaysFeeConsentV1',
    },
    MevShield: {
        NextKey: 'NextKey',
    },
    Lending: {
        HolderPositions: 'HolderPositions',
        Positions: 'Positions',
        ShortRootCollateral: 'ShortRootCollateral',
        BuyLongLockedCollateral: 'BuyLongLockedCollateral',
    },
    Swap: {
        SwapBalancer: 'SwapBalancer',
        FeeRate: 'FeeRate',
        DefaultFeeRateStore: 'DefaultFeeRateStore',
    },
    SubtensorModule: {
        SubnetTAO: 'SubnetTAO',
        SubnetAlphaIn: 'SubnetAlphaIn',
        SubtokenEnabled: 'SubtokenEnabled',
        TransferToggle: 'TransferToggle',
        IdentitiesV2: 'IdentitiesV2',
        SubnetExcessTao: 'SubnetExcessTao',
        SubnetProtocolAlpha: 'SubnetProtocolAlpha',
        Owner: 'Owner',
        NominatorMinRequiredStake: 'NominatorMinRequiredStake',
        Lock: 'Lock',
        DecayingLock: 'DecayingLock',
        MinerCollateral: 'MinerCollateral',
        ColdkeyMinerCollateral: 'ColdkeyMinerCollateral',
        UnlockRate: 'UnlockRate',
    },
    AlphaAssets: {
        AlphaBurned: 'AlphaBurned',
    },
    Multisig: {
        Multisigs: 'Multisigs',
    },
    Timestamp: {
        Now: 'Now',
    },
} as const;

export const RUNTIME_APIS = {
    SubnetInfoRuntimeApi: 'SubnetInfoRuntimeApi',
    StakeInfoRuntimeApi: 'StakeInfoRuntimeApi',
    SwapRuntimeApi: 'SwapRuntimeApi',
    ProxyFilterRuntimeApi: 'ProxyFilterRuntimeApi',
    LendingRuntimeApi: 'LendingRuntimeApi',
    BetaBasketRuntimeApi: 'BetaBasketRuntimeApi',
    TransactionPaymentApi: 'TransactionPaymentApi',
    TransactionPaymentCallApi: 'TransactionPaymentCallApi',
    Metadata: 'Metadata',
} as const;

export const RUNTIME_API_METHODS = {
    TransactionPaymentCallApi: {
        query_call_info: 'query_call_info',
    },
    TransactionPaymentApi: {
        query_info: 'query_info',
    },
    Metadata: {
        metadata_at_version: 'metadata_at_version',
    },
    SubnetInfoRuntimeApi: {
        getAllDynamicInfo: 'get_all_dynamic_info',
        getDynamicInfo: 'get_dynamic_info',
        getSelectiveMechagraph: 'get_selective_mechagraph',
    },
    StakeInfoRuntimeApi: {
        getColdkeyLock: 'get_coldkey_lock',
        getStakeAvailabilityForColdkeys: 'get_stake_availability_for_coldkeys',
        getStakeInfoForColdkey: 'get_stake_info_for_coldkey',
        getStakeInfoForColdkeys: 'get_stake_info_for_coldkeys',
    },
    SwapRuntimeApi: {
        currentAlphaPriceAll: 'current_alpha_price_all',
    },
    ProxyFilterRuntimeApi: {
        getProxyFilters: 'get_proxy_filters',
        getProxyTypes: 'get_proxy_types',
    },
    LendingRuntimeApi: {
        quoteCloseShort: 'quote_close_short',
        quoteCloseBuyLong: 'quote_close_buy_long',
        buyLongPosition: 'buy_long_position',
        market: 'market',
    },
    BetaBasketRuntimeApi: {
        getRootBasketPositions: 'get_root_basket_positions',
    },
} as const;

/** As deep as the runtime decodes a call (`MAX_EXTRINSIC_DEPTH`): one nested deeper cannot execute, a shallower one must show. */
export const MAX_DECODE_DEPTH = 256;

export const CONSTANTS = {
    HashedAccounts: {
        RegistrationDeposit: 'RegistrationDeposit',
        MlDsaRegistrationDeposit: 'MlDsaRegistrationDeposit',
        DerivedRegistrationDeposit: 'DerivedRegistrationDeposit',
    },
    System: {
        BlockWeights: 'BlockWeights',
        BlockLength: 'BlockLength',
    },
    Balances: {
        ExistentialDeposit: 'ExistentialDeposit',
    },
    Proxy: {
        ProxyDepositBase: 'ProxyDepositBase',
        ProxyDepositFactor: 'ProxyDepositFactor',
        AnnouncementDepositBase: 'AnnouncementDepositBase',
        AnnouncementDepositFactor: 'AnnouncementDepositFactor',
    },
    Multisig: {
        DepositBase: 'DepositBase',
        DepositFactor: 'DepositFactor',
    },
    SubtensorModule: {
        InitialMinStake: 'InitialMinStake',
    },
} as const;
