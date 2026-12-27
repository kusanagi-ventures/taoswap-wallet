/**
 * Popup screen: Settings — Network.
 */
import { useState, useEffect, useRef } from 'preact/hooks';
import { walletState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { push, switchTab } from '../../lib/navigate';
import { useIsMounted } from '../../lib/useIsMounted';
import { Button, Input, CopyButton, OrbitSpinner } from '../../components/ui';
import { Header } from '../../components/Header';
import { WarningTriangleIcon, LockIcon } from '../../components/icons';
import {
    NETWORK_PRESETS,
    getNetworkPreset,
    presetRequiresDeveloperMode,
    LATENCY_THRESHOLD_GOOD_MS,
    LATENCY_THRESHOLD_WARN_MS,
} from '../../../shared/constants';
import { RPC_PROTOCOL_RE } from '../../../background/controller/settings';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { ListRow, ListRowAction, RadioGroup } from '../../components/SurfaceButton';

type PresetId = string | 'custom';

type NetworkOption = { id: PresetId; label: string; hint?: string };

function networkOptionId(id: PresetId): string {
    return `network-option-${id}`;
}

const PRODUCTION_NETWORK_OPTIONS: NetworkOption[] = NETWORK_PRESETS.filter(
    (p) => !presetRequiresDeveloperMode(p.id),
).map((p) => ({ id: p.id as PresetId, label: p.label, hint: p.rpcEndpoint }));

const DEV_PRESETS: NetworkOption[] = NETWORK_PRESETS.filter((p) => presetRequiresDeveloperMode(p.id)).map((p) => ({
    id: p.id as PresetId,
    label: p.label,
    hint: p.rpcEndpoint,
}));

function resolvePresetId(rpcEndpoint: string): PresetId {
    const preset = getNetworkPreset(rpcEndpoint);
    return preset ? preset.id : 'custom';
}

/** Latency badge variant based on RTT thresholds. */
function latencyBadgeVariant(ms: number): string {
    if (ms < LATENCY_THRESHOLD_GOOD_MS) return 'badge--success';
    if (ms < LATENCY_THRESHOLD_WARN_MS) return 'badge--warning';
    return 'badge--danger';
}

export function SettingsNetwork() {
    const isMounted = useIsMounted();
    const { t } = useTranslation('settings');
    const state = walletState.value;
    const devMode = state.developerMode;

    const activeIsCustom = resolvePresetId(state.network.rpcEndpoint) === 'custom';
    const DEVELOPER_NETWORK_OPTIONS: NetworkOption[] = [
        ...DEV_PRESETS,
        { id: 'custom', label: t('network.custom'), hint: activeIsCustom ? state.network.rpcEndpoint : undefined },
    ];
    const [selectedPreset, setSelectedPreset] = useState<PresetId>(resolvePresetId(state.network.rpcEndpoint));
    const [customUrl, setCustomUrl] = useState(() => {
        const preset = getNetworkPreset(state.network.rpcEndpoint);
        return preset ? 'ws://127.0.0.1:9944' : state.network.rpcEndpoint;
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [latencyMap, setLatencyMap] = useState<Record<string, number | null>>({});
    const [testingLatency, setTestingLatency] = useState(false);
    const latencyGeneration = useRef(0);
    const bottomRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const id = resolvePresetId(state.network.rpcEndpoint);
        setSelectedPreset(id);
        if (id === 'custom') setCustomUrl(state.network.rpcEndpoint);
        setLatencyMap({});
        setTestingLatency(false);
        latencyGeneration.current += 1;
        sendMessage('abort_latency_test', undefined).catch((err) => {
            debug('[SettingsNetwork]', 'failed to abort latency test', errDetail(err));
        });
    }, [state.network.rpcEndpoint]);

    const effectiveEndpoint = (): string => {
        if (selectedPreset === 'custom') return customUrl.trim();
        return NETWORK_PRESETS.find((p) => p.id === selectedPreset)?.rpcEndpoint ?? '';
    };

    const effectiveName = (): string => {
        if (selectedPreset === 'custom') return t('network.custom');
        return NETWORK_PRESETS.find((p) => p.id === selectedPreset)?.label ?? t('network.custom');
    };

    const hasChanges = effectiveEndpoint() !== state.network.rpcEndpoint;
    const isValid = RPC_PROTOCOL_RE.test(effectiveEndpoint());
    const isUnencrypted = selectedPreset === 'custom' && customUrl.trim().startsWith('ws://');

    const handleLatencyTest = async () => {
        const gen = ++latencyGeneration.current;
        setTestingLatency(true);
        try {
            const endpoints: string[] = [];

            for (const p of NETWORK_PRESETS) {
                if (presetRequiresDeveloperMode(p.id) && !devMode) continue;
                endpoints.push(p.rpcEndpoint);
            }

            if (devMode && activeIsCustom) {
                endpoints.push(state.network.rpcEndpoint);
            }

            const { results } = await sendMessage('measure_endpoint_latency', { endpoints });
            if (gen !== latencyGeneration.current) return;
            setLatencyMap(results);
        } catch (err) {
            if (gen !== latencyGeneration.current) return;
            debug('[SettingsNetwork]', 'latency test failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            if (gen === latencyGeneration.current) setTestingLatency(false);
        }
    };

    const handleSave = async () => {
        if (presetRequiresDeveloperMode(selectedPreset) && !devMode) {
            setError(t('network.devModeRequired'));
            return;
        }
        setSaving(true);
        try {
            const preset = selectedPreset !== 'custom' ? NETWORK_PRESETS.find((p) => p.id === selectedPreset) : null;

            const newState = await sendMessage('update_network', {
                name: effectiveName(),
                rpcEndpoint: effectiveEndpoint(),
                genesisHash: preset?.genesisHash ?? '',
                chainId: preset?.chainId ?? 'bittensor-finney',
            });
            walletState.value = newState;
            if (isMounted()) switchTab('home');
        } catch (err) {
            debug('[SettingsNetwork]', 'update network failed', errDetail(err));
            setError((err as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const scrollToCustomEndpoint = () =>
        requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }));

    const handlePresetRowClick = (id: PresetId) => {
        if (presetRequiresDeveloperMode(id) && !devMode) return;
        setSelectedPreset(id);
        if (id === 'custom') scrollToCustomEndpoint();
    };

    const renderLatencyBadge = (endpoint: string | undefined) => {
        if (!endpoint) return null;
        const latency = latencyMap[endpoint];
        if (latency === undefined) return null;

        if (latency === null) {
            return <span class="badge badge--danger badge--normal-case">{t('network.latencyError')}</span>;
        }
        return <span class={`badge badge--normal-case ${latencyBadgeVariant(latency)}`}>{latency}ms</span>;
    };

    const renderPresetRow = (opt: NetworkOption) => {
        const active = selectedPreset === opt.id;
        const disabled = presetRequiresDeveloperMode(opt.id) && !devMode;

        return (
            <ListRow key={opt.id} selected={active}>
                <ListRowAction
                    id={networkOptionId(opt.id)}
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    onClick={() => handlePresetRowClick(opt.id)}
                    onReselect={opt.id === 'custom' ? scrollToCustomEndpoint : undefined}
                    selected={active}
                >
                    <span class="radio-dot" aria-hidden="true">
                        {active && <span class="radio-dot-inner" />}
                    </span>
                    <div class="u-flex-1 u-min-w-0 u-text-left">
                        <div class="u-text-sm u-role-medium">{opt.label}</div>
                        {active && opt.hint && !disabled && (
                            <span class="u-text-xs u-color-3 u-role-address u-truncate">{opt.hint}</span>
                        )}
                    </div>
                    {renderLatencyBadge(opt.hint)}
                </ListRowAction>
                {active && opt.hint && !disabled && <CopyButton text={opt.hint} size="sm" />}
            </ListRow>
        );
    };

    const ownedNetworkOptionIds = [...PRODUCTION_NETWORK_OPTIONS, ...DEVELOPER_NETWORK_OPTIONS]
        .map((option) => networkOptionId(option.id))
        .join(' ');

    return (
        <div class="screen-body">
            <Header title={t('network.title')} />
            <div class="screen-content">
                <RadioGroup
                    class="u-flex-col u-gap-1"
                    aria-label={t('network.title')}
                    aria-owns={ownedNetworkOptionIds}
                >
                    <div class="section-label" style={{ marginBottom: 0 }}>
                        {t('network.finneyEndpoints')}
                    </div>
                    <div class="list-group">{PRODUCTION_NETWORK_OPTIONS.map(renderPresetRow)}</div>

                    <div class="u-pt-3 u-mt-1">
                        <div class="section-label u-mb-1">{t('network.developerEndpoints')}</div>
                    </div>

                    <div class="list-group">{DEVELOPER_NETWORK_OPTIONS.map(renderPresetRow)}</div>

                    {!devMode && (
                        <div class="u-text-sm u-color-3 u-lh-relaxed">
                            {t('network.devModeHintPrefix')}
                            <button
                                type="button"
                                onClick={() => push('settings-developer')}
                                class="u-color-warning u-cursor-pointer u-p-0"
                            >
                                {t('network.devModeHintLink')}
                            </button>
                            {t('network.devModeHintSuffix')}
                        </div>
                    )}

                    {selectedPreset === 'custom' && devMode && (
                        <>
                            <Input
                                label={t('network.rpcEndpointLabel')}
                                value={customUrl}
                                onInput={(e) => setCustomUrl((e.target as HTMLInputElement).value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && hasChanges && isValid && !saving) handleSave();
                                }}
                                placeholder={t('network.customPlaceholder')}
                                inputClass="u-role-address u-text-xs"
                            />
                            <div class="inline-warning">
                                <WarningTriangleIcon size={14} class="inline-warning__icon" />
                                <span>{t('network.customRpcWarning')}</span>
                            </div>

                            {isUnencrypted && (
                                <div class="inline-danger">
                                    <LockIcon size={14} class="inline-danger__icon" />
                                    <span>{t('network.unencryptedRpcWarning')}</span>
                                </div>
                            )}
                        </>
                    )}

                    <div ref={bottomRef} />
                </RadioGroup>
            </div>
            <div class="screen-footer" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)' }}>
                <Button variant="secondary" fullWidth onClick={handleLatencyTest} disabled={testingLatency}>
                    {testingLatency ? t('network.testingLatency') : t('network.testLatency')}
                </Button>
                {hasChanges && (
                    <Button variant="primary" fullWidth onClick={handleSave} disabled={saving || !isValid}>
                        {saving ? t('network.saving') : t('network.save')}
                    </Button>
                )}
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
            {saving && (
                <div class="screen-saving-overlay">
                    <OrbitSpinner />
                    <span class="u-text-sm u-color-2">{t('network.saving')}</span>
                </div>
            )}
        </div>
    );
}
