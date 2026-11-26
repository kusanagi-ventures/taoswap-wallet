import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');
const CONTROLLERS = join(SRC, 'background', 'controller');
const PERMISSION_MUTATORS = new Set([
    'allowOriginForAccountIds',
    'removeAccountFromVault',
    'removeAllDevAccountsFromVault',
    'removeDevAccountFromVault',
    'revokeOrigin',
    'revokeOriginInVault',
]);
const LEGACY_WRITERS = [
    'saveAuthorizedSites',
    'addAuthorizedSite',
    'removeAuthorizedSite',
    'removeAccountFromAllSites',
    'updateAccountInAllSites',
    'syncFromVault',
];
const PUBLIC_PROJECTION_MUTATORS = new Set([
    'addLedgerAccountToVault',
    'addPureProxyAccount',
    'addQrSignerAccountToVault',
    'renameAccountInVault',
    'updateNetworkInVault',
]);

function sourceFiles(directory: string): string[] {
    return readdirSync(directory).flatMap((name) => {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) return sourceFiles(path);
        return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });
}

function isPermissionCoordinatorMutation(node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
        if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) continue;
        const call: ts.Node = current.parent;
        if (!ts.isCallExpression(call) || !call.arguments.includes(current)) continue;
        if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== 'mutate') continue;
        const owner = call.expression.expression;
        if (
            (ts.isPropertyAccessExpression(owner) && owner.name.text === 'permissionCoordinator') ||
            (ts.isCallExpression(owner) &&
                ts.isIdentifier(owner.expression) &&
                owner.expression.text === 'requirePermissionCoordinator')
        ) {
            return true;
        }
    }
    return false;
}

function isInsideVaultPatchCallback(node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
        if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) continue;
        const call: ts.Node = current.parent;
        if (!ts.isCallExpression(call) || !call.arguments.includes(current)) continue;
        if (ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'patchAndPersistVault') {
            return true;
        }
    }
    return false;
}

function isInsideProjectionRefreshCallback(node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
        if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) continue;
        const call: ts.Node = current.parent;
        if (!ts.isCallExpression(call) || !call.arguments.includes(current)) continue;
        return (
            ts.isPropertyAccessExpression(call.expression) &&
            call.expression.name.text === 'patchVaultAndRefreshProjection'
        );
    }
    return false;
}

describe('permission architecture boundaries', () => {
    it('allows permission-changing domain helpers only inside PermissionCoordinator mutations', () => {
        const violations: string[] = [];
        for (const file of sourceFiles(CONTROLLERS)) {
            const sourceText = readFileSync(file, 'utf8');
            const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
            const visit = (node: ts.Node): void => {
                if (
                    ts.isCallExpression(node) &&
                    ts.isIdentifier(node.expression) &&
                    PERMISSION_MUTATORS.has(node.expression.text) &&
                    !isPermissionCoordinatorMutation(node)
                ) {
                    const position = source.getLineAndCharacterOfPosition(node.getStart(source));
                    violations.push(`${relative(ROOT, file)}:${position.line + 1}`);
                }
                ts.forEachChild(node, visit);
            };
            visit(source);
        }
        expect(violations).toEqual([]);
    });

    it('keeps the permission storage key private to PermissionStateStore', () => {
        const violations = sourceFiles(SRC)
            .filter((file) => readFileSync(file, 'utf8').includes('STORAGE_KEYS.permissionState'))
            .map((file) => relative(ROOT, file))
            .filter((file) => file !== 'src/background/permissions/store.ts');

        expect(violations).toEqual([]);
    });

    it('keeps controller callbacks from mutating VaultManager memory before persistence', () => {
        const violations: string[] = [];
        for (const file of sourceFiles(CONTROLLERS)) {
            const sourceText = readFileSync(file, 'utf8');
            const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
            const visit = (node: ts.Node): void => {
                const text = node.getText(source);
                const mutatesUnlockedState =
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    node.left.getText(source).includes('.vault.unlockedState');
                const rebuildsMemory =
                    ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === 'buildUnlockedMemory';
                const mutatesSigningCache =
                    ts.isCallExpression(node) &&
                    /\.vault\.(signingKeys|ledgerMetadataCache|qrSignerMetadataCache)\.(set|delete|clear)\(/.test(text);
                if (mutatesUnlockedState || rebuildsMemory || mutatesSigningCache) {
                    const position = source.getLineAndCharacterOfPosition(node.getStart(source));
                    violations.push(`${relative(ROOT, file)}:${position.line + 1}`);
                }
                ts.forEachChild(node, visit);
            };
            visit(source);
        }
        expect(violations).toEqual([]);
    });

    it('forbids inline account or permission replacement inside ordinary vault patches', () => {
        const violations: string[] = [];
        for (const file of sourceFiles(CONTROLLERS)) {
            const sourceText = readFileSync(file, 'utf8');
            const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
            const visit = (node: ts.Node): void => {
                if (
                    ts.isPropertyAssignment(node) &&
                    (node.name.getText(source) === 'accounts' || node.name.getText(source) === 'permissions') &&
                    isInsideVaultPatchCallback(node)
                ) {
                    const position = source.getLineAndCharacterOfPosition(node.getStart(source));
                    violations.push(`${relative(ROOT, file)}:${position.line + 1}`);
                }
                ts.forEachChild(node, visit);
            };
            visit(source);
        }
        expect(violations).toEqual([]);
    });

    it('refreshes the public permission projection after every projection metadata mutation', () => {
        const violations: string[] = [];
        for (const file of sourceFiles(CONTROLLERS)) {
            const sourceText = readFileSync(file, 'utf8');
            const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
            const visit = (node: ts.Node): void => {
                if (
                    ts.isCallExpression(node) &&
                    ts.isIdentifier(node.expression) &&
                    PUBLIC_PROJECTION_MUTATORS.has(node.expression.text) &&
                    !isInsideProjectionRefreshCallback(node)
                ) {
                    const position = source.getLineAndCharacterOfPosition(node.getStart(source));
                    violations.push(`${relative(ROOT, file)}:${position.line + 1}`);
                }
                ts.forEachChild(node, visit);
            };
            visit(source);
        }
        expect(violations).toEqual([]);
    });

    it('does not reintroduce legacy permission writers', () => {
        const matches: string[] = [];
        for (const file of sourceFiles(SRC)) {
            const sourceText = readFileSync(file, 'utf8');
            for (const writer of LEGACY_WRITERS) {
                if (sourceText.includes(writer)) matches.push(`${relative(ROOT, file)}:${writer}`);
            }
        }
        expect(matches).toEqual([]);
    });

    it('uses only PAPI v2 packages for canonical account identity', () => {
        // Implementation lives in src/shared/identity.ts (accessible from both domain/ and background/).
        // The permissions/identity.ts module re-exports from there without re-implementing.
        const sharedSource = readFileSync(join(SRC, 'shared', 'identity.ts'), 'utf8');
        expect(sharedSource).toContain('@polkadot-api/substrate-bindings');
        expect(sharedSource).toContain('@polkadot-api/utils');
        expect(sharedSource).not.toContain('@polkadot/util');
        expect(sharedSource).not.toContain('@polkadot/keyring');

        const permSource = readFileSync(join(SRC, 'background', 'permissions', 'identity.ts'), 'utf8');
        expect(permSource).not.toContain('@polkadot/util');
        expect(permSource).not.toContain('@polkadot/keyring');
    });
});
