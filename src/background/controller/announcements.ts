import { parseMetadataHex } from '../chain/metadata';
import { getFeeAuthorizationProfile, withFeeAuthorization } from './context';
/**
 * Background controller: delayed proxy announcement lifecycle (refresh, execute, cancel).
 */
import { requirePermissionCoordinator, type ControllerContext } from './context';
import type {
    NetworkConfig,
    PendingAnnouncement,
    PureProxyHoldings,
    ProxyRelationship,
    VaultAccountPublicInfo,
} from '../../shared/types';
import { KIND, resolveSignerKind } from '../../shared/types';
import type {
    RefreshAnnouncementsPayload,
    RefreshAnnouncementsResult,
    ExecuteAnnouncementPayload,
    CancelAnnouncementPayload,
    RejectAnnouncementPayload,
    CancelAnnouncementMultisigPayload,
    StartSendTaoResult,
    EstimateExecuteAnnouncementFeePayload,
    EstimateExecuteAnnouncementFeeResult,
    CacheAnnouncementCallDataPayload,
} from '../../shared/messages';
import { assertString } from '../../shared/guards';
import { ANNOUNCEMENT_GRACE_PERIOD_MS, RPC_TIMEOUT_MS, UNKNOWN_CALL_DESCRIPTION } from '../../shared/constants';
import { getFinalizedBlockHeader, type FinalizedBlockHeader } from '../rpc';
import { trackCallStart, trackCallEnd } from '../chain/transport';
import { withTimeout } from '../utils';
import { keptCall, makesCallHash } from '../call-hash';
import { assertNothingLost, pureProxiesDestroyedBy, queryChainProxies } from '../proxy-chain';
import { prepareEncryptedFeeQuote, signAndSendExtrinsic, signAndSubmitEncrypted } from '../signing/engine-papi';
import { toLedgerUserError } from '../../shared/ledger-errors';
import { enrichChainError } from '../chain-utils';
import { buildTxMessages, LEDGER_SIGNING_PROMPT } from '../../shared/tx-messages';
import { signerBehaviorByKind } from '../../shared/signer-behavior';
import { buildProgressCallback } from './tx-ops';
import {
    announcedGrant,
    decodeAnnouncementDescription,
    prepareRecoveredTransferQuote,
    assertTransferQuote,
} from './extrinsic';
import { findMultisigCallData, startMultisigOperation, assertCallDataMatchesHash } from './multisig';
import {
    addPendingAnnouncement,
    removePendingAnnouncement,
    updateAnnouncementStatus,
    removeAccountFromVault,
} from '../../domain/vault';
import { createId } from '../../shared/utils';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { debug, errDetail, catchDebug } from '../../shared/logger';
import { isAnnouncementExecutable } from '../../shared/proxy-timelock';
import { verifyInnerTx } from './mev-utils';
import { verifyInnerTransaction } from '../mev-verify';
import { getChainHandle, type ChainHandle, PALLETS, CALLS, STORAGE, RPC_METHODS } from '../chain';
import { resolveSupportedAnnouncementActions } from '../../domain/announcement-actions';
import { accountAddressesEqual, canonicalizeAccountAddress, findAccountByAddress } from '../../shared/identity';

const CANCELLATION_VERIFICATION_ERROR_KEY = 'common:announcement.cancellationVerificationFailed';
const CANCELLATION_STORAGE_VERIFICATION_ERROR_KEY = 'common:announcement.cancellationStorageVerificationFailed';
const CANCELLATION_STATE_MISMATCH_ERROR_KEY = 'common:announcement.cancellationStateMismatch';

class AnnouncementCancellationError extends Error {
    constructor(
        readonly i18nKey: string,
        technicalMessage: string,
    ) {
        super(technicalMessage);
        this.name = 'AnnouncementCancellationError';
    }
}

function announcementKey(realAddress: string, callHash: string): string {
    return `${canonicalizeAccountAddress(realAddress) ?? realAddress}:${callHash}`;
}

function networkContextSnapshot(network: NetworkConfig): NetworkConfig {
    return {
        name: network.name,
        rpcEndpoint: network.rpcEndpoint,
        genesisHash: network.genesisHash,
        chainId: network.chainId,
    };
}

function requireCurrentAnnouncementAfterAuth(
    announcements: readonly PendingAnnouncement[],
    announcementId: string,
    original: PendingAnnouncement,
    currentNetwork: NetworkConfig,
    initialNetwork: NetworkConfig,
): PendingAnnouncement {
    if (
        currentNetwork.name !== initialNetwork.name ||
        currentNetwork.rpcEndpoint !== initialNetwork.rpcEndpoint ||
        currentNetwork.genesisHash !== initialNetwork.genesisHash ||
        currentNetwork.chainId !== initialNetwork.chainId
    ) {
        throw new Error('Network changed during authentication.');
    }
    const current = announcements.find((announcement) => announcement.id === announcementId);
    if (!current) throw new Error('Announcement is no longer available after authentication.');
    if (
        current.id !== original.id ||
        !accountAddressesEqual(current.realAddress, original.realAddress) ||
        !accountAddressesEqual(current.delegateAddress, original.delegateAddress) ||
        current.callHash !== original.callHash
    ) {
        throw new Error('Announcement changed during authentication.');
    }
    return current;
}

interface AnnouncementReconcileTarget {
    delegateAddress: string;
    exactAnnouncementIds?: readonly string[];
    discoverUnknown: boolean;
    /** Discover only what the delegate announced for one of these accounts. */
    realAddresses?: readonly string[];
}

/** Who announces for an account: a pure proxy's controller, any other account itself. */
function announcingDelegate(
    account: Pick<VaultAccountPublicInfo, 'address' | 'signer'>,
    proxyRelationships: readonly ProxyRelationship[],
): string {
    if (account.signer.kind !== KIND.pure_proxy) return account.address;
    const controller = proxyRelationships.find(
        (r) => r.kind === KIND.pure_proxy && accountAddressesEqual(r.realAddress, account.address),
    );
    return controller?.delegateAddress ?? account.address;
}

/**
 * The delegates whose announcements concern `accounts`: each account's own, and those of whoever waits a delay to act for one of
 * them, since that delay is its time to reject. A delegate read only for a `stored` announcement brings in no other.
 */
