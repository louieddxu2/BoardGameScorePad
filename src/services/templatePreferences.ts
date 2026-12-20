import type { TemplatePreference } from '../types';

type RememberedSettings = Pick<TemplatePreference,
    'lastPlayerCount' | 'lastModeIds' | 'defaultScoringRule'>;

/**
 * Older versions also stored an empty list when the board had no modules to choose from. Only a
 * marked empty list means the player left every module off; otherwise there is no choice yet.
 */
const getLastModeIds = (preference?: TemplatePreference) =>
    preference?.lastModeIds?.length || preference?.modesTurnedOff ? preference.lastModeIds : undefined;

/** A board edited from a built-in one keeps the built-in's remembered settings until it has its own. */
export const inheritTemplatePreference = (own?: TemplatePreference, source?: TemplatePreference): RememberedSettings => ({
    lastPlayerCount: own?.lastPlayerCount ?? source?.lastPlayerCount,
    lastModeIds: getLastModeIds(own) ?? getLastModeIds(source),
    defaultScoringRule: own?.defaultScoringRule ?? source?.defaultScoringRule,
});

/** The preference after saving a play; a board without modules remembers no module choice. */
export const rememberModeIds = (preference: TemplatePreference, hasModes: boolean, enabledModeIds: string[] = []): TemplatePreference => {
    const { lastModeIds: _ids, modesTurnedOff: _off, ...rest } = preference;
    if (!hasModes) return rest;
    return { ...rest, lastModeIds: enabledModeIds, ...(enabledModeIds.length ? {} : { modesTurnedOff: true }) };
};
