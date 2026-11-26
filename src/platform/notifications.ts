import { webext } from './browser';
import { debug, errDetail } from '../shared/logger';

export function showNotification(id: string, title: string, message: string): void {
    try {
        webext.notifications.create(id, {
            type: 'basic',
            iconUrl: 'icons/icon-128.png',
            title,
            message,
        });
    } catch (err) {
        debug('[platform]', 'show notification failed', errDetail(err));
        // notifications may not be available in all environments
    }
}