export function announcementTargets(
    accounts: ReadonlyArray<Pick<VaultAccountPublicInfo, 'address' | 'signer'>>,
    proxyRelationships: readonly ProxyRelationship[],
    stored: readonly PendingAnnouncement[],
): AnnouncementReconcileTarget[] {
    const targets = new Map<string, AnnouncementReconcileTarget>();
    const keyOf = (address: string) => canonicalizeAccountAddress(address) ?? address;
    const discover = (delegateAddress: string, realAddress: string) => {
        const known = targets.get(keyOf(delegateAddress));
        if (accountAddressesEqual(delegateAddress, realAddress)) {
            targets.set(keyOf(delegateAddress), { delegateAddress, discoverUnknown: true });
        } else if (!known || known.realAddresses) {
            const realAddresses = [...new Set([...(known?.realAddresses ?? []), realAddress])];
            targets.set(keyOf(delegateAddress), { delegateAddress, discoverUnknown: true, realAddresses });
        }
    };
    for (const account of accounts) discover(announcingDelegate(account, proxyRelationships), account.address);
    for (const { delegateAddress, realAddress, delay } of proxyRelationships) {
        if (delay > 0 && findAccountByAddress(accounts, realAddress)) discover(delegateAddress, realAddress);
    }
    for (const { id, delegateAddress } of stored) {
        const known = targets.get(keyOf(delegateAddress));
        if (known?.discoverUnknown) continue;
        targets.set(keyOf(delegateAddress), {
            delegateAddress: known?.delegateAddress ?? delegateAddress,
            exactAnnouncementIds: [...new Set([...(known?.exactAnnouncementIds ?? []), id])],
            discoverUnknown: false,
        });
    }
    return [...targets.values()];
}

/** The metadata in force at a block: this handle's while the runtime is the same, since a download weighs 2 MB. */
async function readMetadataHexAt(chain: ChainHandle, blockHash: string): Promise<string> {
    const runtime = (await chain.request(RPC_METHODS.state_getRuntimeVersion, [blockHash])) as { specVersion: number };
    return runtime?.specVersion === chain.specVersion ? chain.getMetadataHex() : chain.getMetadataAtBlock(blockHash);
}

/** A missing metadata entry identifies old runtimes; a failed read never does. */
async function readAnnouncementValidFrom(chain: ChainHandle, blockHash: string): Promise<number | null> {
    const metadata = parseMetadataHex(await readMetadataHexAt(chain, blockHash));
    const proxy = metadata.unified.pallets.find((pallet) => pallet.name === PALLETS.Proxy);
    if (!proxy?.storage) throw new Error('Proxy metadata is unavailable.');
    if (!proxy.storage.items.some((entry) => entry.name === STORAGE.Proxy.AnnouncementValidFrom)) return null;
    const boundary = await chain.getStorage(PALLETS.Proxy, STORAGE.Proxy.AnnouncementValidFrom, [], blockHash);
    // OptionQuery: the runtime has not installed an invalidation boundary yet.
    if (boundary === undefined) return null;
    if (typeof boundary !== 'number' || !Number.isSafeInteger(boundary) || boundary < 0)
        throw new Error('Announcement validity boundary is unavailable.');
    return boundary;
}

const validFromByHeader = new WeakMap<FinalizedBlockHeader, Promise<number | null>>();

/** One read for every delegate reconciled against the same finalized header. */
function announcementValidFromAt(chain: ChainHandle, finalized: FinalizedBlockHeader): Promise<number | null> {
    let read = validFromByHeader.get(finalized);
    if (!read) {
        read = readAnnouncementValidFrom(chain, finalized.hash);
        validFromByHeader.set(finalized, read);
    }
    return read;
}

/** Whether a record of an announced call says what its bytes do. */
function saysTheSame(
    words: ReturnType<typeof decodeAnnouncementDescription>,
    { description, decodedArgs = [] }: PendingAnnouncement,
): boolean {
    return words.description === description && JSON.stringify(words.decodedArgs ?? []) === JSON.stringify(decodedArgs);
}

function reconciledAnnouncementStatus(
    height: number,
    delay: number,
    currentBlock: number,
    validFrom: number | null | undefined,
): PendingAnnouncement['status'] {
    if (!Number.isSafeInteger(height) || height < 0) return 'pending';
    if (validFrom !== null && validFrom !== undefined && height < validFrom) return 'invalidated';
    if (validFrom === undefined) return 'pending';
    return isAnnouncementExecutable(height, delay, currentBlock) ? 'ready' : 'pending';
}

