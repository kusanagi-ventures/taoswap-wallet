import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appSchemeLinkFor } from './app-link';

/** The site's public folder, copied unchanged into the docs build. */
const PUBLIC_DIR = resolve(__dirname, '../public');

function readPublic(path: string): string {
    return readFileSync(resolve(PUBLIC_DIR, path), 'utf8');
}

describe('public source app-link associations', () => {
    it('does not claim an Apple app on the deployer domain', () => {
        expect(JSON.parse(readPublic('.well-known/apple-app-site-association'))).toEqual({
            applinks: { apps: [], details: [] },
        });
    });

    it('serves the Apple association file as JSON even without an extension', () => {
        expect(readPublic('_headers')).toContain(
            '/.well-known/apple-app-site-association\n  Content-Type: application/json',
        );
    });

    it('does not delegate the deployer domain to an upstream Android app', () => {
        expect(JSON.parse(readPublic('.well-known/assetlinks.json'))).toEqual([]);
    });
});

describe('the page a pairing link opens when TAOApp did not', () => {
    const PAIRING_QUERY = '?uri=wc%3Aabc%402%3Frelay-protocol%3Dirn%26symKey%3Dkey&from=browser';

    it('hands the same request to the app by its own scheme', () => {
        expect(appSchemeLinkFor(PAIRING_QUERY)).toBe(`taoapp://wc${PAIRING_QUERY}`);
    });

    it('offers nothing when the link carries no pairing request', () => {
        expect(appSchemeLinkFor('')).toBeNull();
        expect(appSchemeLinkFor('?from=browser')).toBeNull();
        expect(appSchemeLinkFor('?uri=https%3A%2F%2Fevil.example')).toBeNull();
    });
});
