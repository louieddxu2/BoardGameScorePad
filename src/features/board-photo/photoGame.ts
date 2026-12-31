import type { BoardPhotoMessage } from '../../i18n/boardPhoto';
import type { GameSession, GameTemplate } from '../../types';
import type { ReactNode } from 'react';
import type { CameraPlan } from './angles';
import type { GridReading, PhotoReader } from './photoReader';
import type { Drawing, Size, Spot } from './pictureParts';
import type { Shot } from './shots';

/** How a kind of score is marked, on the photo and beside it. */
export interface Kind {
    fill: string;
    ink?: string;
    square?: boolean;
}

/** One player's photos on their way to a score. */
export interface PhotoJob {
    reader: PhotoReader;
    first: Shot;
    /** Settles when the player is done: null if there is no other photo. */
    second: Promise<Shot | null>;
    /** Tells the camera, which may still be open, how the first photo lies. */
    onGrid: (grid: GridReading) => void;
    board: Scoreboard;
}

/** The scoreboard the points are for. */
export interface Scoreboard {
    session: GameSession;
    template: GameTemplate;
    /** The modules of this play are chosen by someone else. */
    isFixed?: boolean;
}

export type Translate = (key: BoardPhotoMessage, params?: Record<string, string | number>) => string;

/** One answer to a question about a place, or the way to more answers. */
export interface Option<Reading> {
    key: string;
    label: string;
    icon?: ReactNode;
    /** The reading with this answer. */
    change?: (reading: Reading) => Reading;
    then?: Option<Reading>[];
    /** Begins a new row where all answers are listed. */
    row?: boolean;
}

/** What a place shows. */
export interface Question<Reading> {
    key: string;
    title: string;
    /** The key of the answer that counts now. */
    now: string;
    /** What the reader thinks it might be, in the order of `all`: the same answer is always found on the same side of another. */
    likely: Option<Reading>[];
    all: Option<Reading>[];
}

/**
 * Everything photo scoring needs to know about one game. Its reader is a folder of the same name in `public/photo-reader`.
 * `Reading`: what lies on the table, as plain data that is kept with the pictures; points always follow from it.
 */
export interface PhotoGame<Reading = any> {
    camera: CameraPlan;
    kinds: Record<string, Kind>;
    /** What to photograph and what comes of it. The kinds are named by `label_…` in the same texts. */
    intro: BoardPhotoMessage;
    /** Something has to be chosen on the scoreboard before all of it can be counted. */
    isIncomplete?: (session: GameSession, template: GameTemplate) => boolean;
    /** `shots`: the photos the result is shown on. */
    read: (job: PhotoJob) => Promise<{ reading: Reading; shots: Shot[] }>;
    /** Points of every kind; null: could not be counted, such as an animal without a chosen card. */
    points: (reading: Reading, board: Scoreboard) => [string, number | null][];
    /** Fills in one player's scores; also turns on the modules the photo shows to be in play. */
    fill: (reading: Reading, board: Scoreboard, playerId: string) => GameSession;
    /** The marks for one of the photos. `wide`: with room around, for places that may have been overlooked. */
    draw: (reading: Reading, view: number, photo: Size, board: Scoreboard, wide?: boolean) => Drawing;
    ask: (reading: Reading, spot: Pick<Spot, 'key' | 'outline'>, t: Translate) => Question<Reading>[];
}

/** The few likeliest of all answers, always with the one that counts now, in the order in which all of them are listed. */
export function likeliest<Reading>(all: Option<Reading>[], now: string, ranked: string[], most = 3) {
    const known = all.flatMap(option => option.then ?? [option]);
    const offered = [...new Set([now, ...ranked])].filter(key => known.some(option => option.key === key)).slice(0, most);
    return known.filter(({ key }) => offered.includes(key));
}

/** `board`: nothing found to score; `sides`: two photos of different boards. */
export class PhotoProblem extends Error {
    constructor(readonly code: 'board' | 'sides') { super(code); }
}
