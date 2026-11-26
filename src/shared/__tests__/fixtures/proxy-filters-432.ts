/**
 * Golden fixtures mirroring the ProxyFilterRuntimeApi response shape on
 * subtensor spec 432 (finney). Values are taken from the runtime source of
 * truth (`common/src/proxy.rs`, `runtime/src/proxy_filters`): proxy type
 * indices from the `ProxyType` enum, UTF-8 names/pallet/call names as hex
 * byte arrays, `filterMode` as an enum object (`{ allowAll: null }` /
 * `{ allow: [CallInfo...] }`), and `constraint` as `null` /
 * `{ paramLessThan }` / `{ nestedCallMustBe }`.
 *
 * `palletIndex` / `callIndex` are present in the live `toJSON()` output but are
 * not consumed by the wallet parser; entries include them only where verified,
 * which also exercises the parser's tolerance of extra fields.
 */

/** Output of `proxyFilterRuntimeApi.getProxyTypes().toJSON()`. */
export const PROXY_TYPES_RUNTIME_JSON = [
    { name: '0x416e79', index: 0, deprecated: false },
    { name: '0x53656e617465', index: 4, deprecated: true },
    { name: '0x5374616b696e67', index: 8, deprecated: false },
    { name: '0x536d616c6c5472616e73666572', index: 11, deprecated: false },
    { name: '0x5375646f556e636865636b6564536574436f6465', index: 14, deprecated: false },
] as const;

/** Output of `proxyFilterRuntimeApi.getProxyFilters(null).toJSON()`. */
export const PROXY_FILTERS_RUNTIME_JSON = [
    // Any: unrestricted.
    { proxyType: 0, name: '0x416e79', deprecated: false, filterMode: { allowAll: null } },
    // Senate: deprecated, empty allow list means deny-all.
    { proxyType: 4, name: '0x53656e617465', deprecated: true, filterMode: { allow: [] } },
    // Staking: plain allowed call, no constraint.
    {
        proxyType: 8,
        name: '0x5374616b696e67',
        deprecated: false,
        filterMode: {
            allow: [
                {
                    palletName: '0x53756274656e736f724d6f64756c65',
                    palletIndex: 7,
                    callName: '0x6164645f7374616b65',
                    constraint: null,
                },
            ],
        },
    },
    // SmallTransfer: ParamLessThan constraint on the `value` argument.
    {
        proxyType: 11,
        name: '0x536d616c6c5472616e73666572',
        deprecated: false,
        filterMode: {
            allow: [
                {
                    palletName: '0x42616c616e636573',
                    palletIndex: 5,
                    callName: '0x7472616e736665725f6b6565705f616c697665',
                    callIndex: 3,
                    constraint: { paramLessThan: { paramName: '0x76616c7565', limit: 500000000 } },
                },
            ],
        },
    },
    // SudoUncheckedSetCode: NestedCallMustBe constraint targeting System.set_code.
    {
        proxyType: 14,
        name: '0x5375646f556e636865636b6564536574436f6465',
        deprecated: false,
        filterMode: {
            allow: [
                {
                    palletName: '0x5375646f',
                    callName: '0x7375646f5f756e636865636b65645f776569676874',
                    constraint: {
                        nestedCallMustBe: {
                            paramName: '0x63616c6c',
                            palletName: '0x53797374656d',
                            callName: '0x7365745f636f6465',
                        },
                    },
                },
            ],
        },
    },
] as const;
