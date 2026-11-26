/**
 * Regression test for the infinite render loop in MultisigOperationSection
 * (src/ui/components/__tests__/multisig-operation-section-render-loop.test.tsx).
 *
 * Scenario: a multisig screen mounts BEFORE the first pending reconcile has populated
 * `pendingMultisigOps[address]`. The screen then passes `... ?? []` as the `operations`
 * prop — a fresh array identity on every render. The section derives a Set from that
 * array in a useMemo and reported it to the parent via `onProxyAddressesChange` on every
 * identity change; the parent stored it with setState, re-rendered, re-created the `[]`,
 * and the popup spun in an infinite render/effect loop until Chrome killed the page.
 *
 * The fix: the section only invokes `onProxyAddressesChange` when the set CONTENT
 * changes. This test wires the exact unstable-prop parent and asserts the loop settles.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'preact/hooks';
import { cleanup, render } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { KIND, type PendingMultisigOp } from '../../../shared/types';
import { makePopupState } from '../../../test-helpers/popup-state';
import { walletState } from '../../lib/store';
import { MultisigOperationSection } from '../MultisigOperationSection';

beforeAll(async () => {
    await initLanguage();
});

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(async () => ({})),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...(args as [])),
}));

vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: {
            getURL: () => 'mock://icon-128.png',
        },
        storage: { local: { get: vi.fn(() => Promise.resolve({})) } },
    },
}));

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

const MULTISIG_ADDRESS = 'MSIG_ADDR';

function makeMultisigState() {
    const base = makePopupState();
    return {
        ...base,
        accounts: [
            ...base.accounts,
            {
                id: 'acct_msig',
                label: 'Treasury',
                address: MULTISIG_ADDRESS,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.multisig,
                    threshold: 2,
                    signatories: ['ADDR_A', 'ADDR_B', 'ADDR_C'],
                },
            },
        ],
        // Deliberately NO pendingMultisigOps key for MULTISIG_ADDRESS: the pre-reconcile state.
        pendingMultisigOps: {},
    };
}

describe('MultisigOperationSection render-loop regression', () => {
    it('settles when the operations prop has unstable identity (pre-reconcile `?? []`)', async () => {
        walletState.value = makeMultisigState();

        let parentRenderCount = 0;
        let proxyAddressesCallbackCount = 0;

        function Harness() {
            parentRenderCount++;
            const [, setProxyAddrs] = useState<Set<string>>(new Set());
            const ops: PendingMultisigOp[] = (walletState.value.pendingMultisigOps ?? {})[MULTISIG_ADDRESS] ?? [];
            return (
                <MultisigOperationSection
                    multisigAddress={MULTISIG_ADDRESS}
                    operations={ops}
                    loading
                    onExecuteResult={() => {}}
                    onProxyAddressesChange={(set) => {
                        proxyAddressesCallbackCount++;
                        setProxyAddrs(set);
                    }}
                />
            );
        }

        render(<Harness />);

        // Let several effect-flush cycles pass; the old code re-rendered on every one.
        for (let i = 0; i < 5; i++) {
            await new Promise((resolve) => setTimeout(resolve, 30));
        }

        // Content never changes (always the empty set), so the parent must be notified at
        // most once and the render count must stay flat instead of growing per cycle.
        expect(proxyAddressesCallbackCount).toBeLessThanOrEqual(1);
        expect(parentRenderCount).toBeLessThanOrEqual(3);
    });
});
