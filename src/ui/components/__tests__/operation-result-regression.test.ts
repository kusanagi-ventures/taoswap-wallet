/**
 * Regression guard: ensure legacy OperationResult patterns are not reintroduced in screens.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SCREEN_DIRS = [join(process.cwd(), 'src/ui/popup/screens'), join(process.cwd(), 'src/ui/approval/screens')];

function collectTsxFiles(dir: string): string[] {
    const entries = readdirSync(dir);
    const files: string[] = [];
    for (const entry of entries) {
        const fullPath = join(dir, entry);
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
            files.push(...collectTsxFiles(fullPath));
        } else if (entry.endsWith('.tsx') && !entry.includes('.test.')) {
            files.push(fullPath);
        }
    }
    return files;
}

const screenFiles = SCREEN_DIRS.flatMap(collectTsxFiles);

describe('operation result regression guard', () => {
    it('screens do not import OperationResult or TxHashRow from deleted component', () => {
        for (const file of screenFiles) {
            const content = readFileSync(file, 'utf8');
            expect(content, file).not.toMatch(/from ['"].*OperationResult['"]/);
            expect(content, file).not.toMatch(/TxHashRow/);
        }
    });

    it('screens do not call txExplorerUrl directly', () => {
        for (const file of screenFiles) {
            const content = readFileSync(file, 'utf8');
            expect(content, file).not.toMatch(/txExplorerUrl\s*\(/);
        }
    });

    it('screens do not use proxy-result-icon except SettingsSecurityPassword', () => {
        for (const file of screenFiles) {
            if (file.endsWith('SettingsSecurityPassword.tsx')) continue;
            const content = readFileSync(file, 'utf8');
            expect(content, file).not.toMatch(/proxy-result-icon/);
        }
    });

    it('approval StepConfirm uses OperationResultScreen via builder, not inline post-sign markup', () => {
        const stepConfirm = readFileSync(
            join(process.cwd(), 'src/ui/approval/screens/sign-wizard/StepConfirm.tsx'),
            'utf8',
        );
        expect(stepConfirm).toContain('OperationResultScreen');
        expect(stepConfirm).toContain('buildPostSignResult');
        expect(stepConfirm).not.toMatch(/post-sign-content/);
    });
});
