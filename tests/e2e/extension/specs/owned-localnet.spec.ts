import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { test, expect } from '../fixtures/test';
import { LOCALNET_IMAGE_NAME } from '../fixtures/config';

const execFileAsync = promisify(execFile);

test.describe.configure({ retries: 0 });

async function docker(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('docker', args);
    return stdout.trim();
}

/**
 * Description: Keeps the owned-localnet fixture from removing an unrelated container.
 *
 * Steps:
 * 1. Create a foreign sentinel container from the configured localnet image.
 * 2. Stop the test-owned localnet and verify that the sentinel still exists.
 * 3. Remove the sentinel during test cleanup.
 */
test('preserves a foreign container when owned localnet stops @testbed', async ({ localnet }) => {
    const sentinelName = `TaoswapWallet_testbed_sentinel_${crypto.randomUUID().slice(0, 8)}`;
    let sentinelId: string | null = null;
    try {
        sentinelId = await docker(['create', '--name', sentinelName, LOCALNET_IMAGE_NAME]);
        expect(await docker(['inspect', sentinelId, '--format', '{{.Id}}'])).toBe(sentinelId);
        await localnet.stop();
        expect(await docker(['inspect', sentinelId, '--format', '{{.Id}}'])).toBe(sentinelId);
    } finally {
        if (sentinelId) await docker(['rm', sentinelId]);
    }
});