export async function reconcileAnnouncementsForDelegate(
    ctx: ControllerContext,
    target: AnnouncementReconcileTarget,
    finalized: FinalizedBlockHeader | null,
    isCurrentNetwork: () => boolean = () => true,
): Promise<RefreshAnnouncementsResult> {
    const state = ctx.vault.requireUnlockedState();
    const rpcEndpoint = state.settings.network.rpcEndpoint;
    const currentBlock = finalized ? finalized.number : 0;
    const delegateAddress = target.delegateAddress;
    const genesisHash = state.settings.network.genesisHash;
    const isStaleNetwork = () => {
        if (!isCurrentNetwork()) return true;
        const currentState = ctx.vault.unlockedState === undefined ? state : ctx.vault.unlockedState;
        return currentState?.settings.network.genesisHash !== genesisHash;
    };

    if (isStaleNetwork()) return { announcements: [], currentBlock, removedIds: [] };

    const chain = await getChainHandle(rpcEndpoint);
    const decoded = (await chain.getStorage(
        PALLETS.Proxy,
        STORAGE.Proxy.Announcements,
        [delegateAddress],
        finalized?.hash,
    )) as [Array<{ real: string; call_hash: string; height: number }>, bigint] | undefined;
    const onChainEntries = decoded ? decoded[0] : [];
    let validFrom: number | null | undefined;
    if (finalized) {
        try {
            validFrom = await announcementValidFromAt(chain, finalized);
        } catch (err) {
            debug('[announcements]', 'announcement validity read failed', errDetail(err));
        }
    }

    const onChainMap = new Map(onChainEntries.map((e) => [announcementKey(e.real, e.call_hash), e.height]));

    const exactAnnouncementIds = target.exactAnnouncementIds ? new Set(target.exactAnnouncementIds) : null;
    const recorded = state.pendingAnnouncements.filter(
        (announcement) =>
            accountAddressesEqual(announcement.delegateAddress, delegateAddress) &&
            (!exactAnnouncementIds || exactAnnouncementIds.has(announcement.id)),
    );
    // A record that came with the bytes of another call goes, and the chain gives the announcement back.
    const mistaken = recorded.filter((ann) => ann.callDataHex && !makesCallHash(ann.callDataHex, ann.callHash));
    const vaultAnnouncements = recorded.filter((ann) => !mistaken.includes(ann));
    const updatedAnnouncements: PendingAnnouncement[] = [];
    const gracePeriodAnnouncements: PendingAnnouncement[] = [];
    const removedIds = mistaken.map(({ id }) => id);
    // Announcements whose label was re-derived from cached bytes; persisted via upsert so the
    // decoded description/args survive (updateAnnouncementStatus only touches status flags).
    const redecodedIds = new Set<string>();

    // An announced call's bytes as this wallet keeps them: the announcement's own cache, else the
    // multisig's — a multisig delegate keeps the announced call under its address when its
    // operation is opened, the only copy when another wallet gives the approval that announces.
    const announcedCallData = (callHash: string): string =>
        keptCall(state.announcementCallDataCache, callHash) ||
        findMultisigCallData(state.multisigCallDataCache, delegateAddress, callHash) ||
        '';

    let decodeChain: ChainHandle | null | undefined;
    const getDecodeChain = async (): Promise<ChainHandle | null> => {
        if (decodeChain !== undefined) return decodeChain;
        try {
            decodeChain = await getChainHandle(rpcEndpoint);
        } catch (err) {
            debug('[announcements]', 'lazy decode chain unavailable', errDetail(err));
            decodeChain = null;
        }
        return decodeChain;
    };

    for (const ann of vaultAnnouncements) {
        const key = announcementKey(ann.realAddress, ann.callHash);
        const onChainHeight = onChainMap.get(key);
        if (onChainHeight !== undefined) {
            let healed = ann;
            // Found before its bytes were at hand (discovered after another wallet's approval):
            // healed from what this wallet keeps, upserted with them.
            if (!ann.callDataHex) {
                const callDataHex = announcedCallData(ann.callHash);
                if (callDataHex) {
                    const grant = await announcedGrant(state, ann.realAddress, delegateAddress, callDataHex);
                    healed = {
                        ...ann,
                        callDataHex,
                        ...(grant ? { delay: grant.delay, proxyType: grant.proxyType } : {}),
                    };
                    redecodedIds.add(ann.id);
                }
            }
            const reader = healed.callDataHex ? await getDecodeChain() : null;
            if (reader) {
                const words = decodeAnnouncementDescription(reader, healed.callDataHex);
                if (!saysTheSame(words, healed)) {
                    healed = { ...healed, decodedArgs: undefined, ...words };
                    redecodedIds.add(ann.id);
                }
            }
            const status = reconciledAnnouncementStatus(onChainHeight, healed.delay, currentBlock, validFrom);
            updatedAnnouncements.push({
                ...healed,
                announcedAtBlock: onChainHeight,
                status: validFrom === undefined && ann.status === 'invalidated' ? 'invalidated' : status,
                confirmedOnChain: true,
            });
        } else {
            const chainProvedAbsence = currentBlock > 0 && currentBlock >= ann.announcedAtBlock;

            if (!chainProvedAbsence) {
                if (currentBlock === 0) {
                    gracePeriodAnnouncements.push({
                        ...ann,
                        status: ann.status === 'invalidated' ? 'invalidated' : 'pending',
                    });
                } else {
                    const ageMs = Date.now() - Date.parse(ann.createdAt);
                    if (ageMs < ANNOUNCEMENT_GRACE_PERIOD_MS) {
                        gracePeriodAnnouncements.push(ann);
                    } else {
                        removedIds.push(ann.id);
                    }
                }
            } else if (ann.confirmedOnChain) {
                removedIds.push(ann.id);
            } else {
                const ageMs = Date.now() - Date.parse(ann.createdAt);
                if (ageMs < ANNOUNCEMENT_GRACE_PERIOD_MS) {
                    gracePeriodAnnouncements.push(ann);
                } else {
                    removedIds.push(ann.id);
                }
            }
        }
    }

    const vaultKeys = new Set(vaultAnnouncements.map((ann) => announcementKey(ann.realAddress, ann.callHash)));

    const discoveredAnnouncements: PendingAnnouncement[] = [];
    if (target.discoverUnknown) {
        for (const entry of onChainEntries) {
            const normalizedReal = entry.real;
            if (target.realAddresses?.every((address) => !accountAddressesEqual(address, normalizedReal))) continue;
            const callHash = entry.call_hash;
            const key = announcementKey(normalizedReal, callHash);

            if (!vaultKeys.has(key)) {
                const height = entry.height;
                const callDataHex = announcedCallData(callHash);
                const rel = await announcedGrant(state, normalizedReal, delegateAddress, callDataHex);
                const delay = rel?.delay ?? 0;
                let description = '';
                let decodedArgs: Array<{ name: string; value: string }> | undefined;
                if (callDataHex) {
                    const chain = await getDecodeChain();
                    if (chain) {
                        ({ description, decodedArgs } = decodeAnnouncementDescription(chain, callDataHex));
                    }
                }
                discoveredAnnouncements.push({
                    id: createId('ann'),
                    callHash,
                    callDataHex,
                    description,
                    decodedArgs,
                    announcedAtBlock: height,
                    delay,
                    realAddress: normalizedReal,
                    delegateAddress,
                    proxyType: rel?.proxyType ?? 'Any',
                    status: reconciledAnnouncementStatus(height, delay, currentBlock, validFrom),
                    // Announced from elsewhere: the chain dates it by its block alone.
                    createdAt: new Date(
                        Date.now() - Math.max(0, currentBlock - height) * ctx.blockTimeSeconds * 1000,
                    ).toISOString(),
                    confirmedOnChain: true,
                });
            }
        }
    }

    const seenKeys = new Map<string, PendingAnnouncement>();
    const duplicateIds: string[] = [];
    for (const ann of updatedAnnouncements) {
        const key = announcementKey(ann.realAddress, ann.callHash);
        const prev = seenKeys.get(key);
        if (prev) {
            const keepPrev = prev.callDataHex && !ann.callDataHex;
            duplicateIds.push(keepPrev ? ann.id : prev.id);
            if (!keepPrev) seenKeys.set(key, ann);
        } else {
            seenKeys.set(key, ann);
        }
    }
    const allRemoveIds = [...removedIds, ...duplicateIds];

    if (isStaleNetwork()) return { announcements: [], currentBlock, removedIds: [] };

    const hasUpdates = updatedAnnouncements.some((a) => !duplicateIds.includes(a.id));
    if (hasUpdates || allRemoveIds.length > 0 || discoveredAnnouncements.length > 0) {
        await ctx.vault.patchAndPersistVault((vault) => {
            if (isStaleNetwork()) return { patched: vault, result: undefined };
            let patched = vault;
            for (const ann of updatedAnnouncements) {
                if (!duplicateIds.includes(ann.id)) {
                    // Re-decoded entries carry a new description/decodedArgs that a status-only
                    // update would drop, so upsert them; the rest flip status and sync the
                    // on-chain height, healing stale announcedAtBlock (e.g. 0 from crash-safe
                    // persistence) so the countdown and grace-period checks stay accurate.
                    patched = redecodedIds.has(ann.id)
                        ? addPendingAnnouncement(patched, ann)
                        : updateAnnouncementStatus(patched, ann.id, ann.status, true, ann.announcedAtBlock);
                }
            }
            for (const id of allRemoveIds) {
                patched = removePendingAnnouncement(patched, id);
            }
            for (const ann of discoveredAnnouncements) {
                patched = addPendingAnnouncement(patched, ann);
            }
            return { patched, result: undefined };
        });
    }

    return {
        announcements: [
            ...updatedAnnouncements.filter((a) => !duplicateIds.includes(a.id)),
            ...gracePeriodAnnouncements,
            ...discoveredAnnouncements,
        ],
        currentBlock,
        removedIds: allRemoveIds,
    };
}

