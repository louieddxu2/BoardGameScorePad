import type { LiveReading } from './photoReader';

/** Degrees away from straight down: below this a photo shows no heights (the reader uses the same number). */
export const ABOVE = 20;
/** Matching patches from which the reader takes the picture by itself, and the way round for a second slanted one. */
const PASS = 45;
const TURN = 25;
/** Loose tiles lie flat and can be read from above; more slanted than this the far ones get too thin. */
const FLAT = 62;
/** How far a second photo has to be raised or lowered from the first: less is the same view again. */
const RAISE = 10;

export type CameraHint =
    | 'loading' | 'busy' | 'frame' | 'back' | 'lower' | 'steady' | 'press' | 'hold'
    | 'frameTiles' | 'backTiles' | 'higher'
    | 'again' | 'secondAbove' | 'secondSlanted' | 'secondAny' | 'otherBoard';

/** The first photo, as far as it is known. */
export interface FirstPhoto {
    found?: boolean;
    tilt?: number;
}

/** From here on heights can be read; a photo by itself needs no more than that. */
const slanted = (live: LiveReading) => (live.tilt ?? 0) >= ABOVE;

const fromAbove = (live: LiveReading, first: FirstPhoto) => !!live.above && (first.tilt ?? 0) - (live.tilt ?? 0) >= RAISE;

/** Shows the heights that the first photo, from above or without a board, did not. */
const lowered = (live: LiveReading, first: FirstPhoto) =>
    slanted(live) && (!first.found || (live.tilt ?? 0) - (first.tilt ?? 0) >= RAISE);

const aim = (live: LiveReading): CameraHint =>
    !slanted(live) ? 'lower' : !live.whole ? 'back' : live.work === 'near' ? 'steady' : 'hold';

/** What to tell the player now. `live`: the newest preview reading, if there is a reader. */
function stackHint(live: LiveReading | undefined, first: FirstPhoto | undefined, waiting?: 'loading' | 'busy'): CameraHint {
    if (first) {
        const ask: CameraHint = first.found === false ? 'again' : first.tilt === undefined ? 'secondAny'
            : first.tilt < ABOVE ? 'secondSlanted' : 'secondAbove';
        if (!live || live.state === 'search' || ask === 'secondAny') return ask;
        if (ask !== 'secondAbove') return lowered(live, first) ? aim(live) : ask;
        if (live.turn === null) return 'otherBoard';
        if (fromAbove(live, first)) return live.whole ? 'hold' : 'back';
        return (live.turn ?? 0) < TURN ? ask : aim(live);
    }
    if (waiting) return waiting;
    if (!live || live.state === 'search') return 'frame';
    const next = aim(live);
    return next === 'hold' ? 'press' : next;
}

/** The same for loose tiles, which need one photo from any natural angle. */
function tileHint(live: LiveReading | undefined, _: FirstPhoto | undefined, waiting?: 'loading' | 'busy'): CameraHint {
    if (waiting) return waiting;
    if (!live || live.state === 'search') return 'frameTiles';
    if ((live.tilt ?? 0) >= FLAT) return 'higher';
    return !live.whole ? 'backTiles' : live.work === 'near' ? 'steady' : 'press';
}

/**
 * Whether the frame that was just read is good. The first photo still waits for a press: only the player knows whether
 * every card is in view. The second is then taken by itself. It has to come from above or from another side after a
 * slanted one, which the reader checks itself.
 */
function showsStacks(live: LiveReading, first?: FirstPhoto) {
    if (first?.found && first.tilt !== undefined && first.tilt >= ABOVE) return live.take && (!live.above || fromAbove(live, first));
    return live.count >= PASS && !!live.whole && (first ? lowered(live, first) : slanted(live));
}

/** How the camera helps with one kind of thing on the table. */
export interface CameraPlan {
    /** The most photos that help. */
    photos: 1 | 2;
    hint: (live: LiveReading | undefined, first: FirstPhoto | undefined, waiting?: 'loading' | 'busy') => CameraHint;
    /** The frame that was just read makes a good photo. */
    isGood: (live: LiveReading, first?: FirstPhoto) => boolean;
    /** After this first photo the preview waits for a view that differs from it. */
    wantsOther: (first: FirstPhoto) => boolean;
}

/** Things that stand on a board: a slanted photo shows the heights, a second one what the first does not. */
export const STACKS: CameraPlan = {
    photos: 2, hint: stackHint, isGood: showsStacks,
    // After one from above, or without a board, a slanted one is needed, whatever its side.
    wantsOther: first => !!first.found && first.tilt !== undefined && first.tilt >= ABOVE,
};

/** Tiles flat on the table: one photo is all it takes. */
export const FLAT_TILES: CameraPlan = { photos: 1, hint: tileHint, isGood: live => live.take, wantsOther: () => false };
