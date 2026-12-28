import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        runtimeCall: vi.fn(),
        getStorage: vi.fn(),
        endpoint: 'wss://test',
        genesisHash: '0xgenesis',
        specVersion: 1,
        transactionVersion: 1,
    };
    return { mockChainHandle: ch };
});

vi.mock('../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue(mockChainHandle),
    RUNTIME_APIS: { SubnetInfoRuntimeApi: 'SubnetInfoRuntimeApi' },
    RUNTIME_API_METHODS: {
        SubnetInfoRuntimeApi: {
            getDynamicInfo: 'get_dynamic_info',
            getSelectiveMechagraph: 'get_selective_mechagraph',
        },
    },
    STORAGE: { SubtensorModule: { IdentitiesV2: 'IdentitiesV2' } },
    PALLETS: { SubtensorModule: 'SubtensorModule' },
}));

const storageMock: Record<string, any> = {};
vi.stubGlobal('chrome', {
    storage: {
        local: {
            get: vi.fn(async (key: string) => ({ [key]: storageMock[key] })),
            set: vi.fn(async (obj: Record<string, any>) => {
                Object.assign(storageMock, obj);
            }),
        },
    },
});

const { getSubnetMetadataAll } = vi.hoisted(() => ({ getSubnetMetadataAll: vi.fn() }));
vi.mock('../subnet-metadata', () => ({ getSubnetMetadataAll }));

import { getSubnetDetail } from '../subnet-detail';
import { getChainHandle } from '../chain';

/** Circulating alpha of 4, at a moving price of half a TAO. */
const SUBNET_5 = {
    netuid: 5,
    alphaIn: '2000000000',
    alphaOut: '3000000000',
    alphaBurned: '600000000',
    protocolAlpha: '400000000',
    movingPrice: 0.5,
};

function configureMockChain(
    dynamicInfo: Record<string, unknown>,
    selectiveResult: Record<string, unknown> | null = null,
    identityResult: Record<string, unknown> | null = null,
) {
    mockChainHandle.runtimeCall.mockImplementation(async (_api: string, method: string, _args?: unknown[]) => {
        if (method === 'get_dynamic_info') return dynamicInfo;
        if (method === 'get_selective_mechagraph') return selectiveResult;
        return null;
    });
    mockChainHandle.getStorage.mockResolvedValue(identityResult ?? undefined);
}

