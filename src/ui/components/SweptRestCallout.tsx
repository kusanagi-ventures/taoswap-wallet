/** Reusable popup UI: what the network will sell along with a partial sale. */
import { useEffect, useState } from 'preact/hooks';
import { catchDebug } from '../../shared/logger';
import type { GetSweptRestsPayload } from '../../shared/messages';
import type { SweptRest } from '../../shared/types';
import { sendMessage } from '../lib/api';
import { formatSweptRests } from '../lib/format';
import { WarningCallout } from './WarningCallout';

/** Empty until the rest is read, and when it cannot be. */
export function SweptRestCallout({ sale }: { sale: GetSweptRestsPayload | null }) {
    const [rests, setRests] = useState<SweptRest[]>([]);

    useEffect(() => {
        setRests([]);
        if (!sale) return;
        let cancelled = false;
        void sendMessage('get_swept_rests', sale)
            .then((read) => {
                if (!cancelled) setRests(read);
            })
            .catch(catchDebug('[SweptRestCallout]', 'get_swept_rests failed'));
        return () => {
            cancelled = true;
        };
    }, [JSON.stringify(sale)]);

    return rests.length > 0 ? <WarningCallout messages={formatSweptRests(rests)} /> : null;
}
