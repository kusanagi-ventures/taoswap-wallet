/**
 * Unit tests for QR transfer frames (src/domain/__tests__/qr-transfer.test.ts).
 *
 * The fixture is shared verbatim with the mobile app, which collects these frames; it was produced
 * by an independent oracle (`scripts/qr-transfer-fixture.mjs`, Node crypto + Buffer), not by this
 * encoder. Both repositories pin the same SHA-256 of the file, so a drifting copy fails here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeQrTransferFrames } from '../qr-transfer';
import { QR_TRANSFER_MAX_FRAMES, QR_TRANSFER_MAX_MESSAGE_BYTES } from '../../shared/constants';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', {
        value: webcrypto,
        configurable: true,
    });
}

interface FixtureCase {
    name: string;
    message: string;
    chunkBytes: number;
    frames: string[];
}

/** The same value is pinned in the mobile app's collector test. */
const FIXTURE_SHA256 = 'c3e956dda67ba2e97349b757e9978750428e78022f9f454dddc0ab445686f2f5';

const fixtureText = readFileSync(join(__dirname, 'fixtures', 'qr-transfer-frames.json'));
const fixture = JSON.parse(fixtureText.toString('utf8')) as { cases: FixtureCase[] };

describe('encodeQrTransferFrames', () => {
    it('uses the fixture the mobile app tests against', () => {
        expect(createHash('sha256').update(fixtureText).digest('hex')).toBe(FIXTURE_SHA256);
    });

    it.each(fixture.cases.map((testCase) => [testCase.name, testCase] as const))(
        'matches the shared fixture: %s',
        async (_name, testCase) => {
            await expect(encodeQrTransferFrames(testCase.message, testCase.chunkBytes)).resolves.toEqual(
                testCase.frames,
            );
        },
    );

    it.each([0, -1, 1.5, Number.NaN])('rejects chunk size %s', async (chunkBytes) => {
        await expect(encodeQrTransferFrames('backup', chunkBytes)).rejects.toThrow('positive integer');
    });

    it('accepts a series right at the frame ceiling', async () => {
        await expect(encodeQrTransferFrames('x'.repeat(QR_TRANSFER_MAX_FRAMES), 1)).resolves.toHaveLength(
            QR_TRANSFER_MAX_FRAMES,
        );
    });

    it('rejects more frames than the mobile app accepts', async () => {
        await expect(encodeQrTransferFrames('x'.repeat(QR_TRANSFER_MAX_FRAMES + 1), 1)).rejects.toThrow('exceeds');
    });

    it('rejects a message larger than the mobile app accepts', async () => {
        const message = 'x'.repeat(QR_TRANSFER_MAX_MESSAGE_BYTES + 1);
        await expect(encodeQrTransferFrames(message, QR_TRANSFER_MAX_MESSAGE_BYTES)).rejects.toThrow('exceeds');
    });

    it('rejects an empty message', async () => {
        await expect(encodeQrTransferFrames('', 512)).rejects.toThrow('empty');
    });
});
