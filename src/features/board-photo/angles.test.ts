import { describe, expect, it } from 'vitest';
import { goodEnough, hintFor, tileHint } from './angles';
import type { LiveReading } from './photoReader';
import { poseOf, scalePose } from './shots';

const live = (more: Partial<LiveReading> = {}): LiveReading =>
    ({ state: 'follow', count: 60, take: false, whole: true, oblique: true, tilt: 45, ...more });

describe('what the camera tells the player', () => {
    it('helps to frame the first photo', () => {
        expect(hintFor(undefined, undefined, 'loading')).toBe('loading');
        expect(hintFor(live({ state: 'search' }), undefined)).toBe('frame');
        expect(hintFor(live({ tilt: 12 }), undefined)).toBe('lower');
        expect(hintFor(live({ whole: false }), undefined)).toBe('back');
        expect(hintFor(live(), undefined)).toBe('press');
    });

    it('asks for the photo that is still missing, by the angle of the first', () => {
        expect(hintFor(undefined, { found: true, tilt: 45 })).toBe('secondAbove');
        expect(hintFor(undefined, { found: true, tilt: 8 })).toBe('secondSlanted');
        expect(hintFor(undefined, { found: false })).toBe('again');
        expect(hintFor(undefined, {})).toBe('secondAny');
    });

    it('keeps asking until the second angle is right', () => {
        const slanted = { found: true, tilt: 45 };
        expect(hintFor(live({ turn: 3 }), slanted)).toBe('secondAbove');
        expect(hintFor(live({ turn: 3, above: true, tilt: 5 }), slanted)).toBe('hold');
        expect(hintFor(live({ turn: 40 }), slanted)).toBe('hold');
        expect(hintFor(live({ turn: null }), slanted)).toBe('otherBoard');
        expect(hintFor(live({ tilt: 10 }), { found: true, tilt: 8 })).toBe('secondSlanted');
        expect(hintFor(live(), { found: true, tilt: 8 })).toBe('hold');
    });

    it('finds any angle that shows heights good, and for a second photo only another one', () => {
        expect(goodEnough(live({ tilt: 22 }))).toBe(true);
        expect(goodEnough(live({ tilt: 12 }))).toBe(false);
        expect(goodEnough(live({ count: 30 }))).toBe(false);
        expect(goodEnough(live({ whole: false }))).toBe(false);
        expect(goodEnough(live({ tilt: 45 }), { found: true, tilt: 45 })).toBe(false);
        expect(goodEnough(live({ take: true }), { found: true, tilt: 45 })).toBe(true);
        expect(goodEnough(live({ take: true, above: true, tilt: 19 }), { found: true, tilt: 21 })).toBe(false);
        expect(goodEnough(live({ take: true, above: true, tilt: 5 }), { found: true, tilt: 21 })).toBe(true);
        expect(goodEnough(live({ tilt: 45 }), { found: true, tilt: 8 })).toBe(true);
        expect(goodEnough(live({ tilt: 21 }), { found: true, tilt: 19 })).toBe(false);
        expect(goodEnough(live({ tilt: 21 }), { found: false })).toBe(true);
    });

    it('asks for the whole board with some table around loose tiles, from any natural angle', () => {
        expect(tileHint(undefined, 'loading')).toBe('loading');
        expect(tileHint(live({ state: 'search' }))).toBe('frameTiles');
        expect(tileHint(live({ whole: false }))).toBe('backTiles');
        expect(tileHint(live({ tilt: 5 }))).toBe('press');
        expect(tileHint(live({ tilt: 5, work: 'near' }))).toBe('steady');
        expect(tileHint(live({ tilt: 70 }))).toBe('higher');
    });
});

describe('where the preview says the board lies', () => {
    const pose = [[2, 0, 4], [0, 2, 6], [0, 0, 1]];

    it('has two parts for a board and a third for loose tiles, as the readers expect', () => {
        expect(poseOf(live())).toBeUndefined();
        const board = poseOf(live({ side: 'A', pose }))!;
        expect(scalePose(board, 2)).toEqual(['A', [[4, 0, 8], [0, 4, 12], [0, 0, 1]]]);
        expect(scalePose(board, 2)).toHaveLength(2);
        expect(scalePose(poseOf(live({ side: 'tiles', pose, tiles: [[0, 1, 2, 3]] }))!, 1)).toEqual(['tiles', pose, [[0, 1, 2, 3]]]);
    });
});
