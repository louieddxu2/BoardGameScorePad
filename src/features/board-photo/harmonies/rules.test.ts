import { describe, expect, it } from 'vitest';
import { scoreBoard, type BoardReading, type Card } from './rules';

/** Cells in a row, each beside the one before. `.`: empty; `G3`: green on top, three high. */
const row = (cells: string, side = 'A', cards: Partial<Card>[] = []): BoardReading => {
    const list = cells.split(' ');
    return {
        side, near: list.map((_, i) => [i - 1, i + 1].filter(j => list[j])), cards: cards as Card[],
        cells: list.map(cell => ({ f: cell[0], h: Number(cell[1] ?? 0), doubt: false })),
    };
};
const earned = (reading: BoardReading, kind: string) => scoreBoard(reading).items.filter(item => item.kind === kind).map(item => item.points);

describe('the rules of Harmonies', () => {
    it.each([
        ['tree', [1, 3, 7], 'G1 . G2 . G3'],
        ['mountain', [0, 7, 1], 'S3 . S3 S1'],
        ['building', [0], 'S1 R2 B1'],
        ['field', [5, 0], 'Y1 Y1 Y1 . Y1'],
        ['river', [5], 'B1 B1 B1 . B1 B1'],
        ['river', [19], 'B1 B1 B1 B1 B1 B1 B1'],
    ] as [string, number[], string][])('%s: %j for %s', (kind, points, cells) => {
        expect(earned(row(cells), kind)).toEqual(points);
    });

    it('counts a building beside three different tokens', () => {
        const near = [[1, 2, 3], [0], [0], [0]];
        const cells = ['R2', 'B1', 'Y1', 'G1'].map(cell => ({ f: cell[0], h: Number(cell[1]), doubt: false }));
        expect(earned({ side: 'A', near, cells, cards: [] }, 'building')).toEqual([5]);
        expect(earned({ side: 'A', near, cells: [cells[0], cells[1], cells[1], cells[3]], cards: [] }, 'building')).toEqual([0]);
    });

    it('counts islands instead of a river on the other side', () => {
        const items = scoreBoard(row('. B1 G1 . B1 .', 'B')).items;
        expect(items.filter(item => item.kind === 'island')).toHaveLength(3);
        expect(items.some(item => item.kind === 'river')).toBe(false);
    });

    it('adds a spirit card only once it is in play', () => {
        const spirit = (placed: boolean) => scoreBoard(row('Y1 Y1 Y1 . Y1', 'A', [{ name: 'yellow3', placed }, { score: 9 }])).cards.map(card => card.score);
        expect(spirit(true)).toEqual([12, 9]);
        expect(spirit(false)).toEqual([0, 9]);
    });
});
