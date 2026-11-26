/** Include source and dependency notices in compiled extension and website distributions. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function copyLicenseNotices(destination) {
    await fs.mkdir(destination, { recursive: true });
    for (const entry of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'LICENSES']) {
        await fs.cp(path.join(root, entry), path.join(destination, entry), { recursive: true });
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    if (!process.argv[2]) throw new Error('A distribution directory is required.');
    await copyLicenseNotices(path.resolve(process.argv[2]));
}
