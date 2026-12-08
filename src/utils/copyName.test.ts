import { describe, expect, it } from 'vitest';
import { isDefaultItemName, makeBlankItemName, makeCopyName } from './copyName';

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

describe('makeBlankItemName', () => {
    const format = (n: number) => `Item ${n}`;
    it('starts after the base items', () => {
        expect(makeBlankItemName(new Set(['Coins', 'Wood']), 3, format)).toBe('Item 3');
    });
    it('skips a name a module item already uses, which would otherwise replace the new item', () => {
        expect(makeBlankItemName(new Set(['Coins', 'Item 3', 'Item 4']), 3, format)).toBe('Item 5');
    });
});

describe('isDefaultItemName', () => {
    it('matches untouched default names in either language', () => {
        expect(['項目 4', 'Item 12', 'item3'].every(isDefaultItemName)).toBe(true);
        expect(['Coins', '項目 4 金幣'].some(isDefaultItemName)).toBe(false);
    });
});
