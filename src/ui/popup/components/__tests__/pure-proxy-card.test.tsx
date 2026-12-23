// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupI18nForTests } from '../../../../i18n/test-setup';
import { KIND, type ProxyRelationship, type VaultAccountPublicInfo } from '../../../../shared/types';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { walletState } from '../../../lib/store';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});
vi.mock('../../../lib/api', () => ({ sendMessage: vi.fn(async () => ({ isOwnedByMultisig: true })) }));
vi.mock('../../../components/ContextMenu', () => ({
    ContextMenu: ({ items }: { items: Array<{ label: string; onClick: () => void }> }) => (
        <>
            {items.map((item) => (
                <button key={item.label} type="button" onClick={item.onClick}>
                    {item.label}
                </button>
            ))}
        </>
    ),
}));

import { PureProxyCard } from '../PureProxyCard';

const MULTISIG = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const CREATED = '2026-01-01T00:00:00.000Z';
const pure = {
    id: 'pure',
    label: 'Treasury',
    address: PURE,
    createdAt: CREATED,
    signer: { kind: KIND.pure_proxy },
} as VaultAccountPublicInfo;
const relationship = {
    id: 'rel',
    kind: KIND.pure_proxy,
    delegateAddress: MULTISIG,
    realAddress: PURE,
    proxyType: 'Any',
    delay: 0,
    createdAt: CREATED,
    realPaysFee: false,
    verified: true,
    verifiedAt: Date.now(),
} as ProxyRelationship;

function openRemoval(balanceRao: string) {
    walletState.value = makePopupState({
        hasVault: true,
        isLocked: false,
        pureProxyMetas: [
            {
                address: PURE,
                spawner: MULTISIG,
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 1,
                creationExtrinsicIndex: 1,
            },
        ],
    });
    render(
        <PureProxyCard
            pureAccount={pure}
            relationship={relationship}
            multisigAddress={MULTISIG}
            balanceRao={balanceRao}
        />,
    );
    fireEvent.click(screen.getByText(/^Remove/));
}

describe('PureProxyCard removal', () => {
    beforeAll(async () => {
        await setupI18nForTests();
    });
    afterEach(cleanup);

    it('says that destroying an account that holds TAO loses it, and does not offer it', () => {
        openRemoval('2000000000');
        expect(screen.getByText(/holds 2 TAO.*permanently inaccessible/)).toBeDefined();
        expect(screen.queryByText('Remove from chain')).toBeNull();
        expect(screen.getByText('Remove from wallet')).toBeDefined();
    });

    it('offers it once the account is empty', () => {
        openRemoval('0');
        expect(screen.getByText('Remove from chain')).toBeDefined();
    });
});
