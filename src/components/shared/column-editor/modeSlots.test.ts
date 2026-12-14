import { describe, expect, it } from 'vitest';
import { GROUP_SLOT, dropModes, visibleSlots } from './modeSlots';

const options = [
    { id: 'a', name: 'A' },
    { id: 'b1', name: 'B1', group: 'B', groupPick: 2 },
    { id: 'c', name: 'C' },
    { id: 'b2', name: 'B2', group: 'B', groupPick: 2 },
];

describe('module menu rows', () => {
    it('shows a group as one title row at its first member, with its members only while it is open', () => {
        expect(visibleSlots(options)).toEqual(['a', GROUP_SLOT + 'B', 'c']);
        expect(visibleSlots(options, 'B')).toEqual(['a', GROUP_SLOT + 'B', 'b1', 'b2', 'c']);
    });

    it('puts a module dropped under the open group title into that group, with its settings', () => {
        const next = dropModes(options, ['a', GROUP_SLOT + 'B', 'c', 'b1', 'b2'], 'c', 'B');
        expect(next).toEqual([options[0], { id: 'c', name: 'C', group: 'B', groupPick: 2 }, options[1], options[3]]);
    });

    it('takes a module dropped outside the open group out of it', () => {
        const next = dropModes(options, ['b1', 'a', GROUP_SLOT + 'B', 'b2', 'c'], 'b1', 'B');
        expect(next).toEqual([{ id: 'b1', name: 'B1' }, options[0], { id: 'b2', name: 'B2', group: 'B' }, options[2]]);
        const restored = dropModes(next, ['a', GROUP_SLOT + 'B', 'b1', 'b2', 'c'], 'b1', 'B');
        expect(restored.every(option => !option.groupPick)).toBe(true);
    });

    it('keeps a folded group together when a module is dropped after it', () => {
        const next = dropModes(options, [GROUP_SLOT + 'B', 'a', 'c'], 'a');
        expect(next).toEqual([options[1], options[3], options[0], options[2]]);
    });

    it('moves a whole group with its title row, also when its members were still listed as it folded', () => {
        expect(dropModes(options, ['a', 'c', GROUP_SLOT + 'B'], GROUP_SLOT + 'B')).toEqual([options[0], options[2], options[1], options[3]]);
        expect(dropModes(options, ['a', 'b1', 'b2', 'c', GROUP_SLOT + 'B'], GROUP_SLOT + 'B')).toEqual([options[0], options[2], options[1], options[3]]);
    });
});
