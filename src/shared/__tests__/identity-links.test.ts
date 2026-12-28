import { describe, expect, it } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { RECOMMENDED_IDENTITIES } from '../constants';
import vectors from './fixtures/chain_name_vectors.json';
import recommended from './fixtures/recommended_name_vectors.json';
import {
    nameShape,
    ownIdentityName,
    readsAs,
    safeDiscordContact,
    safeIdentityName,
    safeIdentityUrl,
    safeSubnetName,
} from '../identity-links';

describe('safeIdentityUrl', () => {
    it.each([
        ['github', 'https://github.com/opentensor/subtensor'],
        ['github', 'https://www.github.com/org'],
        ['github', 'https://github.com'],
        ['github', 'https://github.com?tab=repositories'],
        ['github', 'https://github.com#readme'],
        ['github', 'HTTPS://GitHub.com/org'],
        ['discord', 'https://discord.gg'],
        ['discord', 'https://discord.gg/bittensor'],
        ['discord', 'https://www.discord.com/invite/xyz'],
        ['discord', 'https://discordapp.com/invite/xyz'],
        ['website', 'https://taostats.io'],
    ] as const)('keeps a %s link that leads there: %s', (kind, url) => {
        expect(safeIdentityUrl(kind, url)).toBe(url);
        expect(safeIdentityUrl(kind, `  ${url}\n`)).toBe(url);
    });

    it.each([
        ['github', 'https://github-taoswap.evil/org'],
        ['github', 'https://github.com.evil.tld/org'],
        ['github', 'https://github.com@evil.tld'],
        ['github', 'https://github.com:x@evil.tld'],
        ['github', 'https://github.com\\@evil.tld'],
        ['github', 'https://github.com\n.evil.tld'],
        ['github', 'https://github.computer.io'],
        ['github', 'https://gitlab.com/org'],
        ['github', 'https://evil.tld/github.com'],
        ['github', 'http://github.com/org'],
        ['github', 'github.com/org'],
        ['discord', 'https://discord.gg.evil.tld'],
        ['discord', 'https://discord.gg@evil.tld'],
        ['discord', 'https://discord.evil.gg/xyz'],
        ['discord', 'http://discord.gg/xyz'],
        ['website', 'http://insecure.example'],
        ['website', 'ftp://files.example'],
        ['website', 'www.example.com'],
    ] as const)('refuses a %s link that leads elsewhere: %j', (kind, url) => {
        expect(safeIdentityUrl(kind, url)).toBeNull();
    });

    it.each(['github', 'discord', 'website'] as const)('refuses for %s whatever is not a link in https', (kind) => {
        for (const value of [
            'javascript:alert(1)',
            '\u0001javascript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            '//github.com/org',
            '@handle',
            '-',
            '  ',
            '',
            null,
            undefined,
        ])
            expect(safeIdentityUrl(kind, value)).toBeNull();
    });
});

describe('safeDiscordContact', () => {
    it('keeps a link to Discord, and a handle as it is written', () => {
        for (const kept of ['https://discord.gg/bittensor', 'some.one_1', '@handle', 'Some One#1234'])
            expect(safeDiscordContact(` ${kept} `)).toBe(kept);
    });

    it('reads no handle in a link that leads elsewhere, nor in a name no screen may print', () => {
        for (const refused of [
            'https://discord.example.com',
            '\u200bhttps://discord.gg.evil.tld',
            'javascript:alert(1)',
            '5Grwva…utQY',
            '  ',
            null,
        ])
            expect(safeDiscordContact(refused)).toBeNull();
    });
});

describe('names written on chain', () => {
    it.each(vectors.names)('$name', ({ raw, expected, cut = true }) => {
        expect(safeIdentityName(raw, cut ? undefined : Infinity) || null).toBe(expected);
    });

    it('is nothing without a name, and as long as a caller has room for', () => {
        expect(safeIdentityName(null)).toBe('');
        expect(safeIdentityName(undefined)).toBe('');
        expect(safeIdentityName('abcdefghij', 5)).toBe('abcd…');
    });

    it('leaves a subnet its whole name, or its number', () => {
        const long = 'A subnet whose owner wrote a whole sentence as its name';
        expect(safeSubnetName(long, 8)).toBe(long);
        for (const none of ['', '\u202e', '5Grwva…utQY', null]) expect(safeSubnetName(none, 8)).toBe('Subnet 8');
    });
});

describe('the names of the recommended validators', () => {
    const SOMEONE = encodeAddress(new Uint8Array(32).fill(7), 42);
    const theirsOf = (name: string) => recommended.theirs.find((one) => readsAs(name, one.name));

    it('are those of every Taoswap product', () => {
        expect(recommended.theirs).toEqual(RECOMMENDED_IDENTITIES);
    });

    it.each(recommended.names)('$name', ({ raw, reads_as: readsAsName }) => {
        expect(theirsOf(raw)?.name ?? null).toBe(readsAsName);
        expect(ownIdentityName(raw, SOMEONE), 'on any other key').toBe(readsAsName ? '' : raw);
    });

    it('read each sign that draws a letter as that letter', () => {
        for (const [letter, signs] of Object.entries(recommended.lookalikes))
            for (const sign of signs) expect(nameShape(sign), `${sign} for ${letter}`).toBe(letter);
    });

    it('print on each of their keys, whatever its prefix', () => {
        for (const { name, hotkey, coldkey, others = [] } of RECOMMENDED_IDENTITIES)
            for (const key of [hotkey, coldkey, ...others]) {
                expect(ownIdentityName(name, key)).toBe(name);
                expect(ownIdentityName(name, SOMEONE, encodeAddress(key, 0)), 'one of two keys').toBe(name);
            }
        const [{ name }, , { hotkey }] = RECOMMENDED_IDENTITIES;
        expect(ownIdentityName(name, hotkey), 'on the key of another one').toBe('');
        expect(ownIdentityName(name), 'on no key').toBe('');
    });
});
