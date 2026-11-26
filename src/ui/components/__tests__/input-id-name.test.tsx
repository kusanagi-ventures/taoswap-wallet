// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import { Input, Textarea, Checkbox } from '../ui';

afterEach(cleanup);

describe('Input id generation', () => {
    it('always has an id even without label', () => {
        const { container } = render(<Input placeholder="Search..." />);
        const input = container.querySelector('input')!;
        expect(input.id).toBeTruthy();
    });

    it('uses explicit id when provided', () => {
        const { container } = render(<Input id="my-input" placeholder="X" />);
        const input = container.querySelector('input')!;
        expect(input.id).toBe('my-input');
    });

    it('links label to input via htmlFor when label is provided', () => {
        const { container } = render(<Input label="Name" />);
        const label = container.querySelector('label')!;
        const input = container.querySelector('input')!;
        expect(label.htmlFor).toBe(input.id);
    });
});

describe('Textarea id and autoSize', () => {
    it('always has an id even without label', () => {
        const { container } = render(<Textarea placeholder="Write..." />);
        const textarea = container.querySelector('textarea')!;
        expect(textarea.id).toBeTruthy();
    });

    it('defaults to auto-size mode (resize none, fieldSizing content)', () => {
        const { container } = render(<Textarea />);
        const textarea = container.querySelector('textarea')!;
        expect(textarea.style.resize).toBe('none');
        expect((textarea.style as unknown as Record<string, string>).fieldSizing).toBe('content');
    });

    it('uses fixed mode with resize vertical when autoSize=false', () => {
        const { container } = render(<Textarea autoSize={false} />);
        const textarea = container.querySelector('textarea')!;
        expect(textarea.style.resize).toBe('vertical');
        expect((textarea.style as unknown as Record<string, string>).fieldSizing).toBeFalsy();
    });

    it('appends textareaClass to base classes', () => {
        const { container } = render(<Textarea textareaClass="u-role-address" />);
        const textarea = container.querySelector('textarea')!;
        expect(textarea.className).toContain('u-role-address');
        expect(textarea.className).toContain('u-py-3');
    });
});

describe('Checkbox id generation', () => {
    it('always has an id on the input even without label', () => {
        const { container } = render(<Checkbox checked={false} onChange={() => {}} />);
        const input = container.querySelector('input')!;
        expect(input.id).toBeTruthy();
    });

    it('links label to checkbox input via htmlFor', () => {
        const { container } = render(<Checkbox checked={false} onChange={() => {}} label="Accept" />);
        const label = container.querySelector('label')!;
        const input = container.querySelector('input')!;
        expect(label.htmlFor).toBe(input.id);
    });
});