export async function refreshAnnouncements(
    ctx: ControllerContext,
    payload: RefreshAnnouncementsPayload,
): Promise<RefreshAnnouncementsResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const accountAddress = assertString(payload.accountAddress, 'Account address');
    const account = findAccountByAddress(state.accounts, accountAddress);
    if (!account) throw new Error('Account not found.');

    const initialNetwork = networkContextSnapshot(state.settings.network);
    const isCurrentNetwork = () => {
        const currentState = ctx.vault.unlockedState === undefined ? state : ctx.vault.unlockedState;
        const currentNetwork = currentState?.settings.network;
        return (
            currentNetwork !== undefined &&
            currentNetwork.name === initialNetwork.name &&
            currentNetwork.rpcEndpoint === initialNetwork.rpcEndpoint &&
            currentNetwork.genesisHash === initialNetwork.genesisHash &&
            currentNetwork.chainId === initialNetwork.chainId
        );
    };
    const finalized = await getFinalizedBlockHeader(initialNetwork.rpcEndpoint, 8_000);
    const currentBlock = finalized?.number ?? 0;
    if (!isCurrentNetwork()) return { announcements: [], currentBlock, removedIds: [] };

    const targets = announcementTargets(
        [account],
        state.proxyRelationships,
        state.pendingAnnouncements.filter((ann) => accountAddressesEqual(ann.realAddress, account.address)),
    );

    const announcementsById = new Map<string, PendingAnnouncement>();
    const removedIds = new Set<string>();
    for (const target of targets) {
        if (!isCurrentNetwork()) return { announcements: [], currentBlock, removedIds: [] };
        const result = await reconcileAnnouncementsForDelegate(ctx, target, finalized, isCurrentNetwork);
        if (!isCurrentNetwork()) return { announcements: [], currentBlock, removedIds: [] };
        for (const announcement of result.announcements) announcementsById.set(announcement.id, announcement);
        for (const id of result.removedIds) removedIds.add(id);
    }
    for (const id of removedIds) announcementsById.delete(id);

    return {
        announcements: [...announcementsById.values()],
        currentBlock,
        removedIds: [...removedIds],
    };
}

export async function cacheAnnouncementCallData(
    ctx: ControllerContext,
    payload: CacheAnnouncementCallDataPayload,
): Promise<void> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();

    const bytes = hexToU8a(payload.callDataHex);
    const computedHash = u8aToHex(blake2AsU8a(bytes, 256));
    if (computedHash !== payload.callHash) {
        throw new Error('Call data does not match the announcement hash.');
    }

    const existing = state.pendingAnnouncements.find((a) => a.callHash === payload.callHash);
    if (!existing) {
        throw new Error('Announcement not found.');
    }

    let description = existing.description || '';
    let decodedArgs = existing.decodedArgs;
    // Re-derive the label when it is missing or a stale 'Unknown call' placeholder.
    if (!description || description === UNKNOWN_CALL_DESCRIPTION) {
        try {
            const chain = await getChainHandle(state.settings.network.rpcEndpoint);
            const decoded = decodeAnnouncementDescription(chain, payload.callDataHex);
            if (decoded.description) {
                description = decoded.description;
                decodedArgs = decoded.decodedArgs;
            }
        } catch (err) {
            debug('[announcements]', 'decode for announcement description failed', errDetail(err));
        }
    }

    const grant = await announcedGrant(state, existing.realAddress, existing.delegateAddress, payload.callDataHex);
    const updated: PendingAnnouncement = {
        ...existing,
        ...(grant ? { delay: grant.delay, proxyType: grant.proxyType } : {}),
        callDataHex: payload.callDataHex,
        description,
        decodedArgs,
    };

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = addPendingAnnouncement(vault, updated);
        return { patched, result: undefined };
    });
}

