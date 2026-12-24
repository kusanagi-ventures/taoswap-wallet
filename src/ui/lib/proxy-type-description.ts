import { i18n } from '../../i18n';

/** What a proxy type lets its delegate do, in the reader's language; empty for a type a later runtime added. */
export function proxyTypeDescription(name: string): string {
    const key = `accounts:proxyTypeDesc.${name}`;
    return i18n.exists(key) ? i18n.t(key) : '';
}
