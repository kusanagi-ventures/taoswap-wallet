/**
 * Reusable popup UI: what a Pure Proxy still holds, told before a signature destroys it.
 */
import { useState } from 'preact/hooks';
import type { GetDestroyedHoldingsPayload } from '../../shared/messages';
import type { PureProxyHoldings } from '../../shared/types';
import { useTranslation } from '../../i18n/useTranslation';
import { sendMessage } from '../lib/api';
import { formatDestroyedHoldings } from '../lib/format';
import { AlertSheet, type ButtonVariant } from './AlertSheet';

type Proceed = (givenUp: PureProxyHoldings[]) => void;

/** `check` calls `proceed` at once when nothing would be lost, else once the owner gives up what `sheet` shows them. */
export function useHoldingsGate(options: { onCancel?: () => void; onMoveFunds?: () => void } = {}) {
    const { t } = useTranslation('accounts');
    const [asked, setAsked] = useState<{ holdings: PureProxyHoldings[]; proceed: Proceed } | null>(null);

    const check = async (target: GetDestroyedHoldingsPayload, proceed: Proceed): Promise<void> => {
        const holdings = await sendMessage('get_destroyed_holdings', target);
        if (holdings.length === 0) proceed([]);
        else setAsked({ holdings, proceed });
    };
    const cancel = () => {
        setAsked(null);
        options.onCancel?.();
    };
    const { onMoveFunds } = options;

    const sheet = (
        <AlertSheet
            open={asked !== null}
            onClose={cancel}
            tone="warning"
            title={t('pureProxy.details.destroyHasFundsTitle')}
            description={(asked?.holdings ?? []).map(formatDestroyedHoldings).join(' ')}
            actions={[
                ...(onMoveFunds
                    ? [
                          {
                              label: t('pureProxy.details.destroyTransferFunds'),
                              variant: 'primary' as ButtonVariant,
                              onClick: () => {
                                  setAsked(null);
                                  onMoveFunds();
                              },
                          },
                      ]
                    : []),
                {
                    label: t('pureProxy.details.destroyAnyway'),
                    variant: 'danger',
                    onClick: () => {
                        setAsked(null);
                        if (asked) asked.proceed(asked.holdings);
                    },
                },
                { label: t('common:cancel'), variant: 'secondary', onClick: cancel },
            ]}
        />
    );
    return { check, sheet };
}