export async function executeAnnouncement(
    ctx: ControllerContext,
    payload: ExecuteAnnouncementPayload,
): Promise<StartSendTaoResult> {
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();
    const accountAddress = assertString(payload.accountAddress, 'Account address');
    const announcementId = assertString(payload.announcementId, 'Announcement ID');

    const account = findAccountByAddress(state.accounts, accountAddress);
    if (!account) throw new Error('Account not found.');

    const ann = state.pendingAnnouncements.find((a) => a.id === announcementId);
    if (!ann) throw new Error('Announcement not found.');

    let signerAddress: string;
    if (payload.executorAddress) {
        signerAddress = assertString(payload.executorAddress, 'Executor address');
    } else if (ann.multisigAddress) {
        signerAddress = assertString(payload.signatoryAddress, 'Signatory address');
    } else {
        signerAddress = ann.delegateAddress;
    }

    const signerAccount = state.accounts.find((a) => a.address === signerAddress);
    if (!signerAccount) throw new Error('Signer account not found.');

    const behavior = signerBehaviorByKind(resolveSignerKind(signerAccount));
    if (behavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
    }

    const transferQuote = (
        await estimateExecuteAnnouncementFee(ctx, {
            accountAddress,
            announcementId,
            executorAddress: signerAddress,
            kind: 'execute',
        })
    ).transferQuote;
    if (payload.transferQuote && !transferQuote) throw new Error('accounts:messageAuthority.changed');
    if (transferQuote) assertTransferQuote(transferQuote, payload.transferQuote);
    await assertNothingLost(state.settings.network.rpcEndpoint, ann.callDataHex, payload.givenUp);

    const adapter = ctx.createAdapterFromUnlockedState(state, signerAddress);
    const signerKind = adapter.signerKind;
    const executeMsgs = buildTxMessages('announcementExecute');
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: behavior.initialPhase,
        deadlineAt: Date.now() + adapter.signingTimeoutMs,
        message: behavior.initialMessage(executeMsgs.initialDevice) ?? executeMsgs.initial!,
    });

    void runExecuteAnnouncement(ctx, operation.operationId, {
        transferQuote,
        rpcEndpoint: state.settings.network.rpcEndpoint,
        signerAddress,
        accountAddress,
        announcementId,
        ann,
        givenUp: payload.givenUp,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}

export async function assertAnnouncedCallReady(
    chain: ChainHandle,
    ann: PendingAnnouncement,
    network: NetworkConfig,
): Promise<void> {
    assertCallDataMatchesHash(ann.callDataHex, ann.callHash);
    if (!saysTheSame(decodeAnnouncementDescription(chain, ann.callDataHex), ann))
        throw new Error('accounts:messageAuthority.changed');
    if ((await chain.request(RPC_METHODS.chain_getBlockHash, [0])) !== network.genesisHash)
        throw new Error('Network changed during authentication.');
    const blockHash = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
    if (!blockHash) throw new Error('Finalized state is unavailable.');
    const stored = (await chain.getStorage(
        PALLETS.Proxy,
        STORAGE.Proxy.Announcements,
        [ann.delegateAddress],
        blockHash,
    )) as [Array<{ real: string; call_hash: string; height: number }>, bigint] | undefined;
    const entry = stored?.[0].find(
        (entry) => accountAddressesEqual(entry.real, ann.realAddress) && entry.call_hash === ann.callHash,
    );
    if (!entry) throw new Error('Announcement no longer matches finalized chain state.');
    const validFrom = await readAnnouncementValidFrom(chain, blockHash);
    if (typeof entry.height !== 'number' || !Number.isSafeInteger(entry.height) || entry.height < 0)
        throw new Error('Announcement height is unavailable.');
    if (validFrom !== null && entry.height < validFrom) throw new Error('common:announcement.invalidated');
}

/** The pure proxies that a call was to destroy and that nobody acts for once it has run: a batch may have stopped. */
async function pureProxiesGoneWith(
    chain: ChainHandle,
    { rpcEndpoint, ann }: { rpcEndpoint: string; ann: PendingAnnouncement },
    blockHash: string | undefined,
): Promise<string[]> {
    const destroyed = await pureProxiesDestroyedBy(chain, rpcEndpoint, ann.callDataHex);
    const controllers = await Promise.all(
        destroyed.map((address) => queryChainProxies(rpcEndpoint, address, blockHash)),
    );
    return destroyed.filter((_, i) => controllers[i].length === 0);
}

async function runExecuteAnnouncement(
    ctx: ControllerContext,
    operationId: string,
    params: {
        rpcEndpoint: string;
        signerAddress: string;
        accountAddress: string;
        announcementId: string;
        ann: PendingAnnouncement;
        givenUp?: PureProxyHoldings[];
        transferQuote?: import('../../shared/messages').PreparedTransferQuote;
        adapter: import('../signing').SignerAdapter;
        network: import('../../shared/types').NetworkConfig;
    },
): Promise<void> {
    const executeMsgs = buildTxMessages('announcementExecute');
    const progressCb = buildProgressCallback(
        ctx,
        operationId,
        params.adapter.signerKind === 'ledger' ? { ...executeMsgs, signing: LEDGER_SIGNING_PROMPT } : executeMsgs,
        params.adapter.signerKind,
        params.adapter.signingTimeoutMs,
        params.ann.mevShield ? 'mevOnchain' : 'standard',
    );

    try {
        const chain = await getChainHandle(params.rpcEndpoint);
        const recheck = async () => {
            const current = ctx.vault.requireUnlockedState();
            requireCurrentAnnouncementAfterAuth(
                current.pendingAnnouncements,
                params.ann.id,
                params.ann,
                current.settings.network,
                params.network,
            );
            await assertAnnouncedCallReady(chain, params.ann, params.network);
            await assertNothingLost(params.rpcEndpoint, params.ann.callDataHex, params.givenUp);
            if (params.transferQuote) {
                const quote = (
                    await estimateExecuteAnnouncementFee(ctx, {
                        accountAddress: params.accountAddress,
                        announcementId: params.announcementId,
                        executorAddress: params.signerAddress,
                        kind: 'execute',
                    })
                ).transferQuote;
                if (!quote) throw new Error('accounts:messageAuthority.changed');
                assertTransferQuote(quote, params.transferQuote);
            }
        };
        await recheck();
        const guardedProgress: typeof progressCb = async (event) => {
            if (event.phase === 'signing_inner' || event.phase === 'signing_wrapper' || event.phase === 'submitting')
                await recheck();
            await progressCb(event);
        };
        const innerCallData = hexToU8a(params.ann.callDataHex);
        const callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy_announced, {
            delegate: { Id: params.ann.delegateAddress },
            real: { Id: params.ann.realAddress },
            force_proxy_type: params.ann.proxyType,
            call: innerCallData,
        });

        if (params.transferQuote && u8aToHex(callData) !== params.transferQuote.callDataHex)
            throw new Error('accounts:messageAuthority.changed');
        let txHash: string;
        let blockHash: string | undefined;
        let innerTxHash: string | undefined;
        let viaMevShield = false;

        if (params.ann.mevShield) {
            const isQrSigner = params.adapter.signerKind === 'qr_signer';
            const result = await signAndSubmitEncrypted(
                params.rpcEndpoint,
                params.signerAddress,
                callData,
                params.adapter,
                params.network,
                {
                    onBeforeWrapperSign: isQrSigner
                        ? () => ctx.registerQrSigningSession?.(operationId, params.adapter)
                        : undefined,
                },
                guardedProgress,
            );
            txHash = result.txHash;
            blockHash = result.blockHash;
            innerTxHash = result.innerTxHash;
            viaMevShield = true;
            try {
                await verifyInnerTx(params.rpcEndpoint, blockHash, innerTxHash, progressCb);
            } catch (innerErr) {
                debug('[announcements]', 'inner tx verification failed (wrapper succeeded)', errDetail(innerErr));
                const innerMessage = innerErr instanceof Error ? innerErr.message : 'Inner transaction failed.';
                await ctx.updateTxOperation(operationId, {
                    phase: 'error',
                    deadlineAt: undefined,
                    txHash,
                    blockHash,
                    innerTxHash,
                    viaMevShield: true,
                    innerError: innerMessage,
                    finalizationStatus: 'in_block',
                    error: innerMessage,
                });
                return;
            }
        } else {
            const result = await signAndSendExtrinsic(
                params.rpcEndpoint,
                params.signerAddress,
                callData,
                params.adapter,
                params.network,
                guardedProgress,
                { preSignCheck: recheck },
            );
            txHash = result.txHash;
            blockHash = result.blockHash;
        }

        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            deadlineAt: undefined,
            txHash,
            blockHash,
            innerTxHash,
            viaMevShield,
            message: executeMsgs.done!,
            finalizationStatus: 'in_block',
            error: undefined,
        });

        try {
            const destroyed = await pureProxiesGoneWith(chain, params, blockHash).catch((error): string[] => {
                debug('[announcements]', 'read of what the call destroyed failed', errDetail(error));
                return [];
            });
            if (destroyed.length > 0) {
                await requirePermissionCoordinator(ctx).mutate((vault) => {
                    let patched = removePendingAnnouncement(vault, params.announcementId);
                    for (const address of destroyed) {
                        if (findAccountByAddress(patched.accounts, address)) {
                            patched = removeAccountFromVault(patched, address, true);
                        }
                    }
                    return { patched, result: undefined };
                });
            } else {
                await ctx.vault.patchAndPersistVault((vault) => ({
                    patched: removePendingAnnouncement(vault, params.announcementId),
                    result: undefined,
                }));
            }
        } catch (error) {
            debug('[announcements]', 'best-effort local cleanup after execute failed', errDetail(error));
        }

        try {
            const state = ctx.vault.unlockedState;
            if (state) {
                void ctx.vault
                    .updatePureProxyCacheForAddress(params.ann.realAddress, state.settings.network.rpcEndpoint)
                    .catch(catchDebug('[announcements]', 'best-effort vault sync failed'));
            }
        } catch (err) {
            debug('[announcements]', 'post-execute cache update failed', errDetail(err));
        }
    } catch (error) {
        debug('[announcements]', 'execute announcement failed', errDetail(error));
        const mapped = params.adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        const rawMessage =
            mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Execute failed.';
        const message = enrichChainError(rawMessage);
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            deadlineAt: undefined,
            finalizationStatus: 'failed',
            error: message,
        });
    } finally {
        const active = ctx.vault.unlockedState?.settings.network;
        if (active?.genesisHash === params.network.genesisHash && active.rpcEndpoint === params.rpcEndpoint) {
            try {
                await ctx.reconcileActivePending();
            } catch (error) {
                debug('[announcements]', 'post-execution reconciliation failed', errDetail(error));
            }
        }
    }
}

