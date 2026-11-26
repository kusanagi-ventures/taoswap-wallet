import type { TestInfo } from '@playwright/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALNET_RPC_PORT } from '../fixtures/config';
import { LocalnetDocker, type DockerRunner } from '../fixtures/localnet';

describe('LocalnetDocker resource safety', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('requires an explicit secondary endpoint for an existing network', () => {
        vi.stubEnv('E2E_USE_EXISTING_LOCALNET', '1');
        vi.stubEnv('E2E_LOCALNET_SECONDARY_WS', undefined);
        const localnet = new LocalnetDocker('existing');
        expect(() => localnet.secondaryWsEndpoint).toThrow('E2E_LOCALNET_SECONDARY_WS is required');
        vi.stubEnv('E2E_LOCALNET_SECONDARY_WS', 'ws://127.0.0.1:19945');
        expect(localnet.secondaryWsEndpoint).toBe('ws://127.0.0.1:19945');
    });

    it('uses the owned published secondary port outside existing mode', () => {
        vi.stubEnv('E2E_USE_EXISTING_LOCALNET', '0');
        vi.stubEnv('E2E_LOCALNET_SECONDARY_WS', 'ws://unrelated.invalid:19945');
        const localnet = new LocalnetDocker('owned');
        Object.assign(localnet, { secondaryRpcPort: 41002 });
        expect(localnet.secondaryWsEndpoint).toBe('ws://127.0.0.1:41002');
    });
    it('stops only the exact container whose ownership label matches', async () => {
        const commands: string[][] = [];
        let ownerToken = '';
        const docker: DockerRunner = vi.fn(async (args) => {
            commands.push(args);
            if (args[0] === 'image')
                return 'repo@sha256:350c2dd88c2a463de55828bc5ce3d833534da4ba67006d9518e118a36b085644';
            if (args[0] === 'run') {
                ownerToken = args[args.indexOf('--label') + 1].split('=')[1];
                return 'owned-container-id';
            }
            if (args[0] === 'port')
                return args[2].startsWith(String(LOCALNET_RPC_PORT)) ? '127.0.0.1:41001' : '127.0.0.1:41002';
            if (args[0] === 'inspect') return ownerToken;
            if (args[0] === 'stop') return 'owned-container-id';
            return '';
        });
        const localnet = new LocalnetDocker('ownership', docker);
        await expect(localnet.stop()).resolves.toBeUndefined();

        // Exercise cleanup without starting network polling by emulating an already-owned instance.
        Object.assign(localnet as object, { containerId: 'owned-container-id' });
        ownerToken = localnet.ownerToken;
        await localnet.stop();

        expect(commands.filter(([command]) => command === 'stop')).toEqual([['stop', 'owned-container-id']]);
        expect(commands.flat()).not.toContain('pkill');
        expect(commands.flat()).not.toContain('ps');
    });

    it('refuses cleanup when the ownership label does not match', async () => {
        const docker: DockerRunner = vi.fn(async (args) => (args[0] === 'inspect' ? 'someone-else' : ''));
        const localnet = new LocalnetDocker('mismatch', docker);
        Object.assign(localnet as object, { containerId: 'foreign-container-id' });

        await expect(localnet.stop()).rejects.toThrow('ownership label mismatch');
        expect(docker).not.toHaveBeenCalledWith(['stop', 'foreign-container-id']);
    });

    it('preserves the startup error and container logs for fixture cleanup', async () => {
        const startupError = new Error('published port lookup failed');
        const commands: string[][] = [];
        const attach = vi.fn();
        let localnet: LocalnetDocker;
        const docker: DockerRunner = vi.fn(async (args) => {
            commands.push(args);
            if (args[0] === 'image') return 'repo@sha256:owned-localnet-test';
            if (args[0] === 'run') return 'startup-failure-container';
            if (args[0] === 'port') throw startupError;
            if (args[0] === 'logs') return 'startup failure logs';
            if (args[0] === 'inspect') return localnet.ownerToken;
            if (args[0] === 'stop') return 'startup-failure-container';
            return '';
        });
        localnet = new LocalnetDocker('startup-failure', docker);

        await expect(localnet.start()).rejects.toBe(startupError);
        await localnet.attachLogs({ attach } as unknown as TestInfo);

        expect(commands.some(([command]) => command === 'inspect')).toBe(false);
        expect(commands.some(([command]) => command === 'stop')).toBe(false);
        expect(attach).toHaveBeenCalledWith('localnet-docker.log', {
            body: 'startup failure logs',
            contentType: 'text/plain',
        });

        await localnet.stop();
        expect(commands.map(([command]) => command).slice(-3)).toEqual(['logs', 'inspect', 'stop']);
    });

    it('retains container identity when ownership inspection fails so cleanup can retry', async () => {
        const inspectError = new Error('docker inspect failed');
        let inspectAttempts = 0;
        const docker: DockerRunner = vi.fn(async (args) => {
            if (args[0] === 'inspect') {
                inspectAttempts += 1;
                if (inspectAttempts === 1) throw inspectError;
                return localnet.ownerToken;
            }
            if (args[0] === 'stop') return 'owned-container-id';
            return '';
        });
        const localnet = new LocalnetDocker('inspect-retry', docker);
        Object.assign(localnet as object, { containerId: 'owned-container-id' });

        await expect(localnet.stop()).rejects.toBe(inspectError);
        expect(docker).not.toHaveBeenCalledWith(['stop', 'owned-container-id']);

        await expect(localnet.stop()).resolves.toBeUndefined();
        expect(docker).toHaveBeenCalledWith(['stop', 'owned-container-id']);
    });

    it('retains container identity when stopping fails so cleanup can retry', async () => {
        const stopError = new Error('docker stop failed');
        let stopAttempts = 0;
        const docker: DockerRunner = vi.fn(async (args) => {
            if (args[0] === 'inspect') return localnet.ownerToken;
            if (args[0] === 'stop') {
                stopAttempts += 1;
                if (stopAttempts === 1) throw stopError;
                return 'owned-container-id';
            }
            return '';
        });
        const localnet = new LocalnetDocker('stop-retry', docker);
        Object.assign(localnet as object, { containerId: 'owned-container-id' });

        await expect(localnet.stop()).rejects.toBe(stopError);
        await expect(localnet.stop()).resolves.toBeUndefined();
        await expect(localnet.stop()).resolves.toBeUndefined();

        expect(stopAttempts).toBe(2);
    });
});
