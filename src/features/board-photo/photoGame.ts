import type { BoardPhotoMessage } from '../../i18n/boardPhoto';
import type { GameSession, GameTemplate } from '../../types';
import type { CameraPlan } from './angles';
import type { GridReading, PhotoReader } from './photoReader';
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
    /** The scoreboard as it is at this moment. */
    now: () => { session: GameSession; template: GameTemplate };
}

export interface PhotoResult {
    /** The photos with every score marked. */
    pictures: HTMLCanvasElement[];
    /** Points of every kind; null: could not be counted, such as an animal without a chosen card. */
    points: [string, number | null][];
    /** Places marked with a question. */
    doubts: number;
    fill: (session: GameSession, template: GameTemplate, playerId: string) => GameSession;
}

/** Everything photo scoring needs to know about one game. Its reader is a folder of the same name in `public/photo-reader`. */
export interface PhotoGame {
    camera: CameraPlan;
    kinds: Record<string, Kind>;
    /** What to photograph and what comes of it. The kinds are named by `label_…` in the same texts. */
    intro: BoardPhotoMessage;
    /** Something has to be chosen on the scoreboard before all of it can be counted. */
    isIncomplete?: (session: GameSession, template: GameTemplate) => boolean;
    read: (job: PhotoJob) => Promise<PhotoResult>;
}

/** `board`: nothing found to score; `sides`: two photos of different boards. */
export class PhotoProblem extends Error {
    constructor(readonly code: 'board' | 'sides') { super(code); }
}