export async function cancelAnnouncement(
    ctx: ControllerContext,
    payload: CancelAnnouncementPayload,
): Promise<StartSendTaoResult> {
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();
    const accountAddress = assertString(payload.accountAddress, 'Account address');
    const announcementId = assertString(payload.announcementId, 'Announcement ID');

    const account = state.accounts.find((a) => a.address === accountAddress);
    if (!account) throw new Error('Account not found.');

    let ann = state.pendingAnnouncements.find((a) => a.id === announcementId);
    if (!ann) throw new Error('Announcement not found.');
    const initialNetwork = networkContextSnapshot(state.settings.network);

    const actions = resolveSupportedAnnouncementActions(ann, state.accounts);
    if (actions.withdraw?.route !== 'direct') throw new Error('Direct announcement withdrawal is unavailable.');
    const signerAddress = actions.withdraw.signerAddress;
    let signerAccount = state.accounts.find((a) => a.address === signerAddress);
    if (!signerAccount) throw new Error('Delegate account not found.');

    const initialCancelBehavior = signerBehaviorByKind(resolveSignerKind(signerAccount));
    if (initialCancelBehavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
        ann = requireCurrentAnnouncementAfterAuth(
            state.pendingAnnouncements,
            announcementId,
            ann,
            state.settings.network,
            initialNetwork,
        );
        const currentActions = resolveSupportedAnnouncementActions(ann, state.accounts);
        if (
            currentActions.withdraw?.route !== 'direct' ||
            !accountAddressesEqual(currentActions.withdraw.signerAddress, signerAddress)
        ) {
            throw new Error('Direct announcement withdrawal is no longer available.');
        }
        signerAccount = state.accounts.find((a) => a.address === signerAddress);
        if (!signerAccount) throw new Error('Delegate account not found.');
    }

    const cancelBehavior = signerBehaviorByKind(resolveSignerKind(signerAccount));
    const adapter = ctx.createAdapterFromUnlockedState(state, signerAddress);
    const signerKind = adapter.signerKind;
    const cancelMsgs = buildTxMessages('announcementCancel');
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind,
        phase: cancelBehavior.initialPhase,
        deadlineAt: Date.now() + adapter.signingTimeoutMs,
        message: cancelBehavior.initialMessage(cancelMsgs.initialDevice) ?? cancelMsgs.initial!,
    });

    void runDirectAnnouncementCancellation(ctx, operation.operationId, {
        action: 'withdraw',
        rpcEndpoint: state.settings.network.rpcEndpoint,
        signerAddress,
        accountAddress,
        announcementId,
        ann,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}

export async function rejectAnnouncement(
    ctx: ControllerContext,
    payload: RejectAnnouncementPayload,
): Promise<StartSendTaoResult> {
    ctx.requireInitialized();
    let state = ctx.vault.requireUnlockedState();
    const accountAddress = assertString(payload.accountAddress, 'Account address');
    const announcementId = assertString(payload.announcementId, 'Announcement ID');
    let ann = state.pendingAnnouncements.find((a) => a.id === announcementId);
    if (!ann) throw new Error('Announcement not found.');
    const initialNetwork = networkContextSnapshot(state.settings.network);
    if (!accountAddressesEqual(accountAddress, ann.realAddress)) {
        throw new Error('Account is not the announcement real account.');
    }

    const actions = resolveSupportedAnnouncementActions(ann, state.accounts);
    if (!actions.reject) throw new Error('Direct announcement rejection is unavailable.');
    const signerAddress = actions.reject.signerAddress;
    let signerAccount = state.accounts.find((account) => account.address === signerAddress);
    if (!signerAccount) throw new Error('Real account not found.');

    const initialRejectBehavior = signerBehaviorByKind(resolveSignerKind(signerAccount));
    if (initialRejectBehavior.needsAuth) {
        await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
        state = ctx.vault.requireUnlockedState();
        ann = requireCurrentAnnouncementAfterAuth(
            state.pendingAnnouncements,
            announcementId,
            ann,
            state.settings.network,
            initialNetwork,
        );
        const currentActions = resolveSupportedAnnouncementActions(ann, state.accounts);
        if (!currentActions.reject || !accountAddressesEqual(currentActions.reject.signerAddress, signerAddress)) {
            throw new Error('Direct announcement rejection is no longer available.');
        }
        signerAccount = state.accounts.find((account) => account.address === signerAddress);
        if (!signerAccount) throw new Error('Real account not found.');
    }

    const rejectBehavior = signerBehaviorByKind(resolveSignerKind(signerAccount));
    const adapter = ctx.createAdapterFromUnlockedState(state, signerAddress);
    const rejectMsgs = buildTxMessages('announcementCancel');
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind: adapter.signerKind,
        phase: rejectBehavior.initialPhase,
        deadlineAt: Date.now() + adapter.signingTimeoutMs,
        message: rejectBehavior.initialMessage(rejectMsgs.initialDevice) ?? rejectMsgs.initial!,
    });

    void runDirectAnnouncementCancellation(ctx, operation.operationId, {
        action: 'reject',
        rpcEndpoint: state.settings.network.rpcEndpoint,
        signerAddress,
        accountAddress,
        announcementId,
        ann,
        adapter,
        network: state.settings.network,
    });

    return { operationId: operation.operationId };
}