describe('getSubnetDetail', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        for (const key of Object.keys(storageMock)) delete storageMock[key];
        getSubnetMetadataAll.mockResolvedValue([SUBNET_5]);
    });

    it('fetches dynamic info and metagraph extras for a subnet', async () => {
        configureMockChain(
            {
                netuid: 5,
                ownerHotkey: '5HotKey',
                ownerColdkey: '5ColdKey',
                subnetName: [84, 101, 115, 116],
                tokenSymbol: [84],
                tempo: 360,
                lastStep: 1000,
                blocksSinceLastStep: 50,
                emission: '500000000',
                alphaIn: '2000000000',
                alphaOut: '3000000000',
                taoIn: '1000000000',
                subnetVolume: '5000000000',
                networkRegisteredAt: 100000,
                subnetIdentity: {
                    description: '0x54657374206465736372697074696f6e',
                    githubRepo: '0x68747470733a2f2f6769746875622e636f6d',
                    discord: null,
                    subnetUrl: null,
                    subnetContact: null,
                    logoUrl: null,
                },
            },
            {
                numUids: 128,
                maxValidators: 64,
                burn: '100000000',
                registrationAllowed: true,
                validatorPermit: [true, true, false, true, false],
            },
            {
                name: '0x4f776e6572',
                url: '0x68747470733a2f2f6578616d706c652e636f6d',
                github_repo: '0x68747470733a2f2f6769746875622e636f6d2f6f776e6572',
                image: '0x68747470733a2f2f696d672e636f6d2f612e706e67',
                discord: '0x6f776e657231323334',
                description: '0x4f776e657220626f64792074657874',
            },
        );

        const result = await getSubnetDetail(5, 'wss://test', '0xgenesis', 0.5, '24h', 2.5, 10.5);

        expect(result.netuid).toBe(5);
        expect(result.name).toBe('Test');
        expect(result.tokenSymbol).toBe('T');
        expect(result.taoInPool).toBe(1);
        expect(result.subnetVolume).toBe(5);
        expect(result.marketCapTao).toBe(2);
        expect(getSubnetMetadataAll).toHaveBeenCalledWith('wss://test', { figures: true });
        expect(result.numUids).toBe(128);
        expect(result.maxValidators).toBe(64);
        expect(result.validatorCount).toBe(3);
        expect(result.ownerHotkey).toBe('5HotKey');
        expect(result.ownerColdkey).toBe('5ColdKey');
        expect(result.ownerName).toBe('Owner');
        expect(result.ownerUrl).toBe('https://example.com');
        expect(result.ownerGithub).toBe('https://github.com/owner');
        expect(result.ownerImage).toBe('https://img.com/a.png');
        expect(result.ownerDiscord).toBe('owner1234');
        expect(result.ownerDescription).toBe('Owner body text');
        expect(result.priceTao).toBe(0.5);
        expect(result.selectedChangePeriod).toBe('24h');
        expect(result.selectedChangePct).toBe(2.5);
        expect(result.emissionPct).toBe(10.5);
        expect(result.description).toBe('Test description');
        expect(result.links.github).toBe('https://github.com');
    });

    it('leaves unknown the validators and miners it could not count, and counts them at the next opening', async () => {
        const open = () => getSubnetDetail(5, 'wss://test', '0xgenesis', 0.5, '24h', null, null);
        configureMockChain({ netuid: 5, subnetName: [84], tokenSymbol: [84] }, null);
        await expect(open()).resolves.toMatchObject({
            name: 'T',
            numUids: null,
            maxValidators: null,
            validatorCount: null,
        });

        configureMockChain(
            { netuid: 5, subnetName: [84], tokenSymbol: [84] },
            { numUids: 128, maxValidators: 64, validatorPermit: [true, false] },
        );
        for (let opening = 0; opening < 2; opening++)
            await expect(open()).resolves.toMatchObject({ numUids: 128, maxValidators: 64, validatorCount: 1 });
        expect(getChainHandle).toHaveBeenCalledTimes(2);
    });

    it('returns cached data if within TTL', async () => {
        const cacheKey = 'subnet_detail_0xgenesis_5';
        storageMock[cacheKey] = {
            data: { netuid: 5, name: 'Cached', links: { github: null, discord: null, website: null } },
            fetchedAt: Date.now(),
        };

        const result = await getSubnetDetail(5, 'wss://test', '0xgenesis', 0.9, '7d', -12.5, null);

        expect(result.name).toBe('Cached');
        expect(result.priceTao).toBe(0.9);
        expect(result.selectedChangePeriod).toBe('7d');
        expect(result.selectedChangePct).toBe(-12.5);
        expect(getChainHandle).not.toHaveBeenCalled();
    });

    it('fetches fresh data when cache is expired', async () => {
        const cacheKey = 'subnet_detail_0xgenesis_7';
        storageMock[cacheKey] = {
            data: { netuid: 7, name: 'Old' },
            fetchedAt: Date.now() - 10 * 60 * 1000,
        };

        configureMockChain(
            {
                netuid: 7,
                ownerHotkey: '',
                ownerColdkey: '',
                subnetName: [78, 101, 119],
                tokenSymbol: [65],
                tempo: 100,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
                emission: '0',
                subnetVolume: '0',
                networkRegisteredAt: 0,
                subnetIdentity: null,
            },
            { numUids: 10, maxValidators: 5, burn: '0', registrationAllowed: false, validatorPermit: [] },
        );

        const result = await getSubnetDetail(7, 'wss://test', '0xgenesis', null, '24h', null, null);
        expect(result.name).toBe('New');
        expect(result.ownerName).toBeNull();
        expect(result.ownerUrl).toBeNull();
        expect(result.ownerGithub).toBeNull();
        expect(result.ownerImage).toBeNull();
        expect(result.ownerDiscord).toBeNull();
        expect(result.ownerDescription).toBeNull();
        expect(getChainHandle).toHaveBeenCalled();
    });

    it('trims whitespace and treats blank identity fields as null', async () => {
        configureMockChain(
            {
                netuid: 9,
                ownerHotkey: '',
                ownerColdkey: '5Trimmed',
                subnetName: [84],
                tokenSymbol: [84],
                tempo: 100,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
                emission: '0',
                subnetVolume: '0',
                networkRegisteredAt: 0,
                subnetIdentity: null,
            },
            { numUids: 0, maxValidators: 0, burn: '0', registrationAllowed: false, validatorPermit: [] },
            { name: '0x20', url: '0x202020', description: '0x', discord: null },
        );

        const result = await getSubnetDetail(9, 'wss://test', '0xgenesis', null, '24h', null, null);
        expect(result.ownerName).toBeNull();
        expect(result.ownerUrl).toBeNull();
        expect(result.ownerGithub).toBeNull();
        expect(result.ownerImage).toBeNull();
        expect(result.ownerDescription).toBeNull();
        expect(result.ownerDiscord).toBeNull();
    });

    describe('what its owner wrote on chain', () => {
        const hex = (text: string) => `0x${Buffer.from(text).toString('hex')}`;
        const open = () => getSubnetDetail(5, 'wss://test', '0xgenesis', null, '24h', null, null);
        const write = (name: string, [github, discord, website]: string[], owner: Record<string, string>) =>
            configureMockChain(
                {
                    netuid: 5,
                    ownerColdkey: '5ColdKey',
                    subnetName: [...Buffer.from(name)],
                    subnetIdentity: { githubRepo: hex(github), discord: hex(discord), subnetUrl: hex(website) },
                },
                null,
                Object.fromEntries(Object.entries(owner).map(([field, text]) => [field, hex(text)])),
            );

        const SOUND = ['https://github.com/org/repo', 'https://discord.gg/abc', 'https://subnet.example'];
        const ELSEWHERE = ['https://github.com.evil.tld/org', 'https://discord.gg@evil.tld', 'javascript:alert(1)'];

        it('keeps the links that lead where their badge says', async () => {
            const [github, discord, website] = SOUND;
            write('Real', SOUND, { name: 'Owner', github_repo: github, discord, url: website });
            await expect(open()).resolves.toMatchObject({
                name: 'Real',
                links: { github, discord, website },
                ownerName: 'Owner',
                ownerGithub: github,
                ownerDiscord: discord,
                ownerUrl: website,
            });
        });

        const nothing = {
            name: 'Subnet 5',
            links: { github: null, discord: null, website: null },
            ownerName: null,
            ownerGithub: null,
            ownerDiscord: null,
            ownerUrl: null,
        };

        it('drops a link that leads elsewhere, and a name that reads as an address', async () => {
            const [github, discord, website] = ELSEWHERE;
            write('5Grwva…utQY', ELSEWHERE, { name: '5Grw...utQY', github_repo: github, discord, url: website });
            await expect(open()).resolves.toMatchObject(nothing);
        });

        it('says the same of a copy on disk that nothing had checked', async () => {
            const [github, discord, website] = ELSEWHERE;
            storageMock['subnet_detail_0xgenesis_5'] = {
                data: {
                    netuid: 5,
                    name: '5Grwva…utQY',
                    links: { github, discord, website },
                    ownerName: '5Grw...utQY',
                    ownerGithub: github,
                    ownerDiscord: discord,
                    ownerUrl: website,
                },
                fetchedAt: Date.now(),
            };
            await expect(open()).resolves.toMatchObject(nothing);
            expect(getChainHandle).not.toHaveBeenCalled();
        });

        it('leaves the name of a recommended validator to its own keys', async () => {
            write('Real', SOUND, { name: 'Kusanagi', url: SOUND[2] });
            await expect(open()).resolves.toMatchObject({
                ownerName: null,
                ownerColdkey: '5ColdKey',
                ownerUrl: SOUND[2],
            });
        });

        it("leaves an owner's Discord handle as text, without what would hide or turn it", async () => {
            write('safe\u202ereversed', SOUND, { name: 'two\n\nlines', discord: 'some\u200b_one' });
            await expect(open()).resolves.toMatchObject({
                name: 'safereversed',
                ownerName: 'two lines',
                ownerDiscord: 'some_one',
            });
        });
    });

    it('applies root subnet name override for netuid 0', async () => {
        configureMockChain(
            {
                netuid: 0,
                ownerHotkey: '',
                ownerColdkey: '',
                subnetName: [],
                tokenSymbol: [],
                tempo: 0,
                taoIn: '0',
                alphaIn: '0',
                alphaOut: '0',
                emission: '0',
                subnetVolume: '0',
                networkRegisteredAt: 0,
                subnetIdentity: null,
            },
            { numUids: 0, maxValidators: 0, burn: '0', registrationAllowed: false, validatorPermit: [] },
        );

        const result = await getSubnetDetail(0, 'wss://test', '0xgenesis', null, '24h', null, null);
        expect(result.name).toBe('Root subnet');
        expect(result.tokenSymbol).toBe('τ');
    });
});
