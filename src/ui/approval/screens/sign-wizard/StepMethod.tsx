import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { ProxyRelationship, VaultAccountPublicInfo } from '../../../../shared/types';
import { KIND } from '../../../../shared/types';
import type {
    EligibleProxyRelationship,
    ProxySigningPlan,
    ProxyForPayload,
    PureProxyEntry,
} from '../../../../domain/proxy-signing-plan';
import { useTranslation } from '../../../../i18n/useTranslation';
import { resolveTranslation } from '../../../../i18n/resolve-translation';
import { Badge, Button, Checkbox, CopyButton, Tooltip } from '../../../components/ui';
import { ChevronDownIcon, HelpCircleIcon } from '../../../components/icons';
import { BottomSheet } from '../../../components/BottomSheet';
import { BalanceSpinner } from '../../../components/BalanceSpinner';
import { formatSignatoryBalance } from './useSigningSelections';
import type { MultisigSigningMode, WizardSelections } from './types';
import { ExecutionSheetIncapableHint } from '../../../components/ExecutionSheetIncapableHint';
import { AccountInfoCard } from './AccountInfoCard';
import { ListRow, ListRowAction, PickerDisplay, PickerTrigger } from '../../../components/SurfaceButton';

const PURE_PROXY_SHEET_ID = 'sign-request-pure-proxy-sheet';
const SIGNATORY_SHEET_ID = 'sign-request-signatory-sheet';
const REAL_DELEGATE_SHEET_ID = 'sign-request-real-delegate-sheet';
const MULTISIG_PROXY_SHEET_ID = 'sign-request-multisig-proxy-sheet';
const MULTISIG_DELEGATE_SHEET_ID = 'sign-request-multisig-delegate-sheet';
const DELEGATE_FOR_REAL_SHEET_ID = 'sign-request-delegate-for-real-sheet';
const MULTISIG_DELEGATE_SIGNATORY_SHEET_ID = 'sign-request-multisig-delegate-signatory-sheet';

const METHOD_DESCRIPTION_KEYS: Partial<Record<string, string>> = {
    [KIND.pure]: 'sign.methodDescriptionPure',
    [KIND.multisig]: 'sign.methodDescriptionMultisig',
    pure_via_multisig: 'sign.methodDescriptionPureViaMultisig',
    real_with_delegates: 'sign.methodDescriptionDelegates',
    delegate_for_reals: 'sign.methodDescriptionDelegateForReals',
    regular_proxy_options: 'sign.methodDescriptionDelegateForReals',
};

interface StepMethodProps {
    proxyPlan: ProxySigningPlan;
    accounts: VaultAccountPublicInfo[];
    proxyRelationships: ProxyRelationship[];
    selections: WizardSelections;
    onUpdateSelection: <K extends keyof WizardSelections>(key: K, value: WizardSelections[K]) => void;
    onSetMultisigSigningMode: (mode: MultisigSigningMode) => void;
    eligiblePureProxies: PureProxyEntry[];
    multisigEligibleSignatories: VaultAccountPublicInfo[];
    multisigPureProxies: PureProxyEntry[];
    multisigOwnDelegates: EligibleProxyRelationship[];
    multisigProxies: EligibleProxyRelationship[];
    bestOwnDelegate: { delegateAddress: string; proxyFor: ProxyForPayload; delay: number } | null;
    realDelegates: EligibleProxyRelationship[];
    proxiedAccounts: EligibleProxyRelationship[];
    signatoryBalances: Map<string, string | null>;
    controllerBalanceRao: string | null;
    estimatedFee: string | null;
    multisigDepositRao: string | null;
    onNext: () => void;
    onReject: () => void;
}

