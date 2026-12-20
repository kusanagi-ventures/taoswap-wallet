import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { differences, readPackage } from './verify-store-package.mjs';

const MANIFEST = { name: 'Wallet', version: '1.0.0', permissions: ['storage'] };
const STORE_URL = 'https://clients2.google.com/service/update2/crx';

const files = (entries) =>
    new Map(
        Object.entries(entries).map(([name, body]) => [
            name,
            Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
        ]),
    );

/** A ZIP as the store writes them: deflated entries, then the central directory. */
function zip(entries) {
    const bodies = [];
    const directory = [];
    let offset = 0;
    for (const [name, body] of entries) {
        const data = deflateRawSync(Buffer.from(body));
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(Buffer.byteLength(name), 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(8, 10);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt16LE(Buffer.byteLength(name), 28);
        central.writeUInt32LE(offset, 42);
        bodies.push(local, Buffer.from(name), data);
        directory.push(central, Buffer.from(name));
        offset += local.length + Buffer.byteLength(name) + data.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(Buffer.concat(directory).length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...bodies, ...directory, end]);
}

function crx(archive) {
    const header = Buffer.from('signatures');
    const prefix = Buffer.alloc(12);
    prefix.write('Cr24');
    prefix.writeUInt32LE(3, 4);
    prefix.writeUInt32LE(header.length, 8);
    return Buffer.concat([prefix, header, archive]);
}

describe('store package verification', () => {
    it('reads the same files from an archive and from the signed package around it', () => {
        const archive = zip([
            ['assets/', ''],
            ['assets/a.js', 'one'],
            ['manifest.json', '{}'],
        ]);
        for (const bytes of [archive, crx(archive)]) {
            const read = readPackage(bytes);
            expect([...read].map(([name, body]) => [name, body.toString()])).toEqual([
                ['assets/a.js', 'one'],
                ['manifest.json', '{}'],
            ]);
        }
    });

    it('refuses a package that holds one file twice, or that is no package', () => {
        expect(() =>
            readPackage(
                zip([
                    ['a.js', 'shown'],
                    ['a.js', 'run'],
                ]),
            ),
        ).toThrow(/a\.js twice/);
        expect(() => readPackage(Buffer.from('not a package'))).toThrow(/not a plain ZIP/);
    });

    it('refuses an archive that another reader could read otherwise', () => {
        const shown = zip([['a.js', 'shown']]);
        const run = zip([['a.js', 'run']]);
        expect(() => readPackage(Buffer.concat([shown, run]))).toThrow(/not a plain ZIP/);
        expect(() => readPackage(Buffer.concat([shown, Buffer.from('more')]))).toThrow(/not a plain ZIP/);
    });

    it('finds no difference in what the store adds to a package', () => {
        const published = files({
            'manifest.json': { update_url: STORE_URL, ...MANIFEST },
            'a.js': 'one',
            '_metadata/verified_contents.json': '[]',
        });
        expect(differences(published, files({ 'manifest.json': MANIFEST, 'a.js': 'one' }))).toEqual([]);
    });

    it('names every other difference', () => {
        const built = files({ 'manifest.json': MANIFEST, 'a.js': 'one', 'b.js': 'two' });
        const published = files({
            'manifest.json': MANIFEST,
            'a.js': 'One',
            'extra.js': 'three',
            '_metadata/extra.js': 'four',
        });
        expect(differences(published, built)).toEqual([
            '_metadata/extra.js is in the package alone',
            'a.js differs',
            'b.js is missing from the package',
            'extra.js is in the package alone',
        ]);
    });

    it.each([
        ['another update server', { update_url: 'https://example.com/crx', ...MANIFEST }],
        ['one more permission', { ...MANIFEST, permissions: ['storage', 'tabs'] }],
    ])('reports a manifest with %s', (_, manifest) => {
        expect(differences(files({ 'manifest.json': manifest }), files({ 'manifest.json': MANIFEST }))).toEqual([
            'manifest.json differs',
        ]);
    });
});
