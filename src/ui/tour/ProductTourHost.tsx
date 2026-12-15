/**
 * App-level product tour host.
 */
import { useEffect } from 'preact/hooks';
import { ProductTourOverlay } from './ProductTourOverlay';
import { useProductTour } from './useProductTour';
import { currentScreen } from '../lib/navigate';
import { activeAccount, pendingTabVisible, walletState } from '../lib/store';
import { productTourSuppressed } from './tourSuppression';
import { clearHomeFirstAccountTourPending, isHomeFirstAccountTourPending } from './tourTriggers';
import { useTranslation } from '../../i18n/useTranslation';
import { webext } from '../../platform/browser';
import { hasAccountDetails } from '../lib/account-details-navigation';
import { hasCapability } from '../../domain/capabilities';
import { isLedger, isMultisig, isPureProxy, isQrSigner, isWatchOnly } from '../../shared/types';
import type { ProductTourId, ProductTourRunMode, ProductTourStep } from './tourTypes';
import { WALLET_REFERENCE_TOURS } from './tourRegistry';
import { consumeProductTourReplayRequest, productTourReplayRequest } from './tourReplay';

const FALLBACK_ICON_URL = '/icons/icon-128.png';

interface ActiveTourState {
    id: ProductTourId;
    active: boolean;
    isIntro: boolean;
    currentStep: ProductTourStep | null;
    currentIndex: number;
    totalSteps: number;
    introTitleKey: string | null;
    introBodyKey: string | null;
    runMode: ProductTourRunMode | null;
    next: () => void;
    back: () => void;
    skip: () => void;
    skipMissingTarget: () => void;
    completeIntro: () => void;
}

function resolveHomeAccountControlsBodyKey(): string {
    const account = activeAccount.value;
    const state = walletState.value;
    if (!account) return 'homeFirstAccount.controls.body.software';
    if (isLedger(account)) return 'homeFirstAccount.controls.body.ledger';
    if (isQrSigner(account)) return 'homeFirstAccount.controls.body.vault';
    if (isMultisig(account)) return 'homeFirstAccount.controls.body.multisig';
    if (isPureProxy(account)) return 'homeFirstAccount.controls.body.proxy';
    if (hasAccountDetails(account, { proxyRelationships: state.proxyRelationships })) {
        return 'homeFirstAccount.controls.body.details';
    }
    return 'homeFirstAccount.controls.body.software';
}

function resolveHomeAccountOverviewBodyKey(): string {
    const account = activeAccount.value;
    const state = walletState.value;
    if (!account || !hasAccountDetails(account, { proxyRelationships: state.proxyRelationships })) {
        return 'homeFirstAccount.overview.body.base';
    }
    return 'homeFirstAccount.overview.body.withDetails';
}

function resolveHomePrimaryActionsBodyKey(): string {
    const account = activeAccount.value;
    if (!account || isWatchOnly(account) || !hasCapability(account, 'can_sign')) {
        return 'homeFirstAccount.actions.body.limited';
    }
    return 'homeFirstAccount.actions.body.default';
}

function resolveStepBodyKey(step: ProductTourStep | null): string | null {
    if (!step) return null;
    if (step.bodyVariant === 'homeAccountControls') return resolveHomeAccountControlsBodyKey();
    if (step.bodyVariant === 'homeAccountOverview') return resolveHomeAccountOverviewBodyKey();
    if (step.bodyVariant === 'homePrimaryActions') return resolveHomePrimaryActionsBodyKey();
    return step.bodyKey;
}

function completeHomePendingIfNeeded(activeTour: ActiveTourState): void {
    if (activeTour.id !== 'homeFirstAccount' || activeTour.runMode !== 'automatic') return;
    clearHomeFirstAccountTourPending();
}

export function ProductTourHost() {
    const { t } = useTranslation('tour');
    const iconUrl =
        typeof webext?.runtime?.getURL === 'function' ? webext.runtime.getURL('icons/icon-128.png') : FALLBACK_ICON_URL;
    const screen = currentScreen.value;
    const state = walletState.value;
    const account = activeAccount.value;
    const suppressed = productTourSuppressed.value;
    const firstLaunchEnabled = screen === 'welcome' && !suppressed;
    const walletReference = WALLET_REFERENCE_TOURS.find(({ rootScreen }) => rootScreen === screen);
    const walletTourId = walletReference?.tourId ?? 'homeFirstAccount';
    const replayRequest = productTourReplayRequest.value;
    const replayRootScreen = replayRequest
        ? WALLET_REFERENCE_TOURS.find(({ tourId }) => tourId === replayRequest.tourId)?.rootScreen
        : undefined;
    const walletReady = state.hasVault && !state.isLocked && !state.devModeExpiredNotice && !suppressed;
    const manualRequestMatchesRoot = replayRequest?.tourId === walletTourId;
    const homeStartEligible =
        walletTourId !== 'homeFirstAccount' ||
        (Boolean(account) && (isHomeFirstAccountTourPending() || manualRequestMatchesRoot));
    const pendingStartEligible = walletTourId !== 'pending' || pendingTabVisible.value;
    const walletStartEligible = walletReady && homeStartEligible && pendingStartEligible;

    useEffect(() => {
        if (!replayRequest || !replayRootScreen || screen === replayRootScreen) return;
        consumeProductTourReplayRequest(replayRequest);
    }, [replayRequest, replayRootScreen, screen]);

    const firstLaunchTour = useProductTour('firstLaunch', firstLaunchEnabled);
    const walletTour = useProductTour(
        walletTourId,
        Boolean(walletReference) && !firstLaunchTour.active,
        walletStartEligible && !firstLaunchTour.active,
    );
    const activeTour: ActiveTourState | null = firstLaunchTour.active
        ? { id: 'firstLaunch', ...firstLaunchTour }
        : walletTour.active
          ? { id: walletTourId, ...walletTour }
          : null;

    if (!activeTour) return null;
    if (state.devModeExpiredNotice && activeTour.id !== 'firstLaunch') return null;

    const titleKey = activeTour.isIntro ? activeTour.introTitleKey : activeTour.currentStep?.titleKey;
    const bodyKey = activeTour.isIntro ? activeTour.introBodyKey : resolveStepBodyKey(activeTour.currentStep);
    if (!titleKey || !bodyKey) return null;

    const handleNext = () => {
        if (activeTour.currentIndex === activeTour.totalSteps - 1) {
            completeHomePendingIfNeeded(activeTour);
        }
        activeTour.next();
    };
    const handleSkip = () => {
        completeHomePendingIfNeeded(activeTour);
        activeTour.skip();
    };
    const handleMissingTarget = () => {
        if (activeTour.currentIndex === activeTour.totalSteps - 1) {
            completeHomePendingIfNeeded(activeTour);
        }
        activeTour.skipMissingTarget();
    };

    return (
        <ProductTourOverlay
            step={activeTour.currentStep}
            title={t(titleKey)}
            body={t(bodyKey)}
            isIntro={activeTour.isIntro}
            introLogoSrc={iconUrl}
            introLogoAlt="Taoswap Wallet"
            currentIndex={activeTour.currentIndex}
            totalSteps={activeTour.totalSteps}
            skipLabel={t('common.skip')}
            startLabel={t('common.start')}
            backLabel={t('common:back')}
            nextLabel={t('common.next')}
            doneLabel={t('common.done')}
            onBack={activeTour.back}
            onNext={handleNext}
            onSkip={handleSkip}
            onMissingTarget={handleMissingTarget}
            onIntroDone={activeTour.completeIntro}
        />
    );
}
