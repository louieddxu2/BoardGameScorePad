import type { GameTemplate, Player } from '../../types';
import type { PhotoGame } from './photoGame';
import type { ReaderName } from './readerFiles';

/** A game that can be scored from photos. Its part is loaded when photo scoring is opened: nobody else downloads it. */
export interface PhotoGameEntry {
    reader: ReaderName;
    load: () => Promise<PhotoGame>;
}

/** By BGG id. */
const GAMES: Record<string, PhotoGameEntry> = {
    '414317': { reader: 'harmonies', load: () => import('./harmonies').then(({ harmonies }) => harmonies) },
    '295947': { reader: 'cascadia', load: () => import('./cascadia').then(({ cascadia }) => cascadia) },
};

export const photoGameOf = (template: GameTemplate): PhotoGameEntry | undefined => GAMES[template.bggId ?? ''];

export const hasScores = (player: Player) => Object.keys(player.scores).length > 0 || !!player.bonusScore;
