/**
 * Popup screen: ClaimRoot, what each validator's basket owes the account and the claim that stakes it on root.
 */
import { useCallback, useEffect, useState } from 'preact/hooks';
import {
    activeAccount,
    displayCurrency,
    newOperationCallData,
    newOperationPrefilledType,
    newOperationPureProxy,
    newOperationRegularProxy,
    selectAccount,
    showBalances,
    taoPriceInFiat,
    walletState,
} from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { pop, push, swap } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { AccountPickerSection } from '../../components/AccountPickerSection';
import { AlertSheet } from '../../components/AlertSheet';
import { ListRow, ListRowButton } from '../../components/SurfaceButton';
import { Identicon, OrbitSpinner } from '../../components/ui';
import { ChevronRightIcon } from '../../components/icons';
import { maskedValue } from '../../lib/balance-display';
import { truncateMiddle } from '../../lib/format';
import { claimCost, claimNotes, claimVerdict, claimWay, type ClaimWay } from '../../lib/root-claim';
import { proxyRelationshipsFingerprint } from '../../../domain/proxy';
import { RAO_PER_TAO, ROOT_SUBNET } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import type { RootClaim, VaultAccountPublicInfo } from '../../../shared/types';
import { ClaimRootReview } from './ClaimRootReview';

