import { goBackOrHome } from '../../../lib/navigate';
import { OperationResultScreen } from '../../../components/OperationResultScreen';
import { buildStakeResultProps } from '../../../lib/result-builders';
import { COPY } from './stakeConstants';
import { useStakeWizard } from './StakeWizardContext';
import { useRef } from 'preact/hooks';
import { isSuccessfulReviewOperation, recordReviewPromptSuccess } from '../../../lib/review-prompt';

export function StakeResultStep() {
    const { state, derived, txOperation, walletState: ws } = useStakeWizard();
    const resultClosed = useRef(false);
    const closeResult = () => {
        if (resultClosed.current) return;
        resultClosed.current = true;
        goBackOrHome();
        if (
            derived.operation === 'swap' &&
            derived.proxyDelay === 0 &&
            txOperation?.operationId === state.activeOperationId &&
            isSuccessfulReviewOperation(txOperation)
        ) {
            recordReviewPromptSuccess();
        }
    };

    return (
        <OperationResultScreen
            {...buildStakeResultProps({
                headerTitle: COPY.resultTitle,
                viaMevShield: state.viaMevShield,
                viaProxy: derived.viaProxy,
                proxyDelay: derived.proxyDelay,
                blockTimeSeconds: ws.blockTimeSeconds,
                txHash: state.txHash || undefined,
                blockHash: state.blockHash || undefined,
                innerTxHash: state.innerTxHash || undefined,
                network: {
                    genesisHash: ws.network.genesisHash,
                    rpcEndpoint: ws.network.rpcEndpoint,
                },
                announceTitle: COPY.resultAnnouncedTitle,
                successTitle: COPY.done,
                doneLabel: COPY.done,
                onBack: closeResult,
                onDone: closeResult,
            })}
        />
    );
}
