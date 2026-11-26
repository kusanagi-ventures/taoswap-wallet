import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGUAGES } from '../languages';

const EXPECTED_ACTION_COPY: Readonly<Record<string, string>> = {
    en: 'Use these actions to swap, send, receive, or manage locked stake from the selected account.',
    es: 'Usa estas acciones para intercambiar, enviar, recibir o gestionar locked stake desde la cuenta seleccionada.',
    fr: 'Utilisez ces actions pour swapper, envoyer, recevoir ou gérer le locked stake du compte sélectionné.',
    ja: '選択中のアカウントからスワップ、送信、受信、locked stake 管理を行えます。',
    ko: '선택한 계정에서 스왑, 전송, 수신 또는 locked stake 관리를 수행합니다.',
    'pt-BR': 'Use estas ações para trocar, enviar, receber ou gerenciar locked stake na conta selecionada.',
    ru: 'Используйте эти действия, чтобы обменивать, отправлять, получать или управлять locked stake выбранного аккаунта.',
    zh: '使用这些操作从当前账户交换、发送、接收或管理 locked stake。',
};

describe('Home guided-tour action copy', () => {
    it('matches the four remaining Home actions in every supported locale', () => {
        const supportedCodes = SUPPORTED_LANGUAGES.map(({ code }) => code).sort();
        expect(Object.keys(EXPECTED_ACTION_COPY).sort()).toEqual(supportedCodes);

        for (const code of supportedCodes) {
            const tour = JSON.parse(
                readFileSync(resolve(process.cwd(), 'src/i18n/locales', code, 'tour.json'), 'utf8'),
            ) as { homeFirstAccount: { actions: { body: { default: string } } } };
            expect(tour.homeFirstAccount.actions.body.default, code).toBe(EXPECTED_ACTION_COPY[code]);
        }
    });
});
