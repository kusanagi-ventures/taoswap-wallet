/**
 * Single source of truth for proxy announcement timelock math and formatting.
 * Chain rule: executable when currentBlock > announcedAtBlock + configuredDelay.
 */
import { i18n } from '../i18n';

export function waitBlocksAfterAnnouncement(configuredDelay: number): number {
    return configuredDelay + 1;
}

export function executableAtBlock(announcedAtBlock: number, configuredDelay: number): number {
    return announcedAtBlock + configuredDelay + 1;
}

export function isAnnouncementExecutable(
    announcedAtBlock: number,
    configuredDelay: number,
    currentBlock: number,
): boolean {
    return currentBlock > announcedAtBlock + configuredDelay;
}

export function remainingBlocksUntilExecutable(
    announcedAtBlock: number,
    configuredDelay: number,
    currentBlock: number,
): number {
    return Math.max(0, executableAtBlock(announcedAtBlock, configuredDelay) - currentBlock);
}

export function blocksToSeconds(blocks: number, blockTimeSeconds: number): number {
    return blocks * blockTimeSeconds;
}

export function splitMinutesSeconds(totalSeconds: number): { min: number; sec: number } {
    return { min: Math.floor(totalSeconds / 60), sec: totalSeconds % 60 };
}

function formatDuration(min: number, sec: number): string {
    if (min === 0) {
        return `${sec} sec`;
    }
    return `${min} min ${sec} sec`;
}

function formatWaitBlocksAndDuration(
    configuredDelay: number,
    blockTimeSeconds: number,
): {
    waitBlocks: number;
    duration: string;
} {
    const waitBlocks = waitBlocksAfterAnnouncement(configuredDelay);
    const totalSeconds = blocksToSeconds(waitBlocks, blockTimeSeconds);
    const { min, sec } = splitMinutesSeconds(totalSeconds);
    return { waitBlocks, duration: formatDuration(min, sec) };
}

export const PENDING_ANNOUNCEMENT_SYNCING_LABEL = (): string => i18n.t('proxy.syncingAnnouncements', { ns: 'common' });

export const PENDING_ANNOUNCEMENT_COUNTDOWN_SYNCING_LABEL = (): string =>
    i18n.t('proxy.countdownSyncing', { ns: 'common' });

export const PENDING_ANNOUNCEMENT_CONFIRMING_LABEL = (): string => i18n.t('proxy.confirming', { ns: 'common' });

export function formatDelayedProxyConfirmWarning(
    configuredDelay: number,
    blockTimeSeconds: number,
    action: 'transfer' | 'staking',
): string {
    const { waitBlocks, duration } = formatWaitBlocksAndDuration(configuredDelay, blockTimeSeconds);
    const t = i18n.t.bind(i18n);
    const actionLabel =
        action === 'transfer'
            ? t('proxy.actionTransfer', { ns: 'common' })
            : t('proxy.actionStaking', { ns: 'common' });
    return t('proxy.confirmWarning', {
        ns: 'common',
        delay: configuredDelay,
        action: actionLabel,
        waitBlocks,
        duration,
    });
}

export function formatDelayedProxyResultMessage(configuredDelay: number, blockTimeSeconds: number): string {
    const { waitBlocks, duration } = formatWaitBlocksAndDuration(configuredDelay, blockTimeSeconds);
    return i18n.t('proxy.resultMessage', { ns: 'common', waitBlocks, duration });
}

export function formatApprovalPostSignAnnounceMessage(configuredDelay: number, blockTimeSeconds: number): string {
    const { waitBlocks, duration } = formatWaitBlocksAndDuration(configuredDelay, blockTimeSeconds);
    return i18n.t('proxy.approvalPostSign', { ns: 'common', waitBlocks, duration });
}

export function formatStakingDelayedAnnouncementMessage(configuredDelay: number, blockTimeSeconds: number): string {
    const { waitBlocks, duration } = formatWaitBlocksAndDuration(configuredDelay, blockTimeSeconds);
    return i18n.t('proxy.stakingDelayedAnnouncement', { ns: 'common', waitBlocks, duration });
}

export function formatPendingCountdownLabel(remainingBlocks: number, blockTimeSeconds: number): string {
    const blocks = Math.max(0, remainingBlocks);
    const t = i18n.t.bind(i18n);
    const blockLabel =
        blocks === 1 ? t('proxy.blockSingular', { ns: 'common' }) : t('proxy.blockPlural', { ns: 'common' });
    const totalSeconds = blocksToSeconds(blocks, blockTimeSeconds);
    const { min, sec } = splitMinutesSeconds(totalSeconds);
    return t('proxy.countdownLabel', { ns: 'common', blocks, blockLabel, duration: formatDuration(min, sec) });
}
