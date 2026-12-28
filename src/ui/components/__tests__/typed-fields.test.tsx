/** What is typed in the wallet is not kept by the browser with the session of its tab. */
// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import { AddressField } from '../AddressField';
import { AmountEntryCard } from '../AmountEntryCard';
import { RenameInput } from '../RenameInput';
import { Input, Textarea } from '../ui';
import { AmountInput } from '../../popup/screens/stake/AmountInput';

afterEach(cleanup);
const none = () => undefined;

it.each([
    ['a name', <Input value="Savings" />],
    ['a note', <Textarea value="words" />],
    ['a new name', <RenameInput value="Savings" onInput={none} onSave={none} onCancel={none} />],
    ['an address', <AddressField value="5" onInput={none} />],
    ['an amount', <AmountEntryCard {...({ value: '1', onInput: none, onFraction: none, onMax: none } as any)} />],
    ['a stake', <AmountInput {...({ value: '1', onInput: none } as any)} />],
])('%s has no autocompletion', (_, field) => {
    const { container } = render(field);
    const typed = [...container.querySelectorAll('input, textarea')].map((one) => one.getAttribute('autocomplete'));
    expect(typed).toEqual(['off']);
});
