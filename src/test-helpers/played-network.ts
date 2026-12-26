/** A network of the tests alone: what they leave running reaches no real one. */
export const network = {
    name: 'test',
    chainId: 'test',
    genesisHash: `0x${'2f'.repeat(32)}`,
    rpcEndpoint: 'wss://node.example',
};
