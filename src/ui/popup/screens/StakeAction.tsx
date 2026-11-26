/**
 * Popup screen: StakeAction — unified Stake/Unstake/Swap.
 * Thin orchestrator: guard → provider → stage router.
 */
import { useEffect } from 'preact/hooks';
import { goBackOrHome } from '../../lib/navigate';
import { activeAccount, walletState } from '../../lib/store';
import { Header } from '../../components/Header';
import { OrbitSpinner } from '../../components/ui';
import { StakeWizardProvider, useStakeWizard } from './stake/StakeWizardContext';
import { StakeFormStep } from './stake/StakeFormStep';
import { StakeConfirmStep } from './stake/StakeConfirmStep';
import { StakeRelaySignStep } from './stake/StakeRelaySignStep';
import { StakeResultStep } from './stake/StakeResultStep';
import { i18n } from '../../../i18n';

export function StakeAction() {
    const account = activeAccount.value;
    const state = walletState.value;

    useEffect(() => {
        if (!account) goBackOrHome();
    }, [account]);

    if (!account || !state) {
        return (
            <div class="screen-body">
                <Header title={i18n.t('staking:stakedPositions')} showBack={false} />
                <div class="screen-content u-items-center u-justify-center u-text-center u-gap-3">
                    <OrbitSpinner size={48} />
                    <p class="u-text-sm u-color-2">{i18n.t('staking:loadingStaking')}</p>
                </div>
            </div>
        );
    }

    const accounts = state.accounts ?? [];

    return (
        <StakeWizardProvider account={account} walletState={state} accounts={accounts}>
            <StakeWizardRouter />
        </StakeWizardProvider>
    );
}

function StakeWizardRouter() {
    const { state } = useStakeWizard();
    switch (state.stage) {
        case 'form':
            return <StakeFormStep />;
        case 'confirm':
            return <StakeConfirmStep />;
        case 'relay-sign':
            return <StakeRelaySignStep />;
        case 'result':
            return <StakeResultStep />;
    }
}
