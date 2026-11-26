/**
 * One-time script: captures SCALE-encoded call data using PAPI's DynamicBuilder
 * to create golden fixtures for testing call decoders.
 *
 * Usage: npx tsx scripts/capture-golden-fixtures.ts
 */
// @ts-nocheck -- offline script executed via tsx; BigInt literals require ES2020+ target
import { createClient } from '@polkadot-api/substrate-client';
import { getWsProvider } from '@polkadot-api/ws-provider';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { getLookupFn, getDynamicBuilder } from '@polkadot-api/metadata-builders';
import { fromHex, toHex } from '@polkadot-api/utils';

const ENDPOINT = 'wss://entrypoint-finney.opentensor.ai:443';
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const DUMMY_CALL_HASH = '0x' + '00'.repeat(32);
const DUMMY_CIPHERTEXT = '0x' + 'ab'.repeat(64);

async function main() {
    const provider = getWsProvider(ENDPOINT);
    const client = createClient(provider);

    const metadataHex = (await client.request('state_getMetadata', [])) as string;
    const decoded = decAnyMetadata(fromHex(metadataHex));
    const unified = unifyMetadata(decoded);
    const lookup = getLookupFn(unified);
    const builder = getDynamicBuilder(lookup);

    const runtimeVersion = (await client.request('state_getRuntimeVersion', [])) as {
        specVersion: number;
    };
    const genesisHash = (await client.request('chain_getBlockHash', [0])) as string;

    console.log(`Connected: specVersion=${runtimeVersion.specVersion}, genesisHash=${genesisHash}`);

    const fixtures: Record<string, { callHex: string; args: Record<string, string> }> = {};

    function buildRawCall(palletName: string, callName: string, args: Record<string, unknown>): Uint8Array {
        const { codec, location } = builder.buildCall(palletName, callName);
        const encodedArgs = codec.enc(args);
        const callData = new Uint8Array(2 + encodedArgs.length);
        callData[0] = location[0];
        callData[1] = location[1];
        callData.set(encodedArgs, 2);
        return callData;
    }

    function buildCallHex(palletName: string, callName: string, args: Record<string, unknown>): string {
        return toHex(buildRawCall(palletName, callName, args));
    }

    fixtures['Balances.transfer_keep_alive'] = {
        callHex: buildCallHex('Balances', 'transfer_keep_alive', {
            dest: { type: 'Id', value: BOB },
            value: 1_000_000_000n,
        }),
        args: { dest: BOB, value: '1000000000' },
    };

    fixtures['SubtensorModule.add_stake'] = {
        callHex: buildCallHex('SubtensorModule', 'add_stake', {
            hotkey: ALICE,
            netuid: 0,
            amount_staked: 1_000_000_000n,
        }),
        args: { hotkey: ALICE, netuid: '0', amountRao: '1000000000' },
    };

    fixtures['SubtensorModule.remove_stake'] = {
        callHex: buildCallHex('SubtensorModule', 'remove_stake', {
            hotkey: ALICE,
            netuid: 0,
            amount_unstaked: 500_000_000n,
        }),
        args: { hotkey: ALICE, netuid: '0', amountRao: '500000000' },
    };

    const transferCallData = buildRawCall('Balances', 'transfer_keep_alive', {
        dest: { type: 'Id', value: BOB },
        value: 1_000_000_000n,
    });

    fixtures['Proxy.proxy'] = {
        callHex: buildCallHex('Proxy', 'proxy', {
            real: { type: 'Id', value: ALICE },
            force_proxy_type: undefined,
            call: transferCallData,
        }),
        args: { real: ALICE, forceProxyType: 'null', call: 'transfer_keep_alive' },
    };

    fixtures['Proxy.announce'] = {
        callHex: buildCallHex('Proxy', 'announce', {
            real: { type: 'Id', value: ALICE },
            call_hash: fromHex(DUMMY_CALL_HASH),
        }),
        args: { real: ALICE, callHash: DUMMY_CALL_HASH },
    };

    const tx1 = buildRawCall('Balances', 'transfer_keep_alive', {
        dest: { type: 'Id', value: BOB },
        value: 100_000_000n,
    });
    const tx2 = buildRawCall('Balances', 'transfer_keep_alive', {
        dest: { type: 'Id', value: ALICE },
        value: 200_000_000n,
    });
    fixtures['Utility.batch_all'] = {
        callHex: buildCallHex('Utility', 'batch_all', { calls: [tx1, tx2] }),
        args: { calls: 'two_transfers' },
    };

    try {
        fixtures['MevShield.submit_encrypted'] = {
            callHex: buildCallHex('MevShield', 'submit_encrypted', {
                ciphertext: fromHex(DUMMY_CIPHERTEXT),
            }),
            args: { ciphertext: DUMMY_CIPHERTEXT },
        };
    } catch {
        console.log('MevShield pallet not available on this runtime, skipping');
    }

    try {
        fixtures['Multisig.as_multi'] = {
            callHex: buildCallHex('Multisig', 'as_multi', {
                threshold: 2,
                other_signatories: [BOB],
                maybe_timepoint: undefined,
                call: transferCallData,
                max_weight: { ref_time: 0n, proof_size: 0n },
            }),
            args: { threshold: '2', otherSignatories: BOB, call: toHex(transferCallData) },
        };
    } catch (e) {
        console.log('Multisig encoding issue:', e);
    }

    console.log('\n// === GOLDEN FIXTURES ===');
    console.log(`export const RUNTIME_SPEC_VERSION = ${runtimeVersion.specVersion};`);
    console.log(`export const GENESIS_HASH = '${genesisHash}';`);
    console.log('');
    for (const [name, data] of Object.entries(fixtures)) {
        const constName = name.replace('.', '_').toUpperCase();
        console.log(`/** ${name} */`);
        console.log(`export const ${constName}_HEX = '${data.callHex}';`);
        console.log(`// args: ${JSON.stringify(data.args)}`);
        console.log('');
    }

    client.destroy();
    process.exit(0);
}

main().catch((err) => {
    console.error('Failed:', err);
    process.exit(1);
});