export function ClaimRoot() {
    const { t } = useTranslation('staking');
    const account = activeAccount.value;
    const address = account?.address;
    const state = walletState.value;
    const genesisHash = state.network.genesisHash;
    const proxies = proxyRelationshipsFingerprint(state.proxyRelationships ?? []);
    const [claims, setClaims] = useState<RootClaim[] | null>(null);
    const [way, setWay] = useState<ClaimWay | null>(null);
    const [costRao, setCostRao] = useState<bigint | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [reviewed, setReviewed] = useState<{ account: VaultAccountPublicInfo; claim: RootClaim } | null>(null);
    const [proposed, setProposed] = useState<RootClaim | null>(null);

    useEffect(() => {
        setClaims(null);
        setWay(null);
        setCostRao(null);
        setReviewed(null);
        setProposed(null);
    }, [address, genesisHash]);

    useEffect(() => {
        if (!address) return;
        let cancelled = false;
        setFailed(false);
        const load = async () => {
            const [read, model] = await Promise.all([
                sendMessage('get_root_claims', { address }),
                sendMessage('get_staking_execution_model', {
                    operation: 'claim',
                    selectedNetuid: ROOT_SUBNET.netuid,
                    selectedAccountAddress: address,
                }),
            ]);
            if (cancelled) return;
            const found = claimWay(model);
            setClaims(read);
            setWay(found);
            const first = read.find(({ claimableRao }) => claimableRao !== '0');
            if (!first || !(found.kind === 'direct' || found.kind === 'proxy')) return;
            // The same for all while every basket is under the runtime's `root_claim_hotkey_min_declared_weight`,
            // and the review asks for its own.
            const fee = await sendMessage('estimate_claim_root_fee', {
                fromAddress: found.kind === 'proxy' ? found.routes[0].executionSignerAddress : address,
                selectedExecutionRouteId: found.kind === 'proxy' ? found.routes[0].id : undefined,
                hotkey: first.hotkey,
            }).catch((err) => debug('[claim-root]', 'fee estimate failed', errDetail(err)));
            if (!cancelled) setCostRao(fee ? claimCost(fee) : null);
        };
        load().catch((err) => {
            debug('[claim-root]', 'load failed', errDetail(err));
            if (!cancelled) setFailed(true);
        });
        return () => {
            cancelled = true;
        };
    }, [address, genesisHash, attempt, proxies]);

    const closeReview = useCallback(
        (claimed: boolean) => {
            const left = claims?.some(
                ({ hotkey, claimableRao }) => hotkey !== reviewed?.claim.hotkey && claimableRao !== '0',
            );
            setReviewed(null);
            if (claimed && !left) return pop();
            if (claimed) setClaims(null);
            setAttempt((count) => count + 1);
        },
        [claims, reviewed],
    );

    if (!account) return null;

    if (reviewed && (way?.kind === 'direct' || way?.kind === 'proxy')) {
        return <ClaimRootReview {...reviewed} routes={way.kind === 'proxy' ? way.routes : []} onClose={closeReview} />;
    }

    const amount = (rao: string) =>
        maskedValue(
            showBalances.value,
            Number(rao) / Number(RAO_PER_TAO),
            taoPriceInFiat.value,
            false,
            displayCurrency.value,
            state.fiatCurrency,
            true,
            4,
        );

    const proposeToMultisig = () => {
        if (!proposed || way?.kind !== 'multisig') return;
        newOperationPrefilledType.value = 'raw';
        newOperationCallData.value = proposed.callDataHex;
        newOperationPureProxy.value = way.redirectKind === 'pure_proxy_owned_by_multisig' ? account.address : null;
        newOperationRegularProxy.value = way.redirectKind === 'proxy_owned_by_multisig' ? account.address : null;
        selectAccount(way.multisigAddress);
        swap('multisig-details');
        push('multisig-initiate');
    };

    const rowOf = (claim: RootClaim) => {
        const verdict = claimVerdict(claim, costRao);
        const note = verdict === 'pays' ? null : t(`claim.${verdict}`);
        const body = (
            <>
                <Identicon address={claim.hotkey} size={24} />
                <div class="u-flex-1 u-min-w-0">
                    <div class="u-text-base u-role-display u-truncate">
                        {claim.name || truncateMiddle(claim.hotkey, 8, 6)}
                    </div>
                    {note && <div class="u-text-xs u-color-3">{note}</div>}
                </div>
                <div
                    class={`u-text-base u-role-display u-text-right u-nowrap${verdict === 'tooLittle' ? ' u-color-3' : ''}`}
                >
                    {amount(verdict === 'tooLittle' ? claim.accruedRao : claim.claimableRao)}
                </div>
            </>
        );
        if (verdict === 'tooLittle' || !way || way.kind === 'none') {
            return (
                <ListRow key={claim.hotkey} style={{ padding: 'var(--sp-2)' }}>
                    {body}
                </ListRow>
            );
        }
        return (
            <ListRowButton
                key={claim.hotkey}
                onClick={() => (way.kind === 'multisig' ? setProposed(claim) : setReviewed({ account, claim }))}
            >
                {body}
                <ChevronRightIcon size={14} color="var(--text-3)" />
            </ListRowButton>
        );
    };

    return (
        <div class="screen-body">
            <Header title={t('home:tokenRewards')} onBack={() => pop()} />

            <AccountPickerSection label={t('lock:accountLabel')} sheetTitle={t('positions.selectAccount')} />

            <div class="screen-content">
                {claims === null ? (
                    <div class="center u-flex-1">{!failed && <OrbitSpinner />}</div>
                ) : claims.length === 0 ? (
                    <div class="center u-flex-1 u-flex-col u-gap-3 u-items-center u-text-center">
                        <span class="u-text-base u-role-display u-color-2">{t('claim.empty')}</span>
                        <span class="u-text-sm u-color-3">{t('claim.emptyHint')}</span>
                    </div>
                ) : (
                    <>
                        <div class="u-text-xs u-color-3 u-mb-2">
                            {t(way?.kind === 'none' ? way.reason : 'claim.hint')}
                        </div>
                        <div class="list-group">{claims.map(rowOf)}</div>
                    </>
                )}
            </div>

            <AlertSheet
                open={failed && claims === null}
                onClose={() => pop()}
                tone="warning"
                title={t('claim.loadFailed')}
                description={t('lock:lockedStake.networkError')}
                actions={[
                    { label: t('common:retry'), variant: 'primary', onClick: () => setAttempt((count) => count + 1) },
                    { label: t('common:back'), variant: 'secondary', onClick: () => pop() },
                ]}
            />

            <AlertSheet
                open={proposed !== null}
                onClose={() => setProposed(null)}
                tone="info"
                title={t(
                    way?.kind === 'multisig' && way.redirectKind !== 'direct_multisig'
                        ? 'common:multisigControlledAccountTitle'
                        : 'common:multisigAccountTitle',
                )}
                description={t('claim.multisig')}
                hint={proposed ? claimNotes(proposed).join(' ') : undefined}
                actions={[
                    { label: t('common:createOperation'), variant: 'primary', onClick: proposeToMultisig },
                    { label: t('common:cancel'), variant: 'secondary', onClick: () => setProposed(null) },
                ]}
            />
        </div>
    );
}
