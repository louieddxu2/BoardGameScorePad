import type { TemplatePreference } from '../types';

type RememberedSettings = Pick<TemplatePreference,
    'lastPlayerCount' | 'lastModeIds' | 'defaultScoringRule'>;

/** A board edited from a built-in one keeps the built-in's remembered settings until it has its own. */
export const inheritTemplatePreference = (own?: TemplatePreference, source?: TemplatePreference): RememberedSettings => ({
    lastPlayerCount: own?.lastPlayerCount ?? source?.lastPlayerCount,
    lastModeIds: own?.lastModeIds ?? source?.lastModeIds,
    defaultScoringRule: own?.defaultScoringRule ?? source?.defaultScoringRule,
});
