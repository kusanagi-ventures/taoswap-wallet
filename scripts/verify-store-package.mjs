/**
 * Compares a published package with a build of this checkout, file by file.
 *
 *   yarn store:verify          the version the Chrome Web Store serves
 *   yarn store:verify <file>   a .crx or .zip
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const EXTENSION_ID = 'ckhkfgfdoeancbmnnjicdcjjeoclamdc';
const PACKAGE_URL = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=999.0.0.0&acceptformat=crx3&x=id%3D${EXTENSION_ID}%26uc`;
/** What the store adds to every package: its update server in the manifest, and its signatures. */
const STORE_UPDATE_URL = 'https://clients2.google.com/service/update2/crx';
const STORE_SIGNATURES = '_metadata/verified_contents.json';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'dist/chromium');

/** The files of a ZIP, or of the signed package around one, read in memory: nothing of it reaches the disk. */
export function readPackage(bytes) {
    const zip = bytes.toString('latin1', 0, 4) === 'Cr24' ? bytes.subarray(12 + bytes.readUInt32LE(8)) : bytes;
    const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    // Chrome finds the file list by its distance from the end: an archive with bytes to spare could show it another one.
    const plain =
        end >= 0 && end + 22 === zip.length && zip.readUInt32LE(end + 16) + zip.readUInt32LE(end + 12) === end;
    if (!plain) throw new Error('The package is not a plain ZIP archive.');
    const files = new Map();
    let entry = zip.readUInt32LE(end + 16);
    for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
        const size = zip.readUInt32LE(entry + 20);
        const nameEnd = entry + 46 + zip.readUInt16LE(entry + 28);
        const name = zip.toString('utf8', entry + 46, nameEnd);
        const local = zip.readUInt32LE(entry + 42);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        if (files.has(name)) throw new Error(`The package holds ${name} twice.`);
        if (!name.endsWith('/')) {
            const data = zip.subarray(start, start + size);
            files.set(name, zip.readUInt16LE(entry + 10) === 0 ? data : inflateRawSync(data));
        }
        entry = nameEnd + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);
    }
    if (entry !== end) throw new Error('The package lists more files than it counts.');
    return files;
}

function readFolder(folder) {
    const entries = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    return new Map(
        entries.map((entry) => {
            const file = join(entry.parentPath, entry.name);
            return [relative(folder, file).replaceAll('\\', '/'), readFileSync(file)];
        }),
    );
}

function sameFile(name, published, built) {
    if (name !== 'manifest.json') return published.equals(built);
    const { update_url: updateUrl, ...manifest } = JSON.parse(published.toString());
    if (updateUrl !== undefined && updateUrl !== STORE_UPDATE_URL) return false;
    return JSON.stringify(manifest) === JSON.stringify(JSON.parse(built.toString()));
}

/** Every file that differs between a package and a build, but for what the store adds. */
export function differences(published, built) {
    const names = new Set([...published.keys(), ...built.keys()].filter((name) => name !== STORE_SIGNATURES));
    return [...names].sort().flatMap((name) => {
        if (!published.has(name)) return [`${name} is missing from the package`];
        if (!built.has(name)) return [`${name} is in the package alone`];
        return sameFile(name, published.get(name), built.get(name)) ? [] : [`${name} differs`];
    });
}

async function download() {
    const response = await fetch(PACKAGE_URL);
    if (!response.ok || response.status === 204) throw new Error(`The store answered ${response.status}.`);
    return Buffer.from(await response.arrayBuffer());
}

async function main(file) {
    const published = readPackage(file ? readFileSync(file) : await download());
    const { version } = JSON.parse(published.get('manifest.json').toString());
    const checkout = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
    if (version !== checkout)
        throw new Error(
            `The package is ${version} and this source ${checkout}: check out the source of ${version} first.`,
        );

    execFileSync(process.execPath, [join(ROOT, 'scripts/build.mjs'), 'chromium'], { cwd: ROOT, stdio: 'inherit' });
    const built = readFolder(BUILD);
    const found = differences(published, built);
    if (found.length > 0) throw new Error(`Package ${version} does not match this source:\n- ${found.join('\n- ')}`);
    console.log(`Package ${version} matches this source: ${built.size} files.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv[2]).catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
