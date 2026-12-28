import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from './api';
import { askUntilRead } from './ask-until-read';
import { walletState } from './store';

type Address = string | null | undefined;
/** In rao, by address: undefined until its first answer, null when the node did not give it. */
export type Balances = Readonly<Record<string, string | null | undefined>>;

/** The free balances of the accounts a screen shows, asked again while they are not read. */
export function useBalances(addresses: readonly Address[]): Balances {
    const { genesisHash, rpcEndpoint } = walletState.value.network;
    const network = `${genesisHash} ${rpcEndpoint}`;
    const asked = [...new Set(addresses.filter((address): address is string => Boolean(address)))];
    const [read, setRead] = useState<{ network: string; balances: Record<string, string | null> }>();
    useEffect(() => {
        // One that comes back is read anew: its former figure says nothing of now.
        setRead((former) => {
            const kept = Object.entries(former?.balances ?? {}).filter(([address]) => asked.includes(address));
            return former?.network === network && kept.length
                ? { network, balances: Object.fromEntries(kept) }
                : undefined;
        });
        if (asked.length === 0) return;
        return askUntilRead({
            scope: '[useBalances]',
            ask: async () => {
                const answer = await sendMessage('get_account_balances', { addresses: asked });
                return asked.every((address) => answer[address] != null) ? answer : null;
            },
            tell: (answer) => {
                const balances = answer ?? Object.fromEntries(asked.map((address) => [address, null]));
                setRead({ network, balances });
            },
        });
    }, [network, asked.join()]);
    return read?.network === network ? read.balances : {};
}

export function useBalance(address: Address): string | null | undefined {
    const balances = useBalances([address]);
    return address ? balances[address] : undefined;
}
