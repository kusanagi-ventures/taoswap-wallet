/**
 * Savant query builders — single source of truth for constructing
 * text prompts sent to tao.app/savant via the `?q=` parameter.
 */
import { SUPPORTED_LANGUAGES, DEFAULT_LANGUAGE } from '../i18n/languages';

const EXPLAIN_TASK =
    'Explain this Bittensor extrinsic to a wallet user. Cover what it does, risks, and whether they should approve or sign.';

function languageSuffix(langCode: string): string {
    if (langCode === DEFAULT_LANGUAGE) return '';
    const entry = SUPPORTED_LANGUAGES.find((l) => l.code === langCode);
    if (!entry) return '';
    return `\n\nRespond in ${entry.nativeLabel}. Keep Bittensor/Substrate technical terms in English.`;
}

/**
 * Build a contextual "Explain with Savant" query from structured parts.
 * Used by HighlightedJsonBlock when the user clicks the ✨ button.
 */
export function buildSavantExplainQuery(params: { contextLines: string[]; subject: string; language: string }): string {
    const { contextLines, subject, language } = params;

    let query = EXPLAIN_TASK;

    if (contextLines.length > 0) {
        query += '\n\nContext:\n' + contextLines.map((l) => `- ${l}`).join('\n');
    }

    query += `\n\nSubject:\n${subject}`;
    query += languageSuffix(language);

    return query;
}
