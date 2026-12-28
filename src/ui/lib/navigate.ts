/**
 * Popup client utilities: navigate.
 */
import { batch, signal, computed } from '@preact/signals';
import { createId } from '../../shared/utils';

export type ScreenName =
    | 'loading'
    | 'welcome'
    | 'create-password'
    | 'create-seed'
    | 'verify-seed'
    | 'import-seed'
    | 'onboard-ledger'
    | 'onboard-vault'
    | 'unlock'
    | 'forgot-password'
    | 'restore-backup'
    | 'home'
    | 'accounts'
    | 'add-account'
    | 'account-generate'
    | 'account-import'
    | 'account-ledger'
    | 'account-vault'
    | 'multisig-add'
    | 'multisig-create'
    | 'multisig-details'
    | 'multisig-initiate'
    | 'watch-add'
    | 'proxy-add'
    | 'proxy-import'
    | 'proxy-create'
    | 'proxy-details'
    | 'pure-proxy-create'
    | 'pure-proxy-details'
    | 'pure-proxy-add-type'
    | 'sites'
    | 'settings'
    | 'settings-network'
    | 'settings-security'
    | 'settings-security-password'
    | 'settings-security-autolock'
    | 'settings-security-passkey'
    | 'settings-account-backup'
    | 'settings-account-backup-export'
    | 'settings-account-transfer'
    | 'settings-account-delete'
    | 'settings-display'
    | 'settings-display-viewmode'
    | 'settings-display-theme'
    | 'settings-display-currency'
    | 'settings-display-language'
    | 'settings-developer'
    | 'dev-custom-extrinsic'
    | 'dev-accounts'
    | 'settings-about'
    | 'settings-feedback'
    | 'portfolio'
    | 'stakes'
    | 'announcements'
    | 'send'
    | 'receive'
    | 'multisig-proxy-setup'
    | 'multisig-export-setup'
    | 'multisig-import-setup'
    | 'proxy-discover'
    | 'vault-metadata-setup'
    | 'locked-stake'
    | 'claim-root'
    | 'lock-action'
    | 'settings-staking'
    | 'swap'
    | 'discover'
    | 'subnet-detail'
    | 'ledger-details'
    | 'vault-details';

export const screenStack = signal<ScreenName[]>(['loading']);
export const navDirection = signal<'forward' | 'back' | 'none'>('none');

const visits = new WeakMap<readonly ScreenName[], string>();

/** Names this opening of the screen shown. */
export function visitId(): string {
    const stack = screenStack.peek();
    const id = visits.get(stack) ?? createId('visit');
    visits.set(stack, id);
    return id;
}

export const currentScreen = computed<ScreenName>(() => screenStack.value[screenStack.value.length - 1]);

export const canGoBack = computed<boolean>(() => screenStack.value.length > 1);

const TAB_ROOTS: ScreenName[] = ['home', 'swap', 'announcements', 'settings', 'discover'];

export function isRootScreen(screen: ScreenName): boolean {
    return TAB_ROOTS.includes(screen);
}

export function push(screen: ScreenName): void {
    navDirection.value = 'forward';
    screenStack.value = [...screenStack.value, screen];
}

/** Counts what the home has opened, so that the same screen opened again keeps nothing of the former. */
export const homeVisits = signal(0);

/** The home can stay in sight beside a screen: what it opens takes that screen's place. */
export function openFromHome(open: () => void): void {
    batch(() => {
        homeVisits.value += 1;
        screenStack.value = ['home'];
        open();
    });
}

export function pop(): void {
    if (screenStack.value.length <= 1) return;
    navDirection.value = 'back';
    screenStack.value = screenStack.value.slice(0, -1);
}

export function replace(screen: ScreenName): void {
    navDirection.value = 'none';
    screenStack.value = [screen];
}

export function replaceStack(screens: readonly ScreenName[]): void {
    navDirection.value = 'none';
    screenStack.value = screens.length > 0 ? [...screens] : ['loading'];
}

/** Replace the top screen in the stack without changing the rest of the history. */
export function swap(screen: ScreenName): void {
    navDirection.value = 'forward';
    const stack = screenStack.value;
    screenStack.value = [...stack.slice(0, -1), screen];
}

export function switchTab(tab: ScreenName): void {
    if (!isRootScreen(tab)) return;
    replace(tab);
}

/** Leave a nested flow, or return to Wallet when the current screen is already a root. */
export function goBackOrHome(): void {
    if (canGoBack.value) {
        pop();
        return;
    }
    switchTab('home');
}

export const activeTab = computed<ScreenName | null>(() => {
    const stack = screenStack.value;
    for (const s of [...stack].reverse()) {
        if (isRootScreen(s)) return s;
    }
    const current = stack[stack.length - 1];
    if (current?.startsWith('settings-') || current === 'sites') return 'settings';
    if (current === 'accounts' || current?.startsWith('account-') || current === 'add-account') return 'settings';
    return null;
});