async function runDirectAnnouncementCancellation(
    ctx: ControllerContext,
    operationId: string,
    params: {
        action: 'withdraw' | 'reject';
        rpcEndpoint: string;
        signerAddress: string;
        accountAddress: string;
        announcementId: string;
        ann: PendingAnnouncement;
        adapter: import('../signing').SignerAdapter;
        network: import('../../shared/types').NetworkConfig;
    },
): Promise<void> {
    try {
        const chain = await getChainHandle(params.rpcEndpoint);
        const callData =
            params.action === 'reject'
                ? chain.buildCall(PALLETS.Proxy, CALLS.Proxy.reject_announcement, {
                      delegate: { Id: params.ann.delegateAddress },
                      call_hash: params.ann.callHash,
                  })
                : chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_announcement, {
                      real: { Id: params.ann.realAddress },
                      call_hash: params.ann.callHash,
                  });

        const cancelMsgs = buildTxMessages('announcementCancel');
        const result = await signAndSendExtrinsic(
            params.rpcEndpoint,
            params.signerAddress,
            callData,
            params.adapter,
            params.network,
            buildProgressCallback(
                ctx,
                operationId,
                params.adapter.signerKind === 'ledger' ? { ...cancelMsgs, signing: LEDGER_SIGNING_PROMPT } : cancelMsgs,
            ),
        );

        if (!result.blockHash) {
            throw new AnnouncementCancellationError(
                CANCELLATION_VERIFICATION_ERROR_KEY,
                'Cancellation transaction has no inclusion block hash.',
            );
        }
        const verification = await verifyInnerTransaction(chain, result.blockHash, result.txHash);
        if (!verification.found || !verification.success) {
            const technicalDetail = verification.error
                ? `Cancellation transaction verification failed: ${verification.error}`
                : verification.found
                  ? 'Cancellation transaction has no exact-index System.ExtrinsicSuccess event.'
                  : 'Cancellation transaction was not found in its reported inclusion block.';
            throw new AnnouncementCancellationError(CANCELLATION_VERIFICATION_ERROR_KEY, technicalDetail);
        }

        let stored: [Array<{ real: string; call_hash: string }>, bigint] | undefined;
        try {
            stored = (await chain.getStorage(
                PALLETS.Proxy,
                STORAGE.Proxy.Announcements,
                [params.ann.delegateAddress],
                result.blockHash,
            )) as [Array<{ real: string; call_hash: string }>, bigint] | undefined;
        } catch (error) {
            debug('[announcements]', 'post-cancellation storage verification failed', errDetail(error));
            throw new AnnouncementCancellationError(
                CANCELLATION_STORAGE_VERIFICATION_ERROR_KEY,
                `Unable to verify announcement storage at the inclusion block: ${String(error)}`,
            );
        }
        const remains = (stored?.[0] ?? []).some(
            (entry) =>
                accountAddressesEqual(entry.real, params.ann.realAddress) && entry.call_hash === params.ann.callHash,
        );
        if (remains) {
            throw new AnnouncementCancellationError(
                CANCELLATION_STATE_MISMATCH_ERROR_KEY,
                'The exact announcement remains in storage at the cancellation inclusion block.',
            );
        }

        await ctx.updateTxOperation(operationId, {
            phase: 'done',
            deadlineAt: undefined,
            txHash: result.txHash,
            blockHash: result.blockHash,
            blockNumber: result.blockNumber,
            message: cancelMsgs.done!,
            finalizationStatus: 'in_block',
            error: undefined,
        });

        await ctx.vault
            .patchAndPersistVault((vault) => {
                const patched = removePendingAnnouncement(vault, params.announcementId);
                return { patched, result: undefined };
            })
            .catch(catchDebug('[announcements]', 'post-cancellation local cleanup failed'));
    } catch (error) {
        debug('[announcements]', `${params.action} announcement failed`, errDetail(error));
        const i18nKey = error instanceof AnnouncementCancellationError ? error.i18nKey : undefined;
        const mapped = params.adapter.signerKind === 'ledger' ? toLedgerUserError(error) : error;
        const message =
            i18nKey ??
            (mapped instanceof Error
                ? ((mapped as Error & { i18nKey?: string }).i18nKey ?? mapped.message)
                : 'Cancel failed.');
        await ctx.updateTxOperation(operationId, {
            phase: 'error',
            deadlineAt: undefined,
            finalizationStatus: 'failed',
            error: message,
        });
    }
}

