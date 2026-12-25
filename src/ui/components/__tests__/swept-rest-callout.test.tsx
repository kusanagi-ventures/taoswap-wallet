// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { i18n, initLanguage } from '../../../i18n';
import frStaking from '../../../i18n/locales/fr/staking.json';
import type { SweptRest } from '../../../shared/types';

const sendMessage = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', () => ({ sendMessage }));

import { SweptRestCallout } from '../SweptRestCallout';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const sale = (amountRao: string) => ({ address: ALICE, hotkey: ALICE, netuid: 64, amountRao });
const ALPHA: SweptRest = { netuid: 64, amountRao: '300000000', minimumRao: '20000000' };
const TAO: SweptRest = { netuid: 0, amountRao: '19999999', minimumRao: '20000000' };

beforeAll(async () => {
    await initLanguage();
    i18n.addResourceBundle('fr', 'staking', frStaking, true, true);
});
beforeEach(() => {
    sendMessage.mockReset();
});
afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('en');
});

describe('SweptRestCallout', () => {
    it.each([
        ['en', 'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.'],
        ['fr', "Ce qui reste (0.3 Alpha) vaut moins de 0.02 TAO : le réseau l'unstake aussi."],
    ])('says in %s what goes with the sale', async (language, sentence) => {
        await i18n.changeLanguage(language);
        sendMessage.mockResolvedValue([ALPHA]);
        const { container } = render(<SweptRestCallout sale={sale('4700000000')} />);
        await waitFor(() => expect(container.textContent).toBe(sentence));
        expect(sendMessage.mock.calls).toEqual([['get_swept_rests', sale('4700000000')]]);
    });

    it('names the subnet of each when several go', async () => {
        sendMessage.mockResolvedValue([ALPHA, TAO]);
        const { container } = render(<SweptRestCallout sale={{ address: ALICE, callDataHex: '0x00' }} />);
        await waitFor(() =>
            expect([...container.querySelectorAll('.inline-warning')].map((line) => line.textContent)).toEqual([
                'What stays (0.3 Alpha, SN64) is worth under 0.02 TAO, so the network unstakes it too.',
                'What stays (0.019999999 TAO, SN0) is worth under 0.02 TAO, so the network unstakes it too.',
            ]),
        );
    });

    it('says nothing without a sale, before the read, and when it fails', async () => {
        const { container, rerender } = render(<SweptRestCallout sale={null} />);
        expect(sendMessage).not.toHaveBeenCalled();
        sendMessage.mockRejectedValue(new Error('node away'));
        rerender(<SweptRestCallout sale={sale('1')} />);
        await act(async () => {});
        expect(sendMessage).toHaveBeenCalledOnce();
        expect(container.textContent).toBe('');
    });

    it('drops what it said of another sale, however late its answer', async () => {
        const answers: Array<(rests: SweptRest[]) => void> = [];
        sendMessage.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
        const { container, rerender } = render(<SweptRestCallout sale={sale('1')} />);
        rerender(<SweptRestCallout sale={sale('1')} />);
        rerender(<SweptRestCallout sale={sale('2')} />);
        expect(answers).toHaveLength(2);
        await act(async () => answers[1]([ALPHA]));
        await act(async () => answers[0]([TAO]));
        expect(container.textContent).toContain('0.3 Alpha');
        rerender(<SweptRestCallout sale={sale('3')} />);
        await waitFor(() => expect(container.textContent).toBe(''));
    });
});
