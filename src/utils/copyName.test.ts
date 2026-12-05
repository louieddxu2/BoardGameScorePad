import { expect, it } from 'vitest';
import { makeCopyName } from './copyName';

const copy = (name: string, taken: string[] = []) => makeCopyName(name, new Set(taken), ' (Copy)', ' (Copy {n})');

it('adds one copy suffix and numbers further copies instead of stacking suffixes', () => {
    expect(copy('Coins')).toEqual({ name: 'Coins (Copy)', base: 'Coins' });
    expect(copy('Coins', ['Coins', 'Coins (Copy)'])).toEqual({ name: 'Coins (Copy 2)', base: 'Coins' });
    expect(copy('Coins (Copy)', ['Coins', 'Coins (Copy)']).name).toBe('Coins (Copy 2)');
    expect(copy('Coins (Copy 2)', ['Coins', 'Coins (Copy)', 'Coins (Copy 2)']).name).toBe('Coins (Copy 3)');
    // Older stacked names collapse back to their original.
    expect(copy('Coins (Copy) (Copy)', ['Coins (Copy)']).name).toBe('Coins (Copy 2)');
});

it('keeps a name that is only the suffix, and works with other languages’ suffixes', () => {
    expect(copy(' (Copy)').name).toBe(' (Copy) (Copy)');
    expect(makeCopyName('碎片 (複製)', new Set(['碎片', '碎片 (複製)']), ' (複製)', ' (複製 {n})').name).toBe('碎片 (複製 2)');
});
