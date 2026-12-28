/** What the worker reads of the chain for a screen, null when the node did not give it. */
import type { StakePositionEntry } from '../../shared/types';
import { sendMessage } from './api';

export async function readStakePositions(address: string): Promise<StakePositionEntry[] | null> {
    const { positions, error } = await sendMessage('get_stake_positions', { address });
    return error ? null : positions;
}

/** TAO per alpha, by subnet. */
export async function readAlphaPrices(): Promise<Record<string, number> | null> {
    const { prices } = await sendMessage('get_alpha_prices', {});
    return Object.keys(prices).length > 0 ? prices : null;
}
