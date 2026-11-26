import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../../../../i18n';
import { formatDelayedProxyConfirmWarning } from '../../../../../shared/proxy-timelock';

beforeAll(async () => {
    await initLanguage();
});

describe('formatDelayedProxyConfirmWarning', () => {
    it('formats staking confirm warning with blocks and time', () => {
        expect(formatDelayedProxyConfirmWarning(3, 12, 'staking')).toBe(
            'This proxy has a 3-block delay. Your staking transaction will be announced, not executed immediately. Execution opens after 4 blocks (~48 sec).',
        );
    });

    it('formats multi-minute staking delays', () => {
        const msg = formatDelayedProxyConfirmWarning(100, 12, 'staking');
        expect(msg).toContain('100-block delay');
        expect(msg).toContain('101 blocks');
        expect(msg).toContain('~20 min 12 sec');
    });
});
