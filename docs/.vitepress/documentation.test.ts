import { describe, expect, it } from 'vitest';
import { homepageDocumentationGroups, sidebarDocumentationGroups } from './documentation';

function getLinks(groups: typeof homepageDocumentationGroups): readonly string[] {
    return groups.flatMap((group) => group.items.map((item) => item.link));
}

describe('documentation navigation', () => {
    it('uses the same complete link inventory on the homepage and in the sidebar', () => {
        const homepageLinks = getLinks(homepageDocumentationGroups);
        const sidebarLinks = getLinks(sidebarDocumentationGroups);

        expect(new Set(homepageLinks).size).toBe(homepageLinks.length);
        expect(new Set(sidebarLinks).size).toBe(sidebarLinks.length);
        expect(new Set(homepageLinks)).toEqual(new Set(sidebarLinks));
    });

    it('preserves concise sidebar labels without changing homepage copy', () => {
        const accountsGroup = sidebarDocumentationGroups.find((group) => group.text === 'Accounts');
        const settingsGroup = sidebarDocumentationGroups.find((group) => group.text === 'Settings');

        expect(accountsGroup?.items[0].text).toBe('Overview');
        expect(settingsGroup?.items[0].text).toBe('Overview');
        expect(homepageDocumentationGroups[1].items[0].text).toBe('Accounts overview');
        expect(homepageDocumentationGroups[2].items[0].text).toBe('Settings overview');
    });
});
