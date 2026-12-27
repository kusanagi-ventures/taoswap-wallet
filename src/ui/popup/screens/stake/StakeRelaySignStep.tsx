import { Header } from '../../../components/Header';
import { Button } from '../../../components/ui';
import { WizardSteps } from '../../../components/WizardSteps';
import { WarningCallout } from '../../../components/WarningCallout';
import { TxProgressInline } from '../../../components/TxProgressInline';
import { QrSigningFlow } from '../../../components/QrSigningFlow';
import { DeviceErrorSheet } from '../../../components/DeviceErrorSheet';
import { AccountInfoCard } from '../../../approval/screens/sign-wizard/AccountInfoCard';
import { signerButtonVariant, signerButtonIcon } from '../../../lib/signer-ui';
import { BUTTON_LABEL_SIGN_LEDGER } from '../../../../shared/tx-messages';
import { resolveTranslation } from '../../../../i18n/resolve-translation';
import { COPY } from './stakeConstants';
import { useStakeWizard } from './StakeWizardContext';

export function StakeRelaySignStep() {
    const {
        state,
        data,
        derived,
        submit,
        accounts,
        deviceError,
        errorCode,
        txOperation,
        showQrFlow,
        uosPayloadHex,
        regeneratePayload,
        payloadFetchError,
        retryFetchPayload,
    } = useStakeWizard();

    // Asked of the device or on its way, it can still go through: back on the review, it would be confirmed once more.
    const phase = txOperation?.phase;
    const isUnderWay = phase === 'submitting' || phase === 'in_block' || (state.relaySignStarted && phase !== 'error');
    const wrapperAccountLabel = derived.isWrapperRelay ? COPY.relayAccountLabel : COPY.signerLabel;
    const wrapperBalanceRao = derived.isWrapperRelay ? data.personalRelayBalanceRao : data.senderBalanceRao;

    return (
        <div class="screen-body">
            <Header
                title={derived.wrapperTitle}
                showBack={isUnderWay ? false : undefined}
                onBack={submit.handleRelaySignBack}
            />
            <div class="screen-content u-flex-col u-gap-3">
                <WizardSteps steps={derived.wizardSteps} currentIndex={derived.wizardIndex} />

                <WarningCallout messages={[COPY.relaySignDesc]} />

                {derived.wrapperAccount && (
                    <div class="u-flex-col u-gap-1">
                        <div class="form-label">{wrapperAccountLabel}</div>
                        <div class="confirm-info-card">
                            <AccountInfoCard
                                address={derived.wrapperAccount.address}
                                accounts={accounts}
                                balanceRao={wrapperBalanceRao}
                            />
                        </div>
                    </div>
                )}

                {!showQrFlow && (!derived.isWrapperLedger || state.relaySignStarted) && (
                    <TxProgressInline txOperation={txOperation ?? null} />
                )}

                {showQrFlow && uosPayloadHex && state.activeOperationId && (
                    <QrSigningFlow
                        uosPayloadHex={uosPayloadHex}
                        requestId={state.activeOperationId}
                        onCancel={submit.handleRelaySignBack}
                        onBack={submit.handleRelaySignBack}
                        onRegeneratePayload={regeneratePayload}
                    />
                )}
            </div>

            {!showQrFlow && derived.isWrapperLedger && derived.wrapperAccount && (
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button
                        fullWidth
                        variant={signerButtonVariant(derived.wrapperAccount)}
                        onClick={() => void submit.handleRelaySign()}
                        disabled={state.relaySignStarted}
                    >
                        {signerButtonIcon(derived.wrapperAccount)}
                        {resolveTranslation(BUTTON_LABEL_SIGN_LEDGER)}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={submit.handleRelaySignBack} disabled={isUnderWay}>
                        {COPY.back}
                    </Button>
                </div>
            )}

            <DeviceErrorSheet
                txOperation={txOperation}
                error={deviceError}
                errorCode={errorCode}
                fallbackTitle={COPY.failedTitle}
                isDevice={true}
                isLedger={derived.isWrapperLedger}
                onRetry={() => void submit.handleRelaySignRetry()}
                onDismiss={submit.handleRelaySignDismiss}
            />
            <DeviceErrorSheet
                txOperation={txOperation}
                error={payloadFetchError ?? ''}
                errorCode={null}
                isDevice={false}
                onRetry={retryFetchPayload}
                onDismiss={submit.handleRelaySignBack}
            />
        </div>
    );
}
