/** Source: TAOApp Mobile src/icons/glyphs.ts at c9ccddcd9ae9a6a90d0839f19ccd6f21e7763505.
 * Selected portable drawings retain their original geometry. Upstream notices are in contours.ts.
 */
import { FEATHER, TABLER, TABLER_FILLED } from './contours';
import { circle, cut, group, painted, path, rect, type IconGlyph, type IconNode } from './nodes';

const f = FEATHER;
const KEY: readonly IconNode[] = [
    circle(15.5, 8.5, 5.6),
    path('M13 7h5'),
    path('M15.5 7v3.3a1.3 1.3 0 0 0 2 1.1'),
    path('M11.4 12.6 3 21'),
    path('M5.6 18.4l1.9 1.9'),
    path('M8.1 15.9l1.6 1.6'),
];
const WALLET_POCKET = 'M20.5 11.4h-3.4a1.9 1.9 0 0 0 0 3.8h3.4a.5.5 0 0 0 .5-.5v-2.8a.5.5 0 0 0-.5-.5z';
const WALLET: readonly IconNode[] = [
    path('M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-3.8'),
    path('M20 11.4V8.5a1 1 0 0 0-1-1H6a2 2 0 0 1 0-4h11v4'),
    path(WALLET_POCKET),
];
const WALLET_ON: readonly IconNode[] = [WALLET[0], WALLET[1], path(WALLET_POCKET, 'filled')];
const PERSON: readonly IconNode[] = [circle(12, 7, 4), path('M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2')];
const PERSON_AREA = painted(PERSON, 'solid');
const PERSON_ON: readonly IconNode[] = [circle(12, 7, 4, 'filled'), PERSON[1]];
const GAP = 5.5;
const pair = (back: readonly IconNode[], front: readonly IconNode[]): IconNode[] => [
    cut([group(4.2, 0.8, 0.86, back)], [group(-3, 2.6, 0.86, PERSON_AREA)], GAP),
    group(-3, 2.6, 0.86, front),
];
const trio = (person: readonly IconNode[]): IconNode[] => [
    cut([group(-1.2, 0.6, 0.6, person), group(10, 0.6, 0.6, person)], [group(4.4, 8.2, 0.6, PERSON_AREA)], GAP),
    group(4.4, 8.2, 0.6, person),
];
const TWO = pair(PERSON, PERSON);
const TWO_PURE = pair(painted(PERSON, 'dashed'), PERSON);
const THREE = trio(PERSON);
const MARK = {
    plus: [path('M18.5 14.8v7.4M14.8 18.5h7.4')],
    import: [
        path('M14.8 20.4v.9a1.5 1.5 0 0 0 1.5 1.5h4.4a1.5 1.5 0 0 0 1.5-1.5v-.9'),
        path('M18.5 14.2v5.8'),
        path('M16.2 17.8l2.3 2.3 2.3-2.3'),
    ],
    clock: [circle(18.5, 18.5, 4.6), path('M18.5 16.3v2.4l1.5 1')],
    search: [circle(17.9, 17.9, 3.1), path('M20.2 20.2l2.2 2.2')],
    check: [path('M15.4 18.6l2.1 2.1 4.2-4.4')],
} satisfies Record<string, readonly IconNode[]>;
function marked(
    base: readonly IconNode[],
    mark: readonly IconNode[],
    shift: readonly [number, number] = [0, 0],
): IconNode[] {
    return [cut([group(shift[0], shift[1], 1, base)], [circle(18.5, 18.5, 6.4, 'solid')], 0), ...mark];
}
const SHIFT_THREE = [-1.4, -1.2] as const;
const QR: readonly IconNode[] = [
    rect(3, 3, 6, 6, 1),
    rect(15, 3, 6, 6, 1),
    rect(3, 15, 6, 6, 1),
    path('M6 6h.01M18 6h.01M6 18h.01'),
    path('M12 3v2M12 9v3h-3M3 12h.01M15 12h2M21 12v.01M12 16v.01M12 21v-2M21 15h-3a2 2 0 0 0-2 2v4M21 21v.01'),
];
const SWAP_RING: readonly IconNode[] = [
    path('M2 11.46A10 10 0 0 1 20.26 6.35L20.91 7'),
    path('M20.91 2.87V7H16.78'),
    path('M22 12.54A10 10 0 0 1 3.74 17.65L3.09 17'),
    path('M3.09 21.13V17H7.22'),
];
const TAU_IN_RING: readonly IconNode[] = [path('M8.6 8.8h6.8'), path('M12 8.8v5.4a1.7 1.7 0 0 0 2.6 1.4')];
const SUBNETS_LINES: readonly IconNode[] = [
    path('M18.5 18.5l2.5 2.5'),
    path('M4 6h16'),
    path('M4 12h4'),
    path('M4 18h4'),
];
const ARROW_QUARTER: readonly IconNode[] = [path('M13 18.8h9'), path('M18.9 15.5l3.3 3.3-3.3 3.3')];
const own = {
    restore: [path('M4 12a8 8 0 1 0 2.34-5.66'), path('M9.93 6.02 6.34 6.34 6.66 2.75')],
    backup: [path('M20 12a8 8 0 1 1-2.34-5.66'), path('M14.07 6.02 17.66 6.34 17.34 2.75')],
    savant: [
        path(
            'M9 4.5a.75.75 0 0 1 .721.544l.813 2.846a3.75 3.75 0 0 0 2.576 2.576l2.846.813a.75.75 0 0 1 0 1.442l-2.846.813a3.75 3.75 0 0 0-2.576 2.576l-.813 2.846a.75.75 0 0 1-1.442 0l-.813-2.846a3.75 3.75 0 0 0-2.576-2.576l-2.846-.813a.75.75 0 0 1 0-1.442l2.846-.813A3.75 3.75 0 0 0 7.466 7.89l.813-2.846A.75.75 0 0 1 9 4.5ZM18 1.5a.75.75 0 0 1 .728.568l.258 1.036c.236.94.97 1.674 1.91 1.91l1.036.258a.75.75 0 0 1 0 1.456l-1.036.258c-.94.236-1.674.97-1.91 1.91l-.258 1.036a.75.75 0 0 1-1.456 0l-.258-1.036a2.625 2.625 0 0 0-1.91-1.91l-1.036-.258a.75.75 0 0 1 0-1.456l1.036-.258a2.625 2.625 0 0 0 1.91-1.91l.258-1.036A.75.75 0 0 1 18 1.5ZM16.5 15a.75.75 0 0 1 .712.513l.394 1.183c.15.447.5.799.948.948l1.183.395a.75.75 0 0 1 0 1.422l-1.183.395c-.447.15-.799.5-.948.948l-.395 1.183a.75.75 0 0 1-1.422 0l-.395-1.183a1.5 1.5 0 0 0-.948-.948l-1.183-.395a.75.75 0 0 1 0-1.422l1.183-.395c.447-.15.799-.5.948-.948l.395-1.183A.75.75 0 0 1 16.5 15Z',
            'solid',
        ),
    ],
} satisfies Record<string, readonly IconNode[]>;
const one = (nodes: readonly IconNode[], selected?: readonly IconNode[]): IconGlyph =>
    selected ? { nodes, selected } : { nodes };
