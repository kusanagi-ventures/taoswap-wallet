/**
 * What a subnet, its owner or a validator writes on chain of itself, as a screen may show it.
 * The shared cases of `chain_name_vectors.json` hold in every Taoswap product.
 */
export type IdentityLinkKind = 'website' | 'github' | 'discord';

// After a host comes a path, a query, a fragment or the end.
const GITHUB = /^https:\/\/(www\.)?github\.com([/?#]|$)/i;
const DISCORD = /^https:\/\/((www\.)?discord\.(gg|com)|(www\.)?discordapp\.com)([/?#]|$)/i;
const HTTPS = /^https:\/\//i;
const RULES: Record<IdentityLinkKind, RegExp> = { github: GITHUB, discord: DISCORD, website: HTTPS };

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/gu;
// Prints nothing, or colours the emoji before it, so it stays in a name but hides no address.
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu;
// The signs that print as three dots, and as one.
const ELLIPSIS_LIKE = /[…⋯]/g;
const DOT_LIKE = /[·•․‧∙⋅﹒．]/g;
// The label of an account without a name, `5Grwva…utQY`, or an address, which a cut turns into one, whatever follows.
const ADDRESS_LABEL = /^5[1-9A-HJ-NP-Za-km-z]+\.{3}[1-9A-HJ-NP-Za-km-z]|^5[1-9A-HJ-NP-Za-km-z]{31}/;

/** The link, or null when it does not lead where its badge says. */
export function safeIdentityUrl(kind: IdentityLinkKind, url: string | null | undefined): string | null {
    const trimmed = (url ?? '').trim();
    return RULES[kind].test(trimmed) ? trimmed : null;
}

/** A name on one line without its hidden characters, or nothing for one that reads as an address. */
export function safeIdentityName(name: string | null | undefined, maxLength = 32): string {
    const clean = (name ?? '').replace(/\s+/g, ' ').replace(CONTROL_OR_FORMAT, '').trim();
    const seen = clean.replace(UNSEEN, '').trim().replace(ELLIPSIS_LIKE, '...').replace(DOT_LIKE, '.');
    if (!seen || ADDRESS_LABEL.test(seen)) return '';
    const signs = [...clean];
    if (signs.length <= maxLength) return clean;
    const start = signs.slice(0, maxLength - 1).join('');
    return `${start.trimEnd()}…`;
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
