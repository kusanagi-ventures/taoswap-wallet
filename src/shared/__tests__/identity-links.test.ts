import { describe, expect, it } from 'vitest';
import vectors from './fixtures/chain_name_vectors.json';
import { safeDiscordContact, safeIdentityName, safeIdentityUrl, safeSubnetName } from '../identity-links';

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

    it('keeps the 31 first signs of an address, which are never cut', () => {
        expect(safeIdentityName('5GrwvaEF5zXb26Fz9rcQpDWS57CtERH')).toBe('5GrwvaEF5zXb26Fz9rcQpDWS57CtERH');
    });

    it.each(['5G.Network', '5th-Avenue Capital', '5★ Hotel', '(5) Labs', '5 -- Labs', 'N/A', '~'])(
        'keeps %j, which has not the shape of one',
        (name) => {
            expect(safeIdentityName(name)).toBe(name);
        },
    );

    it.each([
        ['32 letters', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHp'],
        ['a letter without case', '5\ua4d6rwva…utQY'],
        ['a mark on a letter', '5Grw\u0332va…utQY'],
        ['a small letter that prints as a 5', '\u01bdGrwva…utQY'],
        ['another one', '\u{118db}Grwva…utQY'],
        ['half-width marks', '5Grwva\uff9e\uff9futQY'],
        ['operators', '5Grwva\u2219\u2219\u2219utQY'],
        ['modifiers', '5Grwva```utQY'],
        ['currency signs', '5Grwva¤¤utQY'],
    ])('reads the shape of one in %s', (_, name) => {
        expect(safeIdentityName(name)).toBe('');
    });

    it.each(['\u00af...', '\u0323 ...'])('is nothing for an ellipsis behind a mark: %j', (name) => {
        expect(safeIdentityName(name)).toBe('');
    });

    it('leaves one space where a hidden character stood between two', () => {
        expect(safeIdentityName('Two \u200b words')).toBe('Two words');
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
