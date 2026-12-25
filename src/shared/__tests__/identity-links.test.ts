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

    it.each([
        ['an address and a sign after it', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY!'],
        ['the start of an address and an ellipsis', '5GrwvaEF5zXb26Fz…'],
        ['a short label and a word after it', '5Grwva…utQY (Foundation)'],
        ['a short label around a variation selector', '5Grwva\ufe0f…utQY'],
        ['an address around a grapheme joiner', '5Grw\u034fvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'],
        ['a Hangul filler alone', '\u3164'],
        ['a variation selector alone', ' \ufe0f '],
        ['more of them than the cut leaves', '\ufe0f'.repeat(33)],
        ['an address after them', `${'\ufe0f'.repeat(33)}5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY`],
        ['a lone ellipsis', '…'],
    ])('refuses %s', (_, raw) => {
        expect(safeIdentityName(raw)).toBe('');
        expect(safeSubnetName(raw, 8)).toBe('Subnet 8');
    });

    it.each([
        ['31 signs of an address and more', '5GrwvaEF5zXb26Fz9rcQpDWS57CtERH!xy'],
        ['30 signs of an address and a word', '5GrwvaEF5zXb26Fz9rcQpDWS57CtER validator'],
        ['a start that signs printing nothing bring to the cut', `5Grwva${'\ufe0f'.repeat(30)} validator`],
    ])('refuses what the cut turns into the start of an address: %s', (_, raw) => {
        expect(safeIdentityName(raw)).toBe('');
        expect(safeSubnetName(raw, 8)).toBe(raw);
    });

    it('leaves an emoji its colour, and never cuts one in two', () => {
        expect(safeIdentityName('Love ❤️ Stake')).toBe('Love ❤️ Stake');
        expect(safeIdentityName(`${'a'.repeat(30)}😀bcd`)).toBe(`${'a'.repeat(30)}😀…`);
    });

    it('keeps a name that only starts as an address or an ellipsis does', () => {
        const start = '5GrwvaEF5zXb26Fz9rcQpDWS57CtER';
        const names = [
            start,
            `${start}H`,
            `${start.slice(0, 27)} Pool`,
            '5D Labs…',
            '5 stars... and more',
            '…and more',
        ];
        for (const name of names) expect(safeIdentityName(name)).toBe(name);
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
