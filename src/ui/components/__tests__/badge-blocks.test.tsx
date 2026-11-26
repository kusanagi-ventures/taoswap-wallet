/**
 * Unit tests for badge-blocksx (src/ui/components/__tests__/badge-blocks.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { BadgeBlocks, buildBadgeBlocks, type BadgeBlockDef } from '../ui';
import {
    KIND,
    type ProxyRelationship,
    type PureProxyMetaEntry,
    type VaultAccountPublicInfo,
} from '../../../shared/types';
import { POLKADOT_VAULT_BADGE } from '../../../shared/constants';

afterEach(cleanup);

function baseProxyRel(
    partial: Partial<ProxyRelationship> & Pick<ProxyRelationship, 'delegateAddress' | 'realAddress'>,
): ProxyRelationship {
    return {
        id: 'rel_default',
        kind: KIND.proxy,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...partial,
    };
}

function basePureRel(
    partial: Partial<ProxyRelationship> & Pick<ProxyRelationship, 'delegateAddress' | 'realAddress'>,
): ProxyRelationship {
    return {
        id: 'rel_pure_default',
        kind: KIND.pure_proxy,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...partial,
    };
}

function pureMetaForAccount(
    account: VaultAccountPublicInfo,
    overrides: Partial<PureProxyMetaEntry> = {},
): PureProxyMetaEntry {
    return {
        address: account.address,
        spawner: '5X',
        proxyType: 'Any',
        spawnerIndex: 0,
        creationHeight: 100,
        creationExtrinsicIndex: 0,
        ...overrides,
    };
}

function makeAccount(overrides: Partial<VaultAccountPublicInfo> = {}): VaultAccountPublicInfo {
    return {
        id: 'acct_1',
        label: 'Test',
        address: '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX',
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
        ...overrides,
    };
}

describe('BadgeBlocks component', () => {
    it('renders nothing for empty blocks', () => {
        const { container } = render(<BadgeBlocks blocks={[]} />);
        expect(container.innerHTML).toBe('');
    });

    it('renders blocks with correct type class', () => {
        const blocks: BadgeBlockDef[] = [
            { type: 'ledger', label: 'LEDGER:IDX: 2', tooltip: 'Ledger · account index 2 on device' },
        ];
        const { container } = render(<BadgeBlocks blocks={blocks} />);
        const el = container.querySelector('.badge-block--ledger');
        expect(el).toBeTruthy();
        expect(el!.textContent).toBe('LEDGERIDX: 2');
    });

    it('clickable blocks call onClick with stopPropagation', () => {
        const onClick = vi.fn();
        const blocks: BadgeBlockDef[] = [{ type: 'proxy', label: 'PROXY:Any', onClick }];
        const { container } = render(<BadgeBlocks blocks={blocks} />);
        const el = container.querySelector('.badge-block--proxy')!;
        expect(el.className).toContain('badge-block--clickable');
        expect(el.tagName).toBe('BUTTON');
        expect(el.getAttribute('role')).toBeNull();

        const event = new MouseEvent('click', { bubbles: true });
        const stopSpy = vi.spyOn(event, 'stopPropagation');
        el.dispatchEvent(event);
        expect(onClick).toHaveBeenCalled();
        expect(stopSpy).toHaveBeenCalled();
    });

    it('non-clickable blocks have no role=button', () => {
        const blocks: BadgeBlockDef[] = [{ type: 'watch', label: 'WATCH ONLY' }];
        render(<BadgeBlocks blocks={blocks} />);
        const el = screen.getByText('WATCH');
        expect(el.className).not.toContain('badge-block--clickable');
        expect(el.getAttribute('role')).toBeNull();
    });

    it('splits label with colon into two lines', () => {
        const blocks: BadgeBlockDef[] = [{ type: 'pure', label: 'PURE:Any', tooltip: 'Pure proxy (Any)' }];
        render(<BadgeBlocks blocks={blocks} />);
        expect(screen.getByText('PURE').tagName).toBe('SPAN');
        expect(screen.getByText('Any')).toBeTruthy();
    });

    it('splits label with space into two lines', () => {
        const blocks: BadgeBlockDef[] = [{ type: 'multisig', label: 'MS 2/3', tooltip: 'Multisig 2/3' }];
        render(<BadgeBlocks blocks={blocks} />);
        expect(screen.getByText('MS')).toBeTruthy();
        expect(screen.getByText('2/3')).toBeTruthy();
    });

    it('splits ledger badge label on first colon into two lines', () => {
        const blocks: BadgeBlockDef[] = [
            { type: 'ledger', label: 'LEDGER:IDX: 0', tooltip: 'Ledger · account index 0 on device' },
        ];
        render(<BadgeBlocks blocks={blocks} />);
        expect(screen.getByText('LEDGER').tagName).toBe('SPAN');
        expect(screen.getByText('IDX: 0')).toBeTruthy();
    });
});

describe('buildBadgeBlocks', () => {
    it('returns empty for plain software account', () => {
        const result = buildBadgeBlocks(makeAccount());
        expect(result).toEqual([]);
    });

    it('returns ledger badge with index (compact)', () => {
        const acc = makeAccount({
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0x00',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 3,
                ledgerAddressOffset: 0,
            },
        });
        const result = buildBadgeBlocks(acc, { compact: true });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('ledger');
        expect(result[0].label).toBe('LEDGER:IDX: 3');
        expect(result[0].tooltip).toBe('Ledger · account index 3');
    });

    it('returns ledger badge with index (non-compact)', () => {
        const acc = makeAccount({
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0x00',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        });
        const result = buildBadgeBlocks(acc, { compact: false });
        expect(result[0].label).toBe('LEDGER:IDX: 0');
        expect(result[0].tooltip).toBe('Ledger · account index 0');
    });

    it('returns M for multisig account', () => {
        const acc = makeAccount({
            signer: { kind: KIND.multisig, signatories: ['5A', '5B', '5C'], threshold: 2 },
        });
        const result = buildBadgeBlocks(acc, { compact: true });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('multisig');
        expect(result[0].label).toBe('MULTISIG 2/3');
    });

    it('returns W for watch-only account', () => {
        const acc = makeAccount({
            signer: { kind: KIND.watch_only },
        });
        const result = buildBadgeBlocks(acc, { compact: true });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('watch');
        expect(result[0].label).toBe('WATCH ONLY');
    });

    it('returns two-line POLKADOT VAULT badge for qr_signer account', () => {
        const acc = makeAccount({
            cryptoType: 'sr25519',
            signer: { kind: KIND.qr_signer, publicKeyHex: '0xaa' },
        });
        const result = buildBadgeBlocks(acc, { compact: true });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('vault');
        expect(result[0].lines).toEqual([...POLKADOT_VAULT_BADGE.lines]);
        expect(result[0].label).toBe(POLKADOT_VAULT_BADGE.label);
        expect(result[0].tooltip).toBe('Polkadot Vault (air-gapped QR signer)');
    });

    it('returns PURE with proxyType for pure proxy', () => {
        const acc = makeAccount({
            signer: { kind: KIND.pure_proxy },
        });
        const result = buildBadgeBlocks(acc, {
            compact: true,
            pureProxyMetas: [pureMetaForAccount(acc, { proxyType: 'Staking' })],
        });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('pure');
        expect(result[0].label).toBe('PURE:Staking');
    });

    it('shows PURE NOT FOUND when chain status confirms missing pure proxy relationship', () => {
        const acc = makeAccount({
            signer: { kind: KIND.pure_proxy },
        });
        const result = buildBadgeBlocks(acc, {
            compact: true,
            pureProxyMetas: [pureMetaForAccount(acc, { proxyType: 'Any' })],
            pureProxyChainStatuses: {
                [acc.address]: {
                    status: 'not_found',
                    genesisHash: '0xgenesis',
                    checkedAt: 1,
                },
            },
        });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('pure');
        expect(result[0].label).toBe('PURE:NOT FOUND');
        expect(result[0].tooltip).toBe('Pure Proxy (Not found on this network)');
    });

    it('shows count when allAccounts reveals multiple pure proxy types', () => {
        const acc = makeAccount({
            signer: { kind: KIND.pure_proxy },
        });
        const controllerAcc = makeAccount({
            address: '5Controller',
        });
        const proxyRelationships = [
            basePureRel({
                id: 'r1',
                delegateAddress: controllerAcc.address,
                realAddress: acc.address,
                proxyType: 'Any',
            }),
            basePureRel({
                id: 'r2',
                delegateAddress: controllerAcc.address,
                realAddress: acc.address,
                proxyType: 'Staking',
            }),
        ];
        const compact = buildBadgeBlocks(acc, {
            compact: true,
            allAccounts: [acc, controllerAcc],
            proxyRelationships,
            pureProxyMetas: [pureMetaForAccount(acc)],
        });
        expect(compact[0].label).toBe('PURE:2');
        expect(compact[0].tooltip).toBe('Pure Proxy (Any (0), Staking (0))');
        const full = buildBadgeBlocks(acc, {
            compact: false,
            allAccounts: [acc, controllerAcc],
            proxyRelationships,
            pureProxyMetas: [pureMetaForAccount(acc)],
        });
        expect(full[0].label).toBe('PURE: 2');
    });

    it('shows single type name when allAccounts reveals one pure proxy type', () => {
        const acc = makeAccount({
            signer: { kind: KIND.pure_proxy },
        });
        const controllerAcc = makeAccount({
            address: '5Controller',
        });
        const proxyRelationships = [
            basePureRel({
                id: 'r1',
                delegateAddress: controllerAcc.address,
                realAddress: acc.address,
                proxyType: 'Staking',
            }),
        ];
        const result = buildBadgeBlocks(acc, {
            compact: true,
            allAccounts: [acc, controllerAcc],
            proxyRelationships,
            pureProxyMetas: [pureMetaForAccount(acc)],
        });
        expect(result[0].label).toBe('PURE:Staking');
    });

    it('normalizes legacy Unknown(0) pure proxy type to Any', () => {
        const acc = makeAccount({
            signer: { kind: KIND.pure_proxy },
        });
        const controllerAcc = makeAccount({
            address: '5Controller',
        });
        const proxyRelationships = [
            basePureRel({
                id: 'r1',
                delegateAddress: controllerAcc.address,
                realAddress: acc.address,
                proxyType: 'Unknown(0)',
            }),
        ];
        const result = buildBadgeBlocks(acc, {
            compact: true,
            allAccounts: [acc, controllerAcc],
            proxyRelationships,
            pureProxyMetas: [pureMetaForAccount(acc, { proxyType: 'Unknown(0)' })],
        });
        expect(result[0].label).toBe('PURE:Any');
        expect(result[0].tooltip).toBe('Pure Proxy (Any (0))');
    });

    it('shows count when same pure proxy type has different delays', () => {
        const acc = makeAccount({ signer: { kind: KIND.pure_proxy } });
        const controllerAcc = makeAccount({ address: '5Controller' });
        const proxyRelationships = [
            basePureRel({
                id: 'r1',
                delegateAddress: controllerAcc.address,
                realAddress: acc.address,
                proxyType: 'Any',
                delay: 0,
            }),
            basePureRel({
                id: 'r2',
                delegateAddress: controllerAcc.address,
                realAddress: acc.address,
                proxyType: 'Any',
                delay: 1,
            }),
        ];
        const result = buildBadgeBlocks(acc, {
            compact: true,
            allAccounts: [acc, controllerAcc],
            proxyRelationships,
            pureProxyMetas: [pureMetaForAccount(acc)],
        });
        expect(result[0].label).toBe('PURE:2');
        expect(result[0].tooltip).toBe('Pure Proxy (Any (0), Any (1))');
    });

    it('shows delay in tooltip for proxy relationships', () => {
        const acc = makeAccount();
        const proxyRelationships = [
            baseProxyRel({ id: 'p1', realAddress: acc.address, delegateAddress: '5A', proxyType: 'Any', delay: 0 }),
            baseProxyRel({ id: 'p2', realAddress: acc.address, delegateAddress: '5B', proxyType: 'Staking', delay: 5 }),
        ];
        const result = buildBadgeBlocks(acc, { compact: true, proxyRelationships });
        expect(result[0].label).toBe('PROXY:2');
        expect(result[0].tooltip).toBe('Proxy: Any (0), Staking (5)');
    });

    it('returns [Signer][Proxy] for ledger + proxy', () => {
        const acc = makeAccount({
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0x00',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        });
        const proxyRelationships = [
            baseProxyRel({
                id: 'p1',
                kind: KIND.proxy,
                realAddress: acc.address,
                delegateAddress: '5Real',
                proxyType: 'Any',
                verified: true,
            }),
        ];
        const result = buildBadgeBlocks(acc, { compact: true, proxyRelationships });
        expect(result).toHaveLength(2);
        expect(result[0].type).toBe('ledger');
        expect(result[0].label).toBe('LEDGER:IDX: 0');
        expect(result[1].type).toBe('proxy');
        expect(result[1].label).toBe('PROXY:Any');
    });

    it('returns only proxy for software + proxy', () => {
        const acc = makeAccount();
        const proxyRelationships = [
            baseProxyRel({
                id: 'p1',
                kind: KIND.proxy,
                realAddress: acc.address,
                delegateAddress: '5Real',
                proxyType: 'Staking',
                verified: true,
            }),
        ];
        const result = buildBadgeBlocks(acc, { compact: true, proxyRelationships });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('proxy');
    });

    it('respects compact option for proxy labels', () => {
        const acc = makeAccount();
        const proxyRelationships = [
            baseProxyRel({
                id: 'p1',
                kind: KIND.proxy,
                realAddress: acc.address,
                delegateAddress: '5A',
                proxyType: 'Any',
                verified: true,
            }),
        ];
        const compact = buildBadgeBlocks(acc, { compact: true, proxyRelationships });
        const full = buildBadgeBlocks(acc, { compact: false, proxyRelationships });
        expect(compact[0].label).toBe('PROXY:Any');
        expect(full[0].label).toBe('PROXY: Any');
    });

    it('omits onClick when clickable is false', () => {
        const acc = makeAccount({
            signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
        });
        const result = buildBadgeBlocks(acc, { clickable: false }, { onMultisigClick: () => {} });
        expect(result[0].onClick).toBeUndefined();
    });

    it('includes onClick when clickable is true', () => {
        const handler = vi.fn();
        const acc = makeAccount({
            signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
        });
        const result = buildBadgeBlocks(acc, { clickable: true }, { onMultisigClick: handler });
        expect(result[0].onClick).toBeDefined();
    });

    it('omits onClick when isEditing is true', () => {
        const handler = vi.fn();
        const acc = makeAccount({
            signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
        });
        const result = buildBadgeBlocks(acc, { clickable: true, isEditing: true }, { onMultisigClick: handler });
        expect(result[0].onClick).toBeUndefined();
    });

    it('shows count for multiple proxy types', () => {
        const acc = makeAccount();
        const proxyRelationships = [
            baseProxyRel({
                id: 'p1',
                realAddress: acc.address,
                delegateAddress: '5A',
                proxyType: 'Any',
                verified: true,
            }),
            baseProxyRel({
                id: 'p2',
                realAddress: acc.address,
                delegateAddress: '5B',
                proxyType: 'Staking',
                verified: true,
            }),
        ];
        const compact = buildBadgeBlocks(acc, { compact: true, proxyRelationships });
        expect(compact[0].label).toBe('PROXY:2');
        const full = buildBadgeBlocks(acc, { compact: false, proxyRelationships });
        expect(full[0].label).toBe('PROXY: 2');
    });

    it('returns 3-line badge when ledgerDeviceName is present', () => {
        const acc = makeAccount({
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0xaabbccdd',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
                ledgerDeviceName: 'Nano S Plus',
            },
        });
        const result = buildBadgeBlocks(acc);
        expect(result).toHaveLength(1);
        expect(result[0].lines).toEqual(['LEDGER', 'Nano S Plus', 'IDX: 0']);
        expect(result[0].label).toBe('LEDGER Nano S Plus IDX: 0');
    });

    it('strips "Ledger " prefix from deviceName in 3-line badge', () => {
        const acc = makeAccount({
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0xaabbccdd',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 2,
                ledgerAddressOffset: 0,
                ledgerDeviceName: 'Ledger Nano X',
            },
        });
        const result = buildBadgeBlocks(acc);
        expect(result[0].lines![1]).toBe('Nano X');
    });

    it('includes ledgerKeyHint without accenting index matches inside it', () => {
        const acc = makeAccount({
            signer: {
                kind: KIND.ledger,
                publicKeyHex: '0xaabbccdd',
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
                ledgerDeviceName: 'Nano S Plus',
                ledgerKeyHint: 'ae0faa5f',
            },
        });
        const result = buildBadgeBlocks(acc);
        expect(result[0].tooltip).toContain('(ae0faa5f)');

        const { container } = render(<>{result[0].tooltipContent}</>);
        const accents = [...container.querySelectorAll('span')];
        expect(accents.map((accent) => accent.textContent)).toEqual(['Nano S Plus', '0']);
    });
});

describe('BadgeBlocks renderer with lines prop', () => {
    it('renders 3 spans in a square badge when lines provided', () => {
        const blocks: BadgeBlockDef[] = [
            {
                type: 'ledger',
                label: 'LEDGER Nano S Plus IDX: 0',
                lines: ['LEDGER', 'Nano S Plus', 'IDX: 0'],
                tooltip: 'Ledger · Nano S Plus · account index 0',
            },
        ];
        const { container } = render(<BadgeBlocks blocks={blocks} />);
        const el = container.querySelector('.badge-block--ledger')!;
        expect(el).toBeTruthy();
        const spans = el.querySelectorAll('span');
        expect(spans).toHaveLength(3);
        expect(spans[0].textContent).toBe('LEDGER');
        expect(spans[1].textContent).toBe('Nano S Plus');
        expect(spans[2].textContent).toBe('IDX: 0');
    });
});
