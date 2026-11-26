export interface DocumentationLink {
    readonly text: string;
    readonly link: string;
    readonly sidebarText?: string;
}

export interface DocumentationGroup {
    readonly text: string;
    readonly items: readonly DocumentationLink[];
}

interface SidebarDocumentationGroup {
    text: string;
    items: DocumentationLink[];
}

export const documentationIndexRoutes = {
    accounts: '/accounts',
    settings: '/settings',
    technical: '/technical',
} as const;

const userGuideLinks: readonly DocumentationLink[] = [
    { text: 'Onboarding & Access', link: '/onboarding-and-access' },
    { text: 'Wallet Home', link: '/wallet-home' },
    { text: 'Discover', link: '/discover' },
    { text: 'Portfolio', link: '/portfolio' },
    { text: 'Staking', link: '/staking' },
    { text: 'Staked Positions', link: '/staked-positions' },
    { text: 'Locked Stake', link: '/locked-stake' },
    { text: 'Send & Receive', link: '/send-and-receive' },
    { text: 'Approval Flow', link: '/approval-flow' },
    { text: 'Sites & Permissions', link: '/sites-and-permissions' },
    { text: 'Pending Operations', link: '/pending-operations' },
    { text: 'Glossary', link: '/glossary' },
];

const accountLinks: readonly DocumentationLink[] = [
    { text: 'Accounts overview', sidebarText: 'Overview', link: documentationIndexRoutes.accounts },
    { text: 'Software accounts', sidebarText: 'Software', link: '/accounts/software' },
    { text: 'Ledger', link: '/accounts/ledger' },
    { text: 'Polkadot Vault', link: '/accounts/polkadot-vault' },
    { text: 'Watch-only', sidebarText: 'Watch-Only', link: '/accounts/watch-only' },
    { text: 'Multisig', link: '/accounts/multisig' },
    { text: 'Proxy', link: '/accounts/proxy' },
    { text: 'Pure Proxy', link: '/accounts/pure-proxy' },
    { text: 'Dev accounts', sidebarText: 'Dev Accounts', link: '/accounts/dev' },
];

const settingsLinks: readonly DocumentationLink[] = [
    { text: 'Settings overview', sidebarText: 'Overview', link: documentationIndexRoutes.settings },
    { text: 'Security', link: '/settings/security' },
    { text: 'Backup & Restore', link: '/settings/backup-and-restore' },
    { text: 'Network', link: '/settings/network' },
    { text: 'Staking settings', sidebarText: 'Staking', link: '/settings/staking' },
    { text: 'Appearance', link: '/settings/appearance' },
    { text: 'Developer Mode', link: '/settings/developer-mode' },
    { text: 'About', link: '/settings/about' },
];

const securityLinks: readonly DocumentationLink[] = [{ text: 'Security Model', link: '/security-model' }];

const technicalLinks: readonly DocumentationLink[] = [
    { text: 'Technical overview', link: documentationIndexRoutes.technical },
    { text: 'Development', link: '/technical/development' },
    { text: 'dApp Integration', link: '/technical/dapp-integration' },
];

const legalLinks: readonly DocumentationLink[] = [
    { text: 'Privacy Policy', link: '/privacy' },
    { text: 'Terms of Service', link: '/tos' },
    { text: 'Support', link: '/support' },
    { text: 'Security Policy', link: '/security' },
];

function createSidebarItems(items: readonly DocumentationLink[]): DocumentationLink[] {
    return items.map(({ link, sidebarText, text }) => ({ link, text: sidebarText ?? text }));
}

export const sidebarDocumentationGroups: SidebarDocumentationGroup[] = [
    { text: 'User Guide', items: createSidebarItems(userGuideLinks) },
    { text: 'Accounts', items: createSidebarItems(accountLinks) },
    { text: 'Settings', items: createSidebarItems(settingsLinks) },
    { text: 'Security', items: createSidebarItems(securityLinks) },
    { text: 'Technical', items: createSidebarItems(technicalLinks) },
    { text: 'Legal', items: createSidebarItems(legalLinks) },
];

export const homepageDocumentationGroups: readonly DocumentationGroup[] = [
    { text: 'Wallet guide', items: userGuideLinks },
    { text: 'Accounts', items: accountLinks },
    { text: 'Settings', items: settingsLinks },
    { text: 'Security, tech, legal', items: [...securityLinks, ...technicalLinks, ...legalLinks] },
];
