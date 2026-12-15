import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGUAGES } from '../languages';

const I18N_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_LOCALES_ROOT = join(I18N_ROOT, 'locales');
const EXTENSION_LOCALES_ROOT = join(I18N_ROOT, '..', '..', '_locales');
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const APP_TO_EXTENSION_LOCALE: Readonly<Record<string, string>> = {
    'pt-BR': 'pt_BR',
    zh: 'zh_CN',
};

type TranslationValue = string | number | boolean | null | TranslationObject | TranslationValue[];
interface TranslationObject {
    [key: string]: TranslationValue;
}

function readJson(path: string): TranslationObject {
    return JSON.parse(readFileSync(path, 'utf8')) as TranslationObject;
}

function jsonFiles(path: string): string[] {
    return readdirSync(path)
        .filter((name) => name.endsWith('.json') && statSync(join(path, name)).isFile())
        .sort();
}

function flatten(value: TranslationObject, prefix = '', result = new Map<string, TranslationValue>()) {
    for (const [key, child] of Object.entries(value)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
            flatten(child, path, result);
        } else {
            result.set(path, child);
        }
    }
    return result;
}

function interpolationVariables(value: TranslationValue): string[] {
    if (typeof value !== 'string') return [];
    return [...value.matchAll(/\{\{\s*([^},\s]+)[^}]*}}/g)].map((match) => match[1]).sort();
}

function markupTags(value: TranslationValue): string[] {
    if (typeof value !== 'string') return [];
    return [...value.matchAll(/<\/?([A-Za-z][\w-]*)\b[^>]*>/g)].map((match) => match[1]).sort();
}

function pluralReferenceKey(key: string, english: Map<string, TranslationValue>): string | undefined {
    if (!PLURAL_SUFFIX.test(key)) return undefined;
    const stem = key.replace(PLURAL_SUFFIX, '');
    if (english.has(`${stem}_other`)) return `${stem}_other`;
    if (english.has(`${stem}_one`)) return `${stem}_one`;
    return undefined;
}

function topLevelKeys(source: string): string[] {
    return [...source.matchAll(/^ {4}"((?:\\.|[^"\\])*)":/gm)].map((match) => JSON.parse(`"${match[1]}"`));
}

describe('application locale parity', () => {
    const languageCodes = SUPPORTED_LANGUAGES.map(({ code }) => code).sort();
    const localeDirectories = readdirSync(APP_LOCALES_ROOT)
        .filter((name) => statSync(join(APP_LOCALES_ROOT, name)).isDirectory())
        .sort();
    const englishFiles = jsonFiles(join(APP_LOCALES_ROOT, 'en'));

    it('has exactly one locale directory for every supported language', () => {
        expect(localeDirectories).toEqual(languageCodes);
    });

    it.each(languageCodes)('%s has exactly the English namespace files', (language) => {
        expect(jsonFiles(join(APP_LOCALES_ROOT, language))).toEqual(englishFiles);
    });

    it.each(englishFiles)('%s has matching keys, types, placeholders, and markup', (file) => {
        const english = flatten(readJson(join(APP_LOCALES_ROOT, 'en', file)));

        for (const language of languageCodes) {
            const translated = flatten(readJson(join(APP_LOCALES_ROOT, language, file)));

            for (const [key, englishValue] of english) {
                expect(translated.has(key), `${language}/${file} is missing "${key}"`).toBe(true);
                const translatedValue = translated.get(key)!;
                expect(typeof translatedValue, `${language}/${file}:${key} has the wrong type`).toBe(
                    typeof englishValue,
                );
                expect(
                    interpolationVariables(translatedValue),
                    `${language}/${file}:${key} has different interpolation variables`,
                ).toEqual(interpolationVariables(englishValue));
                expect(markupTags(translatedValue), `${language}/${file}:${key} has different markup tags`).toEqual(
                    markupTags(englishValue),
                );
                if (typeof translatedValue === 'string') {
                    expect(translatedValue.trim(), `${language}/${file}:${key} is empty`).not.toBe('');
                }
            }

            for (const [key, translatedValue] of translated) {
                if (english.has(key)) continue;
                const referenceKey = pluralReferenceKey(key, english);
                expect(referenceKey, `${language}/${file} has unexpected extra key "${key}"`).toBeDefined();
                expect(
                    interpolationVariables(translatedValue),
                    `${language}/${file}:${key} has different plural interpolation variables`,
                ).toEqual(interpolationVariables(english.get(referenceKey!)!));
            }
        }
    });

    it.each(languageCodes.flatMap((language) => englishFiles.map((file) => [language, file] as const)))(
        '%s/%s has no duplicate top-level JSON keys',
        (language, file) => {
            const source = readFileSync(join(APP_LOCALES_ROOT, language, file), 'utf8');
            const keys = topLevelKeys(source);
            expect(new Set(keys).size).toBe(keys.length);
        },
    );
});

describe('browser extension locale parity', () => {
    const expectedDirectories = SUPPORTED_LANGUAGES.map(({ code }) => APP_TO_EXTENSION_LOCALE[code] ?? code).sort();
    const actualDirectories = readdirSync(EXTENSION_LOCALES_ROOT)
        .filter((name) => statSync(join(EXTENSION_LOCALES_ROOT, name)).isDirectory())
        .sort();

    it('has exactly one Chrome locale directory for every supported language', () => {
        expect(actualDirectories).toEqual(expectedDirectories);
    });

    it.each(expectedDirectories)('%s/messages.json matches the English schema', (language) => {
        const english = flatten(readJson(join(EXTENSION_LOCALES_ROOT, 'en', 'messages.json')));
        const translated = flatten(readJson(join(EXTENSION_LOCALES_ROOT, language, 'messages.json')));
        expect([...translated.keys()].sort()).toEqual([...english.keys()].sort());

        for (const [key, englishValue] of english) {
            const translatedValue = translated.get(key);
            expect(typeof translatedValue, `${language}/messages.json:${key} has the wrong type`).toBe(
                typeof englishValue,
            );
            if (typeof translatedValue === 'string') {
                expect(translatedValue.trim(), `${language}/messages.json:${key} is empty`).not.toBe('');
            }
        }
    });
});
