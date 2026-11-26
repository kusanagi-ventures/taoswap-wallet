/**
 * Chrome extension API wrapper: windows.
 */
import { webext } from './browser';
import { debug, errDetail } from '../shared/logger';

const APPROVAL_WINDOW_WIDTH = 420;
const APPROVAL_WINDOW_HEIGHT = 680;

async function getCenteredPosition(): Promise<{ left: number; top: number } | undefined> {
    try {
        const current = await webext.windows.getLastFocused();
        if (current?.width && current?.height && typeof current.left === 'number' && typeof current.top === 'number') {
            return {
                left: Math.round(current.left + (current.width - APPROVAL_WINDOW_WIDTH) / 2),
                top: Math.round(current.top + (current.height - APPROVAL_WINDOW_HEIGHT) / 2),
            };
        }
    } catch (err) {
        debug('[platform]', 'get centered position failed', errDetail(err));
        /* fall back to browser default */
    }
    return undefined;
}

export async function openApprovalWindow(requestId: string): Promise<number> {
    const approvalUrl = webext.runtime.getURL(`ui/approval/index.html?requestId=${encodeURIComponent(requestId)}`);

    const position = await getCenteredPosition();
    const created = await webext.windows.create({
        url: approvalUrl,
        type: 'popup',
        width: APPROVAL_WINDOW_WIDTH,
        height: APPROVAL_WINDOW_HEIGHT,
        focused: true,
        ...position,
    });
    if (typeof created?.id !== 'number') {
        throw new Error('Approval window was created without a valid window id.');
    }
    return created.id;
}

export async function focusApprovalWindow(approvalId: number): Promise<boolean> {
    try {
        await webext.windows.update(approvalId, { focused: true });
        return true;
    } catch (err) {
        debug('[platform]', 'focus approval window failed', errDetail(err));
        return false;
    }
}

export async function closeApprovalWindow(approvalId: number): Promise<void> {
    try {
        await webext.windows.remove(approvalId);
    } catch (err) {
        debug('[platform]', 'close approval window failed', errDetail(err));
        /* window may already be closed */
    }
}
