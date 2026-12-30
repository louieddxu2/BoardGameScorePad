import type { LiveReading } from './photoReader';

/** Degrees away from straight down: below this a photo shows no heights (the reader uses the same number). */
export const ABOVE = 20;
/** Matching patches from which the reader takes the picture by itself, and the way round for a second slanted one. */
const PASS = 45;
const TURN = 25;
/** Loose tiles lie flat and can be read from above; more slanted than this the far ones get too thin. */
const FLAT = 62;
/** How much closer to straight down a second photo has to be than a slanted first one: less is the same view again. */
const RAISE = 10;

export type CameraHint =
    | 'loading' | 'busy' | 'frame' | 'back' | 'lower' | 'steady' | 'hold'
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

const aim = (live: LiveReading): CameraHint =>
    !slanted(live) ? 'lower' : !live.whole ? 'back' : live.work === 'near' ? 'steady' : 'hold';

/** What to tell the player now. `live`: the newest preview reading, if there is a reader. */
export function hintFor(live: LiveReading | undefined, first: FirstPhoto | undefined, waiting?: 'loading' | 'busy'): CameraHint {
    if (first) {
        const ask: CameraHint = first.found === false ? 'again' : first.tilt === undefined ? 'secondAny'
            : first.tilt < ABOVE ? 'secondSlanted' : 'secondAbove';
        if (!live || live.state === 'search' || ask === 'secondAny') return ask;
        if (ask !== 'secondAbove') return slanted(live) ? aim(live) : ask;
        if (live.turn === null) return 'otherBoard';
        if (fromAbove(live, first)) return live.whole ? 'hold' : 'back';
        return (live.turn ?? 0) < TURN ? ask : aim(live);
    }
    if (waiting) return waiting;
    if (!live || live.state === 'search') return 'frame';
    return aim(live);
}

/** The same for loose tiles, which need one photo from any natural angle. */
export function tileHint(live: LiveReading | undefined, waiting?: 'loading' | 'busy'): CameraHint {
    if (waiting) return waiting;
    if (!live || live.state === 'search') return 'frameTiles';
    if ((live.tilt ?? 0) >= FLAT) return 'higher';
    return !live.whole ? 'backTiles' : live.work === 'near' ? 'steady' : 'hold';
}

/**
 * Whether the frame that was just read is good enough to be taken without a press. The second photo after a slanted
 * one has to come from above or from another side, which the reader checks itself.
 */
export function goodEnough(live: LiveReading, first?: FirstPhoto) {
    if (first?.found && first.tilt !== undefined && first.tilt >= ABOVE) return live.take && (!live.above || fromAbove(live, first));
    return live.count >= PASS && !!live.whole && slanted(live);
}
