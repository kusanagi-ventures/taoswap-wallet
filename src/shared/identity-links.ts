/**
 * What a subnet, its owner or a validator writes on chain of itself, as a screen may show it.
 * The shared cases of `chain_name_vectors.json` hold in every Taoswap product.
 */
import { RECOMMENDED_IDENTITIES } from './constants';
import { accountAddressesEqual } from './identity';

export type IdentityLinkKind = 'website' | 'github' | 'discord';

// After a host comes a path, a query, a fragment or the end.
const GITHUB = /^https:\/\/(www\.)?github\.com([/?#]|$)/i;
const DISCORD = /^https:\/\/((www\.)?discord\.(gg|com)|(www\.)?discordapp\.com)([/?#]|$)/i;
const HTTPS = /^https:\/\//i;
const RULES: Record<IdentityLinkKind, RegExp> = { github: GITHUB, discord: DISCORD, website: HTTPS };

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const CONTROL_OR_FORMAT = /(?!\s)[\p{Cc}\p{Cf}]/gu;
// Prints nothing, or colours the emoji before it, so it stays in a name but hides no address.
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
// What prints as dots and that NFKC leaves a letter, a figure or a symbol: several in one sign, or one.
const SEVERAL_DOTS = /[\u1801\u22ef\u2505\u2509\u2d48\ua4fa\u{133e7}\u{1d300}]/gu;
const ONE_DOT =
    /[\u00b0\u0660\u06f0\u0887\u0f1a\u0f1b\u0f1f\u119e\u1390\u1427\u18df\u1b7c\u2801\u2802\u2804\u2808\u2809\u2810\u2812\u2820\u2824\u2840\u2880\u28c0\u25aa\u25ab\u25cb\u25cf\u25e6\u2b1d\u2b1e\ua78f\u{10119}\u{1011a}\u{109f6}\u{109f7}\u{11066}\u{116c0}\u{11aef}\u{13212}\u{1bc00}-\u{1bc9f}]/gu;
// An accent alone, which NFKC turns into a blank and a mark.
const LONE_ACCENT = /[\u00a8\u00b4\u02d9\u02da\u02dd\u0384\u1ffd\uff9e\uff9f]/g;
// A mark prints alone on a blank, as a dot; elsewhere it changes no shape: before the 5 or on a dot, it hides neither.
const MARK_ALONE = / \p{M}/gu;
const MARK = /\p{M}/gu;
// What prints as a 5 and that NFKC leaves another letter.
const FIVE = '5\u01bc\u01bd\u{118bb}\u{118db}';
const LETTER = '\\p{Lu}\\p{Ll}\\p{Lt}\\p{Lo}\\p{N}';
const SIGN = '\\p{P}\\p{Sm}\\p{Sc}\\p{Sk}\\p{Lm}';
// Nothing or a lone ellipsis; or, in the letters of any script, the shape of an address: a 5 and letters up to two signs, as in
// `5Grwva…utQY`, or a 5 and 31 letters.
const NO_NAME = new RegExp(`^(\\.{3})?$|^[^${LETTER}]*[${FIVE}](?:[${LETTER}]+[${SIGN}]{2}|[${LETTER}]{31})`, 'u');

/** The link, or null when it does not lead where its badge says. */
export function safeIdentityUrl(kind: IdentityLinkKind, url: string | null | undefined): string | null {
    const trimmed = (url ?? '').trim();
    return RULES[kind].test(trimmed) ? trimmed : null;
}

/** A name on one line without its hidden characters, or nothing for one that prints as an address, the cut included. */
export function safeIdentityName(name: string | null | undefined, maxLength = 32): string {
    const clean = (name ?? '').replace(CONTROL_OR_FORMAT, '').replace(/\s+/g, ' ').trim();
    const signs = [...clean];
    const start = signs.slice(0, maxLength - 1).join('');
    const printed = signs.length > maxLength ? `${start.trimEnd()}…` : clean;
    const plain = printed.replace(UNSEEN, '').replace(LONE_ACCENT, '.').normalize('NFKC').trim();
    const seen = plain.replace(MARK_ALONE, '.').replace(MARK, '').trim();
    return NO_NAME.test(seen.replace(SEVERAL_DOTS, '...').replace(ONE_DOT, '.')) ? '' : printed;
}

// The signs, of any script, that print as a letter of the recommended names (Unicode's confusables, once `nameShape` folded them).
const LOOKALIKES: Record<string, string> = {
    a: 'ɑαаᗅꓮꭺ𐊠𖽀',
    d: 'ԁᑯᗞᗪꓒꓓꭰꮷ',
    e: 'εеєҽⴹꓰꬲꭼ𐊆𑣆𑣎',
    f: 'ƒϝքᖴẝꓝꞙꬵ𐊇𐊥𐔥𑣂',
    g: 'ƍɡԍցᏻᶃꓖꮐ',
    i: '1l|ıǀɩɪιіӏւ\u05d5\u05df\u0627\u0661\u06f1\u07caᛁⲓⵏꓲꙇꭵ𐊊𐌉𐌠𑣃𖼨\u{1e8c7}',
    k: 'ĸκкқᛕⲕꓗꮶ𐔘',
    n: 'ηνոռⲛꓠ𐔓',
    o: '0οσϭоօ\u05e1\u0647\u0665\u06be\u06c1\u06d5\u06f5\u07c0०০੦૦ଠ୦௦౦೦ഠ൦๐໐ဝ၀ჿዐ០ᴏᴑⲟⵔ〇ꓳꬽ𐊒𐊫𐐬𐓪𐔖𑓐𑣈𑣕𑣗𑣠',
    p: 'þƿρϸрᑭⲣⳏꓑꮲ𐊕',
    r: 'ʀгᖇᴦⲅꓣꭇꭈꭱꮁꮢ𐓜𖼵',
    s: 'ƽѕտടꓢꜱꮥꮪ𐊖𐑈𑣁𖼺',
    t: 'τтⲧꓔꭲ𐊗𐊱𐌕𑣜𖼊',
    u: 'ʋυцսሀᑌᴜꓴꞟꭎꭒ𐓶𑣘𖽂',
    w: 'ɯшѡԝաᴡⲽꓪꮃꮤ𑜊𑜎𑜏𑣦𑣯',
};
const LETTER_OF = new Map(
    Object.entries(LOOKALIKES).flatMap(([letter, signs]) => [...signs].map((sign): [string, string] => [sign, letter])),
);

/** What a name looks like at a glance: its letters and figures alone, whatever script or case draws them. */
export function nameShape(name: string): string {
    return [...name.normalize('NFKD').toLowerCase()]
        .map((sign) => LETTER_OF.get(sign) ?? sign)
        .filter((sign) => /[\p{L}\p{N}]/u.test(sign))
        .join('')
        .replaceAll('vv', 'w');
}

/** Whether `name` holds `other` to the eye, give or take one letter. */
export function readsAs(name: string, other: string): boolean {
    const seen = [...nameShape(name)];
    // How many letters to change, add or drop for `other` to end at each sign of the name; it may start anywhere (Sellers).
    let row: number[] = Array(seen.length + 1).fill(0);
    [...nameShape(other)].forEach((letter, i) => {
        const next = [i + 1];
        seen.forEach((sign, j) => next.push(Math.min(row[j] + (sign === letter ? 0 : 1), row[j + 1] + 1, next[j] + 1)));
        row = next;
    });
    return Math.min(...row) <= 1;
}

/**
 * The name of the account that `keys` belong to, or nothing when it reads as a recommended validator's and none of them is
 * theirs: the screen then prints the address. The cases of `recommended_name_vectors.json` hold in every Taoswap product.
 */
export function ownIdentityName(name: string, ...keys: string[]): string {
    const theirs = RECOMMENDED_IDENTITIES.find((one) => readsAs(name, one.name));
    if (!theirs) return name;
    const known = [theirs.hotkey, theirs.coldkey, ...(theirs.others ?? [])];
    return keys.some((key) => known.some((own) => accountAddressesEqual(own, key))) ? name : '';
}

/** A subnet's name at its full length, or its number. */
export function safeSubnetName(name: string | null | undefined, netuid: number): string {
    return safeIdentityName(name, Infinity) || `Subnet ${netuid}`;
}

/** A link to Discord, or the handle someone wrote instead, to show as text. */
export function safeDiscordContact(value: string | null | undefined): string | null {
    const handle = safeIdentityName(value);
    return safeIdentityUrl('discord', value) ?? (handle && !SCHEME.test(handle) ? handle : null);
}