export async function cancelAnnouncementMultisig(
    ctx: ControllerContext,
    payload: CancelAnnouncementMultisigPayload,
): Promise<StartSendTaoResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const multisigAddress = assertString(payload.multisigAddress, 'Multisig address');
    const pureProxyAddress = assertString(payload.pureProxyAddress, 'Pure Proxy address');
    const announcementId = assertString(payload.announcementId, 'Announcement ID');
    const signatoryAddress = assertString(payload.signatoryAddress, 'Signatory address');

    const multisigAccount = findAccountByAddress(state.accounts, multisigAddress);
    if (!multisigAccount || multisigAccount.signer.kind !== KIND.multisig) {
        throw new Error('Multisig account not found.');
    }

    const pureAccount = findAccountByAddress(state.accounts, pureProxyAddress);
    if (!pureAccount) throw new Error('Pure Proxy account not found.');

    const ann = state.pendingAnnouncements.find((a) => a.id === announcementId);
    if (!ann) throw new Error('Announcement not found.');

    const chain = await getChainHandle(state.settings.network.rpcEndpoint);
    const innerCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_announcement, {
        real: { Id: pureAccount.address },
        call_hash: ann.callHash,
    });

    return startMultisigOperation(
        ctx,
        {
            multisigAddress: multisigAccount.address,
            signatoryAddress,
            operationType: 'raw',
            params: { callDataHex: u8aToHex(innerCallData) },
            password: payload.password,
            passkeyPrfOutput: payload.passkeyPrfOutput,
        },
        announcementId,
    );
}

export async function estimateExecuteAnnouncementFee(
    ctx: ControllerContext,
    payload: EstimateExecuteAnnouncementFeePayload,
): Promise<EstimateExecuteAnnouncementFeeResult> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const announcementId = assertString(payload.announcementId, 'Announcement ID');

    const ann = state.pendingAnnouncements.find((a: PendingAnnouncement) => a.id === announcementId);
    if (!ann) throw new Error('Announcement not found.');

    let signerAddress: string;
    if (payload.kind === 'reject') {
        const actions = resolveSupportedAnnouncementActions(ann, state.accounts);
        if (!accountAddressesEqual(payload.accountAddress, ann.realAddress) || !actions.reject) {
            throw new Error('Direct announcement rejection is unavailable.');
        }
        signerAddress = actions.reject.signerAddress;
    } else if (payload.kind === 'cancel') {
        const actions = resolveSupportedAnnouncementActions(ann, state.accounts);
        if (!actions.withdraw) throw new Error('Announcement withdrawal is unavailable.');
        signerAddress =
            actions.withdraw.route === 'multisig'
                ? assertString(payload.executorAddress, 'Signatory address')
                : actions.withdraw.signerAddress;
    } else {
        signerAddress = payload.executorAddress ?? ann.delegateAddress;
    }
    trackCallStart();
    try {
        const chain = await getChainHandle(state.settings.network.rpcEndpoint);
        let callData: Uint8Array;
        if (payload.kind === 'cancel') {
            callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_announcement, {
                real: { Id: ann.realAddress },
                call_hash: ann.callHash,
            });
        } else if (payload.kind === 'reject') {
            callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.reject_announcement, {
                delegate: { Id: ann.delegateAddress },
                call_hash: ann.callHash,
            });
        } else {
            await assertAnnouncedCallReady(chain, ann, state.settings.network);
            const innerCallData = hexToU8a(ann.callDataHex);
            callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy_announced, {
                delegate: { Id: ann.delegateAddress },
                real: { Id: ann.realAddress },
                force_proxy_type: ann.proxyType,
                call: innerCallData,
            });
        }
        const transferQuote =
            !ann.mevShield && payload.kind !== 'cancel' && payload.kind !== 'reject'
                ? await prepareRecoveredTransferQuote(
                      ctx,
                      signerAddress,
                      ann.realAddress,
                      ann.callDataHex,
                      u8aToHex(callData),
                  )
                : undefined;
        if (transferQuote) return { estimatedFeeRao: transferQuote.feeRao, transferQuote };
        const { payload: signerPayload } = await chain.getSignerPayload(callData, signerAddress);
        const fee = await withTimeout(
            chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload)),
            RPC_TIMEOUT_MS,
            'Announcement fee estimation',
        );
        let estimatedFeeRao = fee.toString();

        let estimatedWrapperFeeRao: string | undefined;
        if (ann.mevShield && payload.kind !== 'cancel' && payload.kind !== 'reject') {
            try {
                const quote = await withTimeout(
                    prepareEncryptedFeeQuote(chain, state.settings.network.rpcEndpoint, signerAddress, callData, {
                        authorizationProfile: getFeeAuthorizationProfile(ctx, signerAddress),
                    }),
                    RPC_TIMEOUT_MS,
                    'MEV Shield wrapper fee estimation',
                );
                estimatedFeeRao = (
                    await withTimeout(
                        chain.getFeeEstimate(quote.innerPayload),
                        RPC_TIMEOUT_MS,
                        'Announcement inner fee estimation',
                    )
                ).toString();
                estimatedWrapperFeeRao = quote.wrapperFee.toString();
            } catch (err) {
                debug('[announcements]', 'mevShield fee estimate unavailable', errDetail(err));
            }
        }

        return { estimatedFeeRao, estimatedWrapperFeeRao, transferQuote };
    } finally {
        trackCallEnd();
    }
}
