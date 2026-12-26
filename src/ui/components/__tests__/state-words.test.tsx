// @vitest-environment jsdom
/** The state of an address, a proxy or a call reads in the language of the wallet. */
import { render } from '@testing-library/preact';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../../i18n';
import frAccounts from '../../../i18n/locales/fr/accounts.json';
import frCommon from '../../../i18n/locales/fr/common.json';
import frSend from '../../../i18n/locales/fr/send.json';
import { setupI18nForTests } from '../../../i18n/test-setup';
import { KIND, type VaultAccountPublicInfo } from '../../../shared/types';
import { getVerificationLabel } from '../../popup/lib/proxy-verification';
import { AddressValidationHint, buildBadgeBlocks } from '../ui';

vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'en' } });

beforeAll(async () => {
    await setupI18nForTests();
    i18n.addResourceBundle('fr', 'accounts', frAccounts);
    i18n.addResourceBundle('fr', 'common', frCommon);
    i18n.addResourceBundle('fr', 'send', frSend);
    await i18n.changeLanguage('fr');
});

afterAll(() => i18n.changeLanguage('en'));

describe('a state', () => {
    it.each([
        [true, 'Adresse valide'],
        [false, 'Adresse SS58 invalide.'],
    ])('of an address, valid: %s', (valid, shown) => {
        expect(render(<AddressValidationHint valid={valid} />).container.textContent).toBe(shown);
    });

    it.each([
        ['verified', 'Vérifié'],
        ['not_found', 'Introuvable'],
        ['checking', 'Vérification…'],
    ] as const)('of a proxy on chain: %s', (status, shown) => {
        expect(getVerificationLabel(status).text).toBe(shown);
    });

    it('of a pure proxy that the network does not hold', () => {
        const address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        const account = { address, signer: { kind: KIND.pure_proxy } } as VaultAccountPublicInfo;
        const status = { status: 'not_found' as const, genesisHash: '0x', checkedAt: 1 };
        const [badge] = buildBadgeBlocks(account, { pureProxyChainStatuses: { [address]: status } });
        expect([badge.label, badge.tooltip]).toEqual(['PURE:INTROUVABLE', 'Pure Proxy (Introuvable sur ce réseau)']);
    });
});
