// Node test runner: the tests of `src`, of the scripts and of the dApp testbed
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
    resolve: {
        alias: {
            '@': path.resolve(__dirname, 'src'),
            // @ledgerhq/errors ships a broken ESM build (extensionless imports in
            // lib-es/ fail under Node ESM resolution); force the working CJS build.
            '@ledgerhq/errors': '@ledgerhq/errors/lib/index',
        },
    },
    test: {
        environment: 'node',
        include: [
            'src/**/*.test.ts',
            'src/**/*.test.tsx',
            'scripts/**/*.test.mjs',
            'tests/e2e/extension/testbed/**/*.test.ts',
        ],
        setupFiles: ['src/i18n/vitest-global-setup.ts'],
        execArgv: ['--no-experimental-webstorage'],
        // Some tests derive keys with the real scrypt, which a shared runner or a busy machine makes several times longer.
        testTimeout: 30_000,
        server: {
            deps: {
                // Inline the WHOLE ledger import chain. @polkadot/hw-ledger is ESM;
                // if it stays external, Node natively resolves its transitive
                // imports and hits @ledgerhq/errors' broken lib-es build before
                // the alias above can rewrite it to the working CJS build.
                inline: [/@polkadot\/hw-ledger/, /@zondax\//, /@ledgerhq\//],
            },
        },
    },
});
