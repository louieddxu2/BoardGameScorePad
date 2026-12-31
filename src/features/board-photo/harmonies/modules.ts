import type { GameSession, GameTemplate } from '../../../types';
import { normalizeModeIds, toggleMode } from '../../../utils/scoreboardModes';
import { isAddOnOn, type AddOn } from '../addOns';

/** The modules of the official scoreboard, by ID: their names may change. */
export const BOARD_MODES: Record<string, string> = {
    A: 'cb3c5f28-f83a-49e3-ab40-b06f73e0b8c1',
    B: '0667a2a7-840e-4555-bdcc-2e3df0af914d',
    C: '483729e8-bdd4-4040-b437-89c4754b8385',
    D: 'b52a3cb2-058e-43fd-9a7b-d497c67aeea0',
};
const WHISPERS = '6ddc36e4-319c-4165-bfb3-c84ef458ede8';
const SANCTUARIES = 'f1c3f360-15da-485b-a7e4-b6129cf12b4b';

/** The expansion Crescendo: its boards, sanctuaries and whispers. */
export const CRESCENDO: AddOn = { reader: 'crescendo', bggId: '472690', modes: [BOARD_MODES.C, BOARD_MODES.D, WHISPERS, SANCTUARIES] };

/** What of the expansion is in play, besides its boards. */
export interface Modules {
    sanctuaries: boolean;
    whispers: boolean;
}

/** Undefined without the expansion. A scoreboard that does not name a module leaves it to the photo. */
export function modulesOf(session: GameSession, template: GameTemplate): Modules | undefined {
    if (!isAddOnOn(CRESCENDO, template, session.enabledModeIds)) return undefined;
    const options = template.scoreboardModes?.options ?? [];
    const enabled = normalizeModeIds(options, session.enabledModeIds);
    const inPlay = (id: string) => !options.some(option => option.id === id) || enabled.includes(id);
    return { sanctuaries: inPlay(SANCTUARIES), whispers: inPlay(WHISPERS) };
}

/** The side of the board chosen for this play. */
export const sideOf = (session: GameSession, template: GameTemplate) => {
    const enabled = normalizeModeIds(template.scoreboardModes?.options ?? [], session.enabledModeIds);
    return Object.keys(BOARD_MODES).find(side => enabled.includes(BOARD_MODES[side]));
};

/** The play with the rows of the photographed side of the board: everyone plays on the same side. */
export function onSide(session: GameSession, template: GameTemplate, side: string): GameSession {
    const options = template.scoreboardModes?.options ?? [];
    const mode = BOARD_MODES[side];
    const enabled = normalizeModeIds(options, session.enabledModeIds);
    return enabled.includes(mode) || !options.some(option => option.id === mode) ? session
        : { ...session, enabledModeIds: toggleMode(options, enabled, mode) };
}