export function StepMethod({
    proxyPlan,
    accounts,
    proxyRelationships,
    selections,
    onUpdateSelection,
    onSetMultisigSigningMode,
    eligiblePureProxies,
    multisigEligibleSignatories,
    multisigPureProxies,
    multisigOwnDelegates,
    multisigProxies,
    bestOwnDelegate,
    realDelegates,
    proxiedAccounts,
    signatoryBalances,
    controllerBalanceRao,
    estimatedFee,
    multisigDepositRao,
    onNext,
    onReject,
}: StepMethodProps) {
    const { t } = useTranslation('approval');
    const [showPureProxyPicker, setShowPureProxyPicker] = useState(false);
    const [showSignatoryPicker, setShowSignatoryPicker] = useState(false);
    const [showMultisigProxyPicker, setShowMultisigProxyPicker] = useState(false);
    const [showMultisigDelegatePicker, setShowMultisigDelegatePicker] = useState(false);
    const [showRealDelegatePicker, setShowRealDelegatePicker] = useState(false);
    const [showProxiedAccountPicker, setShowProxiedAccountPicker] = useState(false);
    const [showMultisigDelegateSignatoryPicker, setShowMultisigDelegateSignatoryPicker] = useState(false);

    const {
        selectedSignatory,
        selectedPureProxy,
        multisigSigningMode,
        selectedMultisigProxy,
        selectedMultisigPureProxy,
        selectedMultisigDelegate,
        realDelegateEnabled,
        selectedRealDelegate,
        selectedMultisigDelegateEntry,
        selectedMultisigDelegateSignatory,
        delegateForRealEnabled,
        selectedProxiedAccount,
    } = selections;

    const isMultisigKind = proxyPlan.kind === KIND.multisig;
    const isPureViaMultisig = proxyPlan.kind === 'pure_via_multisig';
    const descKey = METHOD_DESCRIPTION_KEYS[proxyPlan.kind];
    const methodDescription = descKey ? t(descKey) : undefined;

    const fmtBal = (addr: string) =>
        formatSignatoryBalance(addr, signatoryBalances, multisigSigningMode, estimatedFee, multisigDepositRao);

    return (
        <>
            <div class="wizard-step-scroll">
                <div class="wizard-step-body wizard-step-body--top">
                    <h2 class="u-text-base u-role-display wizard-step-heading">{t('sign.stepMethodHeading')}</h2>
                    {methodDescription && (
                        <p class="u-text-xs u-color-3 u-text-center wizard-step-intro">{methodDescription}</p>
                    )}

                    {/* Multisig / pure_via_multisig: signatory picker + optional proxy/delegate */}
                    {(isMultisigKind || isPureViaMultisig) &&
                        (() => {
                            const threshold = proxyPlan.threshold;
                            const total = proxyPlan.allSignatories.length;
                            const proxyChecked =
                                multisigSigningMode === 'proxy' || multisigSigningMode === 'pure_proxy';
                            const delegateChecked = multisigSigningMode === 'delegate';
                            const combinedProxyCount = multisigProxies.length + multisigPureProxies.length;
                            const activeProxyContent =
                                multisigSigningMode === 'pure_proxy' && selectedMultisigPureProxy ? (
                                    <AccountInfoCard
                                        address={selectedMultisigPureProxy.proxyFor.realAddress}
                                        accounts={accounts}
                                        proxyBadge={{
                                            proxyType: selectedMultisigPureProxy.proxyFor.proxyType,
                                            delay: selectedMultisigPureProxy.delay,
                                        }}
                                    />
                                ) : multisigSigningMode === 'proxy' && selectedMultisigProxy ? (
                                    <AccountInfoCard
                                        address={selectedMultisigProxy.realAddress}
                                        accounts={accounts}
                                        proxyBadge={{
                                            proxyType: selectedMultisigProxy.proxyType,
                                            delay: selectedMultisigProxy.delay,
                                        }}
                                    />
                                ) : null;
                            return (
                                <div class="sign-card sign-card--accent">
                                    <div class="u-flex u-items-center u-justify-between">
                                        <span class="sign-title-group">
                                            {t('common:multisigOperationTitle')}
                                            <Tooltip
                                                text={
                                                    threshold === 1
                                                        ? t('sign.multisigInitiateNoteImmediate')
                                                        : t('sign.multisigInitiateNoteApproval')
                                                }
                                                position="bottom"
                                            >
                                                <HelpCircleIcon size={14} color="var(--text-3)" />
                                            </Tooltip>
                                        </span>
                                        <Badge variant="accent">
                                            {t('sign.multisigThresholdLabel', { threshold, total })}
                                        </Badge>
                                    </div>

                                    {/* Signatory section */}
                                    <div class="sign-separator">
                                        <span class="u-text-sm u-color-3 u-uppercase">
                                            {t('sign.multisigSelectSignatory')}
                                        </span>
                                    </div>
                                    <div class={delegateChecked ? 'sign-card-row--disabled' : undefined}>
                                        {multisigEligibleSignatories.length === 1 &&
                                            selectedSignatory &&
                                            (() => {
                                                const bal = fmtBal(selectedSignatory.address);
                                                return (
                                                    <PickerDisplay surface="control">
                                                        <AccountInfoCard
                                                            address={selectedSignatory.address}
                                                            accounts={accounts}
                                                        />
                                                        <span
                                                            class={`u-role-address u-text-xs u-flex-shrink-0${bal.insufficient ? ' u-color-danger' : ' u-color-2'}`}
                                                        >
                                                            {bal.text === null ? <BalanceSpinner /> : bal.text}
                                                        </span>
                                                        <CopyButton
                                                            text={selectedSignatory.address}
                                                            ariaLabel={t('common:copyAddress')}
                                                            size="sm"
                                                        />
                                                    </PickerDisplay>
                                                );
                                            })()}
                                        {multisigEligibleSignatories.length > 1 && (
                                            <SigningPickerTrigger
                                                expanded={showSignatoryPicker}
                                                sheetId={SIGNATORY_SHEET_ID}
                                                onClick={() => setShowSignatoryPicker(true)}
                                                disabled={delegateChecked}
                                                content={
                                                    selectedSignatory
                                                        ? (() => {
                                                              const bal = fmtBal(selectedSignatory.address);
                                                              return (
                                                                  <>
                                                                      <AccountInfoCard
                                                                          address={selectedSignatory.address}
                                                                          accounts={accounts}
                                                                      />
                                                                      <span
                                                                          class={`u-role-address u-text-xs u-flex-shrink-0${bal.insufficient ? ' u-color-danger' : ' u-color-2'}`}
                                                                      >
                                                                          {bal.text === null ? (
                                                                              <BalanceSpinner />
                                                                          ) : (
                                                                              bal.text
                                                                          )}
                                                                      </span>
                                                                  </>
                                                              );
                                                          })()
                                                        : null
                                                }
                                                placeholder={t('sign.selectSignatory')}
                                            />
                                        )}
                                    </div>

                                    {/* Proxy/pure proxy checkbox — only for KIND.multisig */}
                                    {isMultisigKind && combinedProxyCount > 0 && (
                                        <>
                                            <div class="sign-separator u-uppercase">
                                                <Checkbox
                                                    checked={proxyChecked}
                                                    onChange={(checked) => {
                                                        if (checked) {
                                                            const hasCapableProxy = multisigProxies.some(
                                                                (r) => r.canExecute,
                                                            );
                                                            const hasCapablePure = multisigPureProxies.length > 0;
                                                            if (!hasCapableProxy && !hasCapablePure) return;
                                                            onSetMultisigSigningMode(
                                                                hasCapableProxy ? 'proxy' : 'pure_proxy',
                                                            );
                                                        } else {
                                                            onSetMultisigSigningMode('signatory');
                                                        }
                                                    }}
                                                    label={t('sign.multisigExecuteViaProxy')}
                                                />
                                            </div>
                                            {proxyChecked && combinedProxyCount === 1 && activeProxyContent && (
                                                <PickerDisplay surface="control">{activeProxyContent}</PickerDisplay>
                                            )}
                                            {proxyChecked && combinedProxyCount > 1 && (
                                                <SigningPickerTrigger
                                                    expanded={showMultisigProxyPicker}
                                                    sheetId={MULTISIG_PROXY_SHEET_ID}
                                                    ariaLabel={t('sign.openMultisigProxyPickerAriaLabel')}
                                                    onClick={() => setShowMultisigProxyPicker(true)}
                                                    content={activeProxyContent}
                                                    placeholder={t('sign.selectProxyRelationshipPlaceholder')}
                                                />
                                            )}
                                        </>
                                    )}

                                    {/* Delegate checkbox — only for KIND.multisig */}
                                    {isMultisigKind && multisigOwnDelegates.length > 0 && (
                                        <>
                                            <div class="sign-separator u-uppercase">
                                                <Checkbox
                                                    checked={delegateChecked}
                                                    onChange={(checked) => {
                                                        if (checked && !multisigOwnDelegates.some((r) => r.canExecute))
                                                            return;
                                                        onSetMultisigSigningMode(checked ? 'delegate' : 'signatory');
                                                    }}
                                                    label={t('sign.multisigExecuteViaDelegate')}
                                                />
                                            </div>
                                            {delegateChecked &&
                                                multisigOwnDelegates.length === 1 &&
                                                selectedMultisigDelegate && (
                                                    <PickerDisplay surface="control">
                                                        <AccountInfoCard
                                                            address={selectedMultisigDelegate.delegateAddress}
                                                            accounts={accounts}
                                                            proxyBadge={{
                                                                proxyType: selectedMultisigDelegate.proxyType,
                                                                delay: selectedMultisigDelegate.delay,
                                                            }}
                                                        />
                                                    </PickerDisplay>
                                                )}
                                            {delegateChecked && multisigOwnDelegates.length > 1 && (
                                                <SigningPickerTrigger
                                                    expanded={showMultisigDelegatePicker}
                                                    sheetId={MULTISIG_DELEGATE_SHEET_ID}
                                                    ariaLabel={t('sign.openMultisigDelegatePickerAriaLabel')}
                                                    onClick={() => setShowMultisigDelegatePicker(true)}
                                                    content={
                                                        selectedMultisigDelegate ? (
                                                            <AccountInfoCard
                                                                address={selectedMultisigDelegate.delegateAddress}
                                                                accounts={accounts}
                                                                proxyBadge={{
                                                                    proxyType: selectedMultisigDelegate.proxyType,
                                                                    delay: selectedMultisigDelegate.delay,
                                                                }}
                                                            />
                                                        ) : null
                                                    }
                                                    placeholder={t('sign.selectProxyRelationshipPlaceholder')}
                                                />
                                            )}
                                        </>
                                    )}

                                    {/* pure_via_multisig: pure proxy picker (no checkboxes) */}
                                    {isPureViaMultisig && eligiblePureProxies.length > 1 && (
                                        <SigningPickerTrigger
                                            expanded={showPureProxyPicker}
                                            sheetId={PURE_PROXY_SHEET_ID}
                                            ariaLabel={t('sign.openPureProxyTypePickerAriaLabel')}
                                            onClick={() => setShowPureProxyPicker(true)}
                                            content={
                                                selectedPureProxy ? (
                                                    <AccountInfoCard
                                                        address={selectedPureProxy.controllerAddress}
                                                        accounts={accounts}
                                                        proxyBadge={{
                                                            proxyType: selectedPureProxy.proxyFor.proxyType,
                                                            delay: selectedPureProxy.delay,
                                                        }}
                                                        balanceRao={controllerBalanceRao}
                                                    />
                                                ) : null
                                            }
                                            placeholder={t('sign.selectProxyRelationshipPlaceholder')}
                                        />
                                    )}
                                </div>
                            );
                        })()}

                    {/* Pure proxy picker (non-multisig) */}
                    {proxyPlan.kind === KIND.pure &&
                        (() => {
                            const controllerAddress = proxyPlan.controllerAddress;
                            const activeProxy = selectedPureProxy ?? {
                                proxyFor: proxyPlan.proxyFor,
                                delay: proxyPlan.proxyDelay,
                            };
                            return (
                                <div class="sign-card sign-card--proxy">
                                    <div class="sign-title-group">{t('sign.executeAsPureProxy')}</div>
                                    {eligiblePureProxies.length <= 1 && (
                                        <div class="sign-card-row">
                                            <PickerDisplay surface="control">
                                                <AccountInfoCard
                                                    address={controllerAddress}
                                                    accounts={accounts}
                                                    proxyBadge={{
                                                        proxyType: activeProxy.proxyFor.proxyType,
                                                        delay: activeProxy.delay,
                                                    }}
                                                    balanceRao={controllerBalanceRao}
                                                />
                                            </PickerDisplay>
                                        </div>
                                    )}
                                    {eligiblePureProxies.length > 1 && (
                                        <SigningPickerTrigger
                                            expanded={showPureProxyPicker}
                                            sheetId={PURE_PROXY_SHEET_ID}
                                            ariaLabel={t('sign.openPureProxyTypePickerAriaLabel')}
                                            onClick={() => setShowPureProxyPicker(true)}
                                            content={
                                                <AccountInfoCard
                                                    address={controllerAddress}
                                                    accounts={accounts}
                                                    proxyBadge={{
                                                        proxyType: activeProxy.proxyFor.proxyType,
                                                        delay: activeProxy.delay,
                                                    }}
                                                    balanceRao={controllerBalanceRao}
                                                />
                                            }
                                            placeholder={t('sign.selectProxyRelationshipPlaceholder')}
                                        />
                                    )}
                                </div>
                            );
                        })()}

                    {/* Real with delegates */}
                    {realDelegates.length > 0 && (
                        <div class="sign-card sign-card--proxy">
                            <div class="sign-checkbox-row u-uppercase">
                                <Checkbox
                                    checked={realDelegateEnabled}
                                    onChange={(checked) => {
                                        onUpdateSelection('realDelegateEnabled', checked);
                                        if (!checked) setShowRealDelegatePicker(false);
                                    }}
                                    label={t('sign.executeViaDelegate')}
                                />
                                <Tooltip text={t('common:execution.executeViaDelegateDesc')} position="bottom">
                                    <HelpCircleIcon size={14} color="var(--text-3)" />
                                </Tooltip>
                            </div>
                            {realDelegateEnabled && realDelegates.length === 1 && selectedRealDelegate && (
                                <div class="sign-card-row">
                                    <PickerDisplay surface="control">
                                        <AccountInfoCard
                                            address={selectedRealDelegate.delegateAddress}
                                            accounts={accounts}
                                            proxyBadge={{
                                                proxyType: selectedRealDelegate.proxyType,
                                                delay: selectedRealDelegate.delay,
                                            }}
                                        />
                                    </PickerDisplay>
                                </div>
                            )}
                            {realDelegateEnabled && realDelegates.length > 1 && (
                                <SigningPickerTrigger
                                    expanded={showRealDelegatePicker}
                                    sheetId={REAL_DELEGATE_SHEET_ID}
                                    ariaLabel={t('sign.selectDelegateSheetTitle')}
                                    onClick={() => setShowRealDelegatePicker(true)}
                                    content={
                                        selectedRealDelegate ? (
                                            <AccountInfoCard
                                                address={selectedRealDelegate.delegateAddress}
                                                accounts={accounts}
                                                proxyBadge={{
                                                    proxyType: selectedRealDelegate.proxyType,
                                                    delay: selectedRealDelegate.delay,
                                                }}
                                            />
                                        ) : null
                                    }
                                    placeholder={t('sign.selectProxyRelationshipPlaceholder')}
                                />
                            )}
                            {realDelegateEnabled &&
                                selectedMultisigDelegateEntry &&
                                (() => {
                                    const eligible = selectedMultisigDelegateEntry.eligibleSignatories;
                                    return (
                                        <>
                                            <div class="sign-separator">
                                                <span class="u-text-sm u-color-3 u-uppercase">
                                                    {t('sign.multisigSelectSignatory')}
                                                </span>
                                            </div>
                                            {eligible.length === 1 &&
                                                selectedMultisigDelegateSignatory &&
                                                (() => {
                                                    const bal = fmtBal(selectedMultisigDelegateSignatory.address);
                                                    return (
                                                        <PickerDisplay surface="control">
                                                            <AccountInfoCard
                                                                address={selectedMultisigDelegateSignatory.address}
                                                                accounts={accounts}
                                                            />
                                                            <span
                                                                class={`u-role-address u-text-xs u-flex-shrink-0${bal.insufficient ? ' u-color-danger' : ' u-color-2'}`}
                                                            >
                                                                {bal.text === null ? <BalanceSpinner /> : bal.text}
                                                            </span>
                                                            <CopyButton
                                                                text={selectedMultisigDelegateSignatory.address}
                                                                ariaLabel={t('common:copyAddress')}
                                                                size="sm"
                                                            />
                                                        </PickerDisplay>
                                                    );
                                                })()}
                                            {eligible.length > 1 && (
                                                <SigningPickerTrigger
                                                    expanded={showMultisigDelegateSignatoryPicker}
                                                    sheetId={MULTISIG_DELEGATE_SIGNATORY_SHEET_ID}
                                                    onClick={() => setShowMultisigDelegateSignatoryPicker(true)}
                                                    content={
                                                        selectedMultisigDelegateSignatory
                                                            ? (() => {
                                                                  const bal = fmtBal(
                                                                      selectedMultisigDelegateSignatory.address,
                                                                  );
                                                                  return (
                                                                      <>
                                                                          <AccountInfoCard
                                                                              address={
                                                                                  selectedMultisigDelegateSignatory.address
                                                                              }
                                                                              accounts={accounts}
                                                                          />
                                                                          <span
                                                                              class={`u-role-address u-text-xs u-flex-shrink-0${bal.insufficient ? ' u-color-danger' : ' u-color-2'}`}
                                                                          >
                                                                              {bal.text === null ? (
                                                                                  <BalanceSpinner />
                                                                              ) : (
                                                                                  bal.text
                                                                              )}
                                                                          </span>
                                                                      </>
                                                                  );
                                                              })()
                                                            : null
                                                    }
                                                    placeholder={t('sign.selectSignatory')}
                                                />
                                            )}
                                        </>
                                    );
                                })()}
                        </div>
                    )}

                    {/* Delegate for reals */}
                    {proxiedAccounts.length > 0 && (
                        <div class="sign-card sign-card--proxy">
                            <div class="sign-checkbox-row u-uppercase">
                                <Checkbox
                                    checked={delegateForRealEnabled}
                                    onChange={(checked) => {
                                        onUpdateSelection('delegateForRealEnabled', checked);
                                        if (!checked) setShowProxiedAccountPicker(false);
                                    }}
                                    label={t('sign.actOnBehalfOf')}
                                />
                                <Tooltip text={t('sign.actOnBehalfOfTooltip')} position="bottom">
                                    <HelpCircleIcon size={14} color="var(--text-3)" />
                                </Tooltip>
                            </div>
                            {delegateForRealEnabled && proxiedAccounts.length === 1 && selectedProxiedAccount && (
                                <div class="sign-card-row">
                                    <PickerDisplay surface="control">
                                        <AccountInfoCard
                                            address={selectedProxiedAccount.realAddress}
                                            accounts={accounts}
                                            proxyBadge={{
                                                proxyType: selectedProxiedAccount.proxyType,
                                                delay: selectedProxiedAccount.delay,
                                            }}
                                        />
                                    </PickerDisplay>
                                </div>
                            )}
                            {delegateForRealEnabled && proxiedAccounts.length > 1 && (
                                <SigningPickerTrigger
                                    expanded={showProxiedAccountPicker}
                                    sheetId={DELEGATE_FOR_REAL_SHEET_ID}
                                    ariaLabel={t('sign.openProxiedAccountPickerAriaLabel')}
                                    onClick={() => setShowProxiedAccountPicker(true)}
                                    content={
                                        selectedProxiedAccount ? (
                                            <AccountInfoCard
                                                address={selectedProxiedAccount.realAddress}
                                                accounts={accounts}
                                                proxyBadge={{
                                                    proxyType: selectedProxiedAccount.proxyType,
                                                    delay: selectedProxiedAccount.delay,
                                                }}
                                            />
                                        ) : null
                                    }
                                    placeholder={t('sign.selectProxyRelationshipPlaceholder')}
                                />
                            )}
                        </div>
                    )}
                </div>
            </div>

            <div class="wizard-step-footer approval-footer u-flex u-items-center u-gap-3">
                <Button variant="secondary" fullWidth onClick={onReject}>
                    {t('sign.reject')}
                </Button>
                <Button variant="primary" fullWidth onClick={onNext}>
                    {t('sign.buttonNext')}
                </Button>
            </div>

            {/* BottomSheets */}
            {(proxyPlan.kind === KIND.pure || isPureViaMultisig) && eligiblePureProxies.length > 1
                ? createPortal(
                      <BottomSheet
                          id={PURE_PROXY_SHEET_ID}
                          open={showPureProxyPicker}
                          onClose={() => setShowPureProxyPicker(false)}
                          title={t('sign.selectPureProxyTypeSheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              {eligiblePureProxies.map((p) => (
                                  <SigningPickerRow
                                      key={p.relationshipId}
                                      rowId={`${PURE_PROXY_SHEET_ID}-${p.relationshipId}`}
                                      selected={selectedPureProxy?.relationshipId === p.relationshipId}
                                      onSelect={() => {
                                          onUpdateSelection('selectedPureProxy', p);
                                          setShowPureProxyPicker(false);
                                      }}
                                      copyAddress={p.controllerAddress}
                                      copyAriaLabel={t('common:copyAddress')}
                                  >
                                      <AccountInfoCard
                                          address={p.controllerAddress}
                                          accounts={accounts}
                                          proxyBadge={{ proxyType: p.proxyFor.proxyType, delay: p.delay }}
                                      />
                                  </SigningPickerRow>
                              ))}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}

            {(isMultisigKind || isPureViaMultisig) && multisigEligibleSignatories.length > 1
                ? createPortal(
                      <BottomSheet
                          id={SIGNATORY_SHEET_ID}
                          open={showSignatoryPicker}
                          onClose={() => setShowSignatoryPicker(false)}
                          title={t('sign.selectSignatorySheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              {multisigEligibleSignatories.map((s) => {
                                  const bal = fmtBal(s.address);
                                  return (
                                      <SigningPickerRow
                                          key={s.address}
                                          rowId={`${SIGNATORY_SHEET_ID}-${s.address}`}
                                          selected={selectedSignatory?.address === s.address}
                                          onSelect={() => {
                                              onUpdateSelection('selectedSignatory', s);
                                              setShowSignatoryPicker(false);
                                          }}
                                          copyAddress={s.address}
                                          copyAriaLabel={t('common:copyAddress')}
                                      >
                                          <AccountInfoCard address={s.address} accounts={accounts} />
                                          <span
                                              class={`u-role-address u-text-xs u-flex-shrink-0${bal.insufficient ? ' u-color-danger' : ' u-color-2'}`}
                                          >
                                              {bal.text === null ? <BalanceSpinner /> : bal.text}
                                          </span>
                                      </SigningPickerRow>
                                  );
                              })}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}

            {isMultisigKind && multisigProxies.length + multisigPureProxies.length > 1
                ? createPortal(
                      <BottomSheet
                          id={MULTISIG_PROXY_SHEET_ID}
                          open={showMultisigProxyPicker}
                          onClose={() => setShowMultisigProxyPicker(false)}
                          title={t('sign.selectMultisigProxyTargetSheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              <ExecutionSheetIncapableHint
                                  items={multisigProxies}
                                  fallbackCapableCount={multisigPureProxies.length}
                              />
                              {multisigProxies.map((item) => (
                                  <SigningPickerRow
                                      key={item.relationship.id}
                                      rowId={`${MULTISIG_PROXY_SHEET_ID}-${item.relationship.id}`}
                                      selected={
                                          multisigSigningMode === 'proxy' &&
                                          selectedMultisigProxy?.id === item.relationship.id
                                      }
                                      onSelect={() => {
                                          if (!item.canExecute) return;
                                          onSetMultisigSigningMode('proxy');
                                          onUpdateSelection('selectedMultisigProxy', item.relationship);
                                          setShowMultisigProxyPicker(false);
                                      }}
                                      incapableReason={item.canExecute ? null : resolveTranslation(item.disabledReason)}
                                      copyAddress={item.relationship.realAddress}
                                      copyAriaLabel={t('common:copyAddress')}
                                  >
                                      <AccountInfoCard
                                          address={item.relationship.realAddress}
                                          accounts={accounts}
                                          proxyBadge={{
                                              proxyType: item.relationship.proxyType,
                                              delay: item.relationship.delay,
                                              ...(item.canExecute
                                                  ? {}
                                                  : {
                                                        variant: 'warning' as const,
                                                        tooltip: resolveTranslation(item.disabledReason),
                                                    }),
                                          }}
                                      />
                                  </SigningPickerRow>
                              ))}
                              {multisigPureProxies.map((p) => (
                                  <SigningPickerRow
                                      key={p.relationshipId}
                                      rowId={`${MULTISIG_PROXY_SHEET_ID}-${p.relationshipId}`}
                                      selected={
                                          multisigSigningMode === 'pure_proxy' &&
                                          selectedMultisigPureProxy?.relationshipId === p.relationshipId
                                      }
                                      onSelect={() => {
                                          onSetMultisigSigningMode('pure_proxy');
                                          onUpdateSelection('selectedMultisigPureProxy', p);
                                          setShowMultisigProxyPicker(false);
                                      }}
                                      copyAddress={p.proxyFor.realAddress}
                                      copyAriaLabel={t('common:copyAddress')}
                                  >
                                      <AccountInfoCard
                                          address={p.proxyFor.realAddress}
                                          accounts={accounts}
                                          proxyBadge={{ proxyType: p.proxyFor.proxyType, delay: p.delay }}
                                      />
                                  </SigningPickerRow>
                              ))}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}

            {isMultisigKind && multisigOwnDelegates.length > 1
                ? createPortal(
                      <BottomSheet
                          id={MULTISIG_DELEGATE_SHEET_ID}
                          open={showMultisigDelegatePicker}
                          onClose={() => setShowMultisigDelegatePicker(false)}
                          title={t('sign.selectDelegateSheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              <ExecutionSheetIncapableHint items={multisigOwnDelegates} />
                              {multisigOwnDelegates.map((item) => (
                                  <SigningPickerRow
                                      key={item.relationship.id}
                                      rowId={`${MULTISIG_DELEGATE_SHEET_ID}-${item.relationship.id}`}
                                      selected={selectedMultisigDelegate?.id === item.relationship.id}
                                      onSelect={() => {
                                          if (!item.canExecute) return;
                                          onUpdateSelection('selectedMultisigDelegate', item.relationship);
                                          setShowMultisigDelegatePicker(false);
                                      }}
                                      incapableReason={item.canExecute ? null : resolveTranslation(item.disabledReason)}
                                      copyAddress={item.relationship.delegateAddress}
                                      copyAriaLabel={t('common:copyAddress')}
                                  >
                                      <AccountInfoCard
                                          address={item.relationship.delegateAddress}
                                          accounts={accounts}
                                          proxyBadge={{
                                              proxyType: item.relationship.proxyType,
                                              delay: item.relationship.delay,
                                              ...(item.canExecute
                                                  ? {}
                                                  : {
                                                        variant: 'warning' as const,
                                                        tooltip: resolveTranslation(item.disabledReason),
                                                    }),
                                          }}
                                      />
                                  </SigningPickerRow>
                              ))}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}

            {realDelegates.length > 1
                ? createPortal(
                      <BottomSheet
                          id={REAL_DELEGATE_SHEET_ID}
                          open={showRealDelegatePicker}
                          onClose={() => setShowRealDelegatePicker(false)}
                          title={t('sign.selectDelegateSheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              <ExecutionSheetIncapableHint items={realDelegates} />
                              {realDelegates.map((item) => (
                                  <SigningPickerRow
                                      key={item.relationship.id}
                                      rowId={`${REAL_DELEGATE_SHEET_ID}-${item.relationship.id}`}
                                      selected={selectedRealDelegate?.id === item.relationship.id}
                                      onSelect={() => {
                                          if (!item.canExecute) return;
                                          onUpdateSelection('selectedRealDelegate', item.relationship);
                                          setShowRealDelegatePicker(false);
                                      }}
                                      incapableReason={item.canExecute ? null : resolveTranslation(item.disabledReason)}
                                      copyAddress={item.relationship.delegateAddress}
                                      copyAriaLabel={t('common:copyAddress')}
                                  >
                                      <AccountInfoCard
                                          address={item.relationship.delegateAddress}
                                          accounts={accounts}
                                          proxyBadge={{
                                              proxyType: item.relationship.proxyType,
                                              delay: item.relationship.delay,
                                              ...(item.canExecute
                                                  ? {}
                                                  : {
                                                        variant: 'warning' as const,
                                                        tooltip: resolveTranslation(item.disabledReason),
                                                    }),
                                          }}
                                      />
                                  </SigningPickerRow>
                              ))}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}

            {realDelegates.length > 0 &&
            selectedMultisigDelegateEntry &&
            selectedMultisigDelegateEntry.eligibleSignatories.length > 1
                ? createPortal(
                      <BottomSheet
                          id={MULTISIG_DELEGATE_SIGNATORY_SHEET_ID}
                          open={showMultisigDelegateSignatoryPicker}
                          onClose={() => setShowMultisigDelegateSignatoryPicker(false)}
                          title={t('sign.selectSignatorySheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              {selectedMultisigDelegateEntry.eligibleSignatories.map((s) => {
                                  const bal = fmtBal(s.address);
                                  return (
                                      <SigningPickerRow
                                          key={s.address}
                                          rowId={`${MULTISIG_DELEGATE_SIGNATORY_SHEET_ID}-${s.address}`}
                                          selected={selectedMultisigDelegateSignatory?.address === s.address}
                                          onSelect={() => {
                                              onUpdateSelection('selectedMultisigDelegateSignatory', s);
                                              setShowMultisigDelegateSignatoryPicker(false);
                                          }}
                                          copyAddress={s.address}
                                          copyAriaLabel={t('common:copyAddress')}
                                      >
                                          <AccountInfoCard address={s.address} accounts={accounts} />
                                          <span
                                              class={`u-role-address u-text-xs u-flex-shrink-0${bal.insufficient ? ' u-color-danger' : ' u-color-2'}`}
                                          >
                                              {bal.text === null ? <BalanceSpinner /> : bal.text}
                                          </span>
                                      </SigningPickerRow>
                                  );
                              })}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}

            {proxiedAccounts.length > 1
                ? createPortal(
                      <BottomSheet
                          id={DELEGATE_FOR_REAL_SHEET_ID}
                          open={showProxiedAccountPicker}
                          onClose={() => setShowProxiedAccountPicker(false)}
                          title={t('sign.selectProxiedAccountSheetTitle')}
                      >
                          <div class="u-flex-col u-gap-1">
                              <ExecutionSheetIncapableHint items={proxiedAccounts} />
                              {proxiedAccounts.map((item) => (
                                  <SigningPickerRow
                                      key={item.relationship.id}
                                      rowId={`${DELEGATE_FOR_REAL_SHEET_ID}-${item.relationship.id}`}
                                      selected={selectedProxiedAccount?.id === item.relationship.id}
                                      onSelect={() => {
                                          if (!item.canExecute) return;
                                          onUpdateSelection('selectedProxiedAccount', item.relationship);
                                          setShowProxiedAccountPicker(false);
                                      }}
                                      incapableReason={item.canExecute ? null : resolveTranslation(item.disabledReason)}
                                      copyAddress={item.relationship.realAddress}
                                      copyAriaLabel={t('common:copyAddress')}
                                  >
                                      <AccountInfoCard
                                          address={item.relationship.realAddress}
                                          accounts={accounts}
                                          proxyBadge={{
                                              proxyType: item.relationship.proxyType,
                                              delay: item.relationship.delay,
                                              ...(item.canExecute
                                                  ? {}
                                                  : {
                                                        variant: 'warning' as const,
                                                        tooltip: resolveTranslation(item.disabledReason),
                                                    }),
                                          }}
                                      />
                                  </SigningPickerRow>
                              ))}
                          </div>
                      </BottomSheet>,
                      document.body,
                  )
                : null}
        </>
    );
}

function SigningPickerTrigger({
    expanded,
    sheetId,
    ariaLabel,
    onClick,
    content,
    placeholder,
    disabled = false,
}: {
    expanded: boolean;
    sheetId: string;
    ariaLabel?: string;
    onClick: () => void;
    content: ComponentChildren;
    placeholder: string;
    disabled?: boolean;
}) {
    const pickerContent = (
        <>
            {content ? (
                <div class="sign-picker-content">{content}</div>
            ) : (
                <span class="sign-picker-placeholder">{placeholder}</span>
            )}
            <span class="sign-picker-chevron" aria-hidden="true">
                <ChevronDownIcon size={18} />
            </span>
        </>
    );

    return (
        <div class="sign-card-row-wrap">
            <PickerTrigger
                surface="control"
                aria-expanded={expanded}
                aria-controls={sheetId}
                aria-label={ariaLabel}
                disabled={disabled}
                tabIndex={disabled ? -1 : undefined}
                onClick={() => {
                    if (disabled) return;
                    onClick();
                }}
            >
                {pickerContent}
            </PickerTrigger>
        </div>
    );
}

function SigningPickerRow({
    rowId,
    selected,
    onSelect,
    incapableReason = null,
    copyAddress,
    copyAriaLabel,
    children,
}: {
    rowId: string;
    selected: boolean;
    onSelect: () => void;
    incapableReason?: string | null;
    copyAddress: string;
    copyAriaLabel: string;
    children: ComponentChildren;
}) {
    const incapable = incapableReason !== null;
    const disabledDescriptionId = `${rowId}-disabled-reason`;

    return (
        <ListRow class={`sign-picker-row${incapable ? ' is-disabled' : ''}`} selected={selected}>
            <ListRowAction
                selected={selected}
                aria-disabled={incapable || undefined}
                aria-describedby={incapable ? disabledDescriptionId : undefined}
                onClick={() => {
                    if (incapable) return;
                    onSelect();
                }}
            >
                {children}
            </ListRowAction>
            {incapable && (
                <span id={disabledDescriptionId} class="u-sr-only">
                    {incapableReason}
                </span>
            )}
            <CopyButton text={copyAddress} ariaLabel={copyAriaLabel} size="sm" />
        </ListRow>
    );
}
