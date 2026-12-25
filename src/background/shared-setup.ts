/**
 * What a shared multisig setup may bring in. A co-signer wrote every field of it, so an account comes in when the chain
 * says that the multisig acts for it, and a call when its bytes make the hash it is known by.
 */
import { RPC_TIMEOUT_MS } from '../shared/constants';
import { accountAddressesEqual } from '../shared/identity';
import type { LeftOutPureProxy, OtherControllers } from '../shared/messages';
import type { PureProxyMeta } from '../shared/types';
import { makesCallHash } from './call-hash';
import { mapWithConcurrency } from './concurrency';
import type { DecryptedMultisigSetup } from './multisig-sharing';
import { isPureProxyOf, queryChainProxies } from './proxy-chain';
import { withTimeout } from './utils';

type SharedPureProxy = Pick<
    NonNullable<DecryptedMultisigSetup['linkedPureProxies']>[number],
    'address' | 'label' | 'meta'
>;

const PARALLEL_READS = 4;

/** The terms of a creation, each of its own type, and nothing that came beside them. */
const termsOf = ({ spawner, proxyType, ...at }: PureProxyMeta): PureProxyMeta => ({
    spawner: String(spawner),
    proxyType: String(proxyType),
    spawnerIndex: Number(at.spawnerIndex ?? 0),
    creationHeight: Number(at.creationHeight ?? 0),
    creationExtrinsicIndex: Number(at.creationExtrinsicIndex ?? 0),
});

/** Who acts for a pure proxy beside the multisig that controls it, or why it stays out of the wallet. */
async function standingOf(
    { address, meta }: SharedPureProxy,
    multisigAddress: string,
    rpcEndpoint: string,
): Promise<string[] | LeftOutPureProxy['reason']> {
    if (!(await isPureProxyOf(rpcEndpoint, address, meta))) return 'terms';
    const controllers = new Set((await queryChainProxies(rpcEndpoint, address)).map(({ delegate }) => delegate));
    const others = [...controllers].filter((controller) => !accountAddressesEqual(controller, multisigAddress));
    return others.length < controllers.size ? others : 'controller';
}

/** The pure proxies of a setup, as the chain knows them now. Without an endpoint of its network, none can be read. */
export async function readSharedPureProxies(
    { multisigAddress, linkedPureProxies = [] }: DecryptedMultisigSetup,
    rpcEndpoint: string | null,
): Promise<{ controlled: SharedPureProxy[]; leftOut: LeftOutPureProxy[]; otherControllers: OtherControllers[] }> {
    const named = linkedPureProxies.map(({ address, label, meta }) => ({ address, label, meta: termsOf(meta) }));
    const read = await mapWithConcurrency(named, PARALLEL_READS, async (pure) =>
        rpcEndpoint === null
            ? ('unread' as const)
            : withTimeout(standingOf(pure, multisigAddress, rpcEndpoint), RPC_TIMEOUT_MS, 'Shared pure proxy'),
    );
    const controlled: SharedPureProxy[] = [];
    const leftOut: LeftOutPureProxy[] = [];
    const otherControllers: OtherControllers[] = [];
    named.forEach((pure, i) => {
        const answer = read[i];
        const standing = answer.status === 'fulfilled' ? answer.value : 'unread';
        if (typeof standing === 'string') return void leftOut.push({ address: pure.address, reason: standing });
        controlled.push(pure);
        if (standing.length > 0) otherControllers.push({ address: pure.address, controllers: standing });
    });
    return { controlled, leftOut, otherControllers };
}

/** The calls whose bytes make the hash they come under, by that hash. */
export function callsOfTheirHash(calls: (readonly [callHash: string, callDataHex: string])[]): Record<string, string> {
    return Object.fromEntries(
        calls
            .filter(([callHash, callDataHex]) => makesCallHash(callDataHex, callHash))
            .map(([callHash, callDataHex]) => [callHash.toLowerCase(), callDataHex]),
    );
}
