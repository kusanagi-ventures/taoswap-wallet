/** Live-node fixture values from getProxyFilters(null).toJSON() (spec 432). */
export const SMALL_TRANSFER_LIMIT_RAO = 500_000_000n;

/** Balances.transfer_keep_alive with ParamLessThan on value (SmallTransfer proxy type). */
export const SMALL_TRANSFER_BALANCES_CALL_JSON = {
    palletName: '0x42616c616e636573',
    palletIndex: 5,
    callName: '0x7472616e736665725f6b6565705f616c697665',
    callIndex: 3,
    constraint: {
        paramLessThan: {
            paramName: '0x76616c7565',
            limit: 500_000_000,
        },
    },
} as const;

/** SubtensorModule.transfer_stake with ParamLessThan on alpha_amount. */
export const SMALL_TRANSFER_STAKE_CALL_JSON = {
    palletName: '0x53756274656e736f724d6f64756c65',
    callName: '0x7472616e736665725f7374616b65',
    constraint: {
        paramLessThan: {
            paramName: '0x616c7068615f616d6f756e74',
            limit: 500_000_000,
        },
    },
} as const;

/** Sudo.sudo_unchecked_weight with NestedCallMustBe System.set_code. */
export const SUDO_UNCHECKED_SET_CODE_CALL_JSON = {
    constraint: {
        nestedCallMustBe: {
            paramName: '0x63616c6c',
            palletName: '0x53797374656d',
            callName: '0x7365745f636f6465',
        },
    },
} as const;
