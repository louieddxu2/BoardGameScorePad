import type { GameTemplate } from '../../types';
import { getEnabledExpansionBggIds, normalizeModeIds } from '../../utils/scoreboardModes';
import type { ReaderName } from './readerFiles';

/** An expansion that needs more of the reader. That part is only downloaded for plays with the expansion. */
export interface AddOn {
    /** Its folder in `public/photo-reader`. */
    reader: ReaderName;
    /** Any module with this BGG ID stands for it. */
    bggId: string;
    /** Modules of the official scoreboard that belong to it. */
    modes: string[];
}

export const isAddOnOn = ({ bggId, modes }: AddOn, template: GameTemplate, ids?: readonly string[]) =>
    getEnabledExpansionBggIds(template, ids).includes(bggId)
    || normalizeModeIds(template.scoreboardModes?.options ?? [], ids).some(id => modes.includes(id));

/** Whether the scoreboard has the expansion, but this play does not use it. */
export const isAddOnOff = (addOn: AddOn, template: GameTemplate, ids?: readonly string[]) =>
    !isAddOnOn(addOn, template, ids)
    && !!template.scoreboardModes?.options.some(({ id, bggIds }) => addOn.modes.includes(id) || bggIds?.includes(addOn.bggId));
