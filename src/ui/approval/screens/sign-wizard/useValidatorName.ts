import { useEffect, useState } from 'preact/hooks';
import { RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../shared/constants';
import { catchDebug } from '../../../../shared/logger';
import { sendMessage } from '../../../lib/api';

/**
 * The name that the owner of an order's validator wrote on chain, empty until the wallet has it, or when it has none to give.
 * `account` is the one that the order acts for: without it, the hotkey is no validator's and nothing is asked.
 */
export function useValidatorName(hotkey: string, account?: string): string {
    const [read, setRead] = useState<{ hotkey: string; name: string } | null>(null);

    // Asked even for a validator that the wallet names itself: the node would tell it by the missing read.
    useEffect(() => {
        if (!account) return;
        let stale = false;
        sendMessage('get_order_validator_name', { hotkey, account })
            .then((name) => {
                if (!stale) setRead({ hotkey, name });
            })
            .catch(catchDebug('[approval]', 'read the name of a validator failed'));
        return () => {
            stale = true;
        };
    }, [hotkey, account]);

    if (!account) return '';
    if (hotkey === RECOMMENDED_VALIDATOR) return RECOMMENDED_VALIDATOR_LABEL;
    return read?.hotkey === hotkey ? read.name : '';
}
