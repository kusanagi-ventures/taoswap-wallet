import { i18n } from './index';
import type { TranslatableString } from '../shared/translatable';

export function resolveTranslation(msg: TranslatableString | null | undefined): string {
    if (!msg) return '';
    if (typeof msg === 'string') {
        return i18n.exists(msg) ? i18n.t(msg) : msg;
    }
    return i18n.t(msg.key, msg.params);
}
