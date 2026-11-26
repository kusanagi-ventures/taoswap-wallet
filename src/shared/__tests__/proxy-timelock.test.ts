import { describe, expect, it } from 'vitest';
import {
    blocksToSeconds,
    executableAtBlock,
    isAnnouncementExecutable,
    remainingBlocksUntilExecutable,
    splitMinutesSeconds,
    waitBlocksAfterAnnouncement,
} from '../proxy-timelock';

describe('proxy-timelock math SSOT', () => {
    it('waitBlocksAfterAnnouncement adds one block after configured delay', () => {
        expect(waitBlocksAfterAnnouncement(3)).toBe(4);
    });

    it('isAnnouncementExecutable matches chain rule announcedAtBlock + delay < currentBlock', () => {
        expect(isAnnouncementExecutable(100, 3, 103)).toBe(false);
        expect(isAnnouncementExecutable(100, 3, 104)).toBe(true);
        expect(isAnnouncementExecutable(150, 10, 200)).toBe(true);
    });

    it('executableAtBlock returns announcedAtBlock + configuredDelay + 1', () => {
        expect(executableAtBlock(100, 3)).toBe(104);
    });

    it('remainingBlocksUntilExecutable counts down to zero at executable block', () => {
        expect(remainingBlocksUntilExecutable(100, 3, 100)).toBe(4);
        expect(remainingBlocksUntilExecutable(100, 3, 104)).toBe(0);
    });

    it('blocksToSeconds multiplies blocks by block time', () => {
        expect(blocksToSeconds(4, 12)).toBe(48);
    });

    it('splitMinutesSeconds splits total seconds into minutes and seconds', () => {
        expect(splitMinutesSeconds(132)).toEqual({ min: 2, sec: 12 });
    });
});