export const ICONS = {
    open: one(f['chevron-right']),
    back: one(f['chevron-left']),
    expand: one(f['chevron-down']),
    collapse: one(f['chevron-up']),
    close: one(f.x),
    external: one(f['external-link']),
    more: one(f['more-vertical']),
    add: one(f.plus),
    remove: one(f.minus),
    delete: one(f['trash-2']),
    rename: one(f['edit-2']),
    copy: one(f.copy),
    search: one(f.search),
    share: one(f.upload),
    import: one(f.download),
    backup: one(own.backup),
    restore: one(own.restore),
    regenerate: one(f['refresh-cw']),
    done: one(f.check),
    success: one(f['check-circle']),
    failure: one(f['x-circle']),
    help: one(f['help-circle']),
    warning: one(f['alert-circle']),
    info: one(f.info),
    locked: one(f.lock),
    pending: one(f.clock, TABLER_FILLED.clock),
    favorite: one(f.star, TABLER_FILLED.star),
    send: one(f.send),
    receive: one(f.download),
    swap: one([...SWAP_RING, ...TAU_IN_RING], [cut([circle(12, 12, 7.2, 'solid')], TAU_IN_RING, 'line'), ...SWAP_RING]),
    flip: one(f.repeat),
    wallet: one(WALLET, WALLET_ON),
    portfolio: one(f['pie-chart']),
    'trend-up': one(f['trending-up']),
    'trend-down': one(f['trending-down']),
    'create-account': one(marked(KEY, MARK.plus)),
    'import-account': one(marked(KEY, MARK.import)),
    'watch-only': one(f.eye),
    'scan-qr': one(QR),
    person: one(PERSON),
    accounts: one([
        cut([group(-2, -1, 1, PERSON)], [circle(17.6, 17.6, 5.4, 'solid')], GAP),
        group(11.2, 11.2, 0.53, TABLER.settings),
    ]),
    proxy: one(TWO),
    'pure-proxy': one(TWO_PURE),
    'transfer-ownership': one([cut(TWO_PURE, ARROW_QUARTER, GAP), ...ARROW_QUARTER]),
    multisig: one(THREE, trio(PERSON_ON)),
    'multisig-create': one(marked(THREE, MARK.plus, SHIFT_THREE)),
    'multisig-import': one(marked(THREE, MARK.import, SHIFT_THREE)),
    operation: one(marked(THREE, MARK.clock, SHIFT_THREE)),
    settings: one(f.settings),
    'swap-settings': one(f.settings),
    security: one(f.shield),
    theme: one(f.sun),
    'theme-system': one(TABLER_FILLED.contrast),
    'theme-dark': one(f.moon),
    'theme-light': one(f.sun),
    developers: one(TABLER.code),
    node: one(f.server),
    document: one(f['file-text']),
    site: one(f.globe),
    savant: one(own.savant),
    feedback: one(f['message-circle']),
    'sorted-down': one(TABLER_FILLED['caret-down']),
    'sorted-up': one(TABLER_FILLED['caret-up']),
    sort: one(TABLER.selector),
    discord: one(TABLER['brand-discord']),
    github: one(TABLER['brand-github']),
    'tab-subnets': one([circle(15, 15, 4), ...SUBNETS_LINES], [circle(15, 15, 4, 'filled'), ...SUBNETS_LINES]),
} satisfies Record<string, IconGlyph>;
export type IconName = keyof typeof ICONS;
