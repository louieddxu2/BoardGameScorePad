import type { GameTemplate, Player } from '../../types';
import { isAddOnOff, isAddOnOn, type AddOn } from './addOns';
import { CRESCENDO } from './harmonies/modules';
import type { PhotoGame } from './photoGame';
import type { ReaderName } from './readerFiles';

/** A game that can be scored from photos. Its part is loaded when photo scoring is opened: nobody else downloads it. */
export interface PhotoGameEntry {
    reader: ReaderName;
    addOns?: AddOn[];
    load: () => Promise<PhotoGame>;
}

/** By BGG id. */
const GAMES: Record<string, PhotoGameEntry> = {
    '414317': { reader: 'harmonies', addOns: [CRESCENDO], load: () => import('./harmonies').then(({ harmonies }) => harmonies) },
    '295947': { reader: 'cascadia', load: () => import('./cascadia').then(({ cascadia }) => cascadia) },
};

export const photoGameOf = (template: GameTemplate): PhotoGameEntry | undefined => GAMES[template.bggId ?? ''];

/** What the reader needs besides the game itself for the expansions of this play. */
export const addOnsOf = ({ addOns = [] }: PhotoGameEntry, template: GameTemplate, modeIds?: readonly string[]) =>
    addOns.filter(addOn => isAddOnOn(addOn, template, modeIds)).map(({ reader }) => reader);
/** An expansion the scoreboard knows is not used in this play: the reason a photo may show nothing known. */
export const isExpansionOff = ({ addOns = [] }: PhotoGameEntry, template: GameTemplate, modeIds?: readonly string[]) =>
    addOns.some(addOn => isAddOnOff(addOn, template, modeIds));

export const hasScores = (player: Player) => Object.keys(player.scores).length > 0 || !!player.bonusScore;
