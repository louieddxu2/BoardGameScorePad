import { db } from '../db';
import type { TemplatePreference } from '../types';

type RememberedSettings = Pick<TemplatePreference,
    'lastPlayerCount' | 'lastSoloOpponentCount' | 'lastModeIds' | 'defaultScoringRule'>;

/** A board edited from a built-in one keeps the built-in's remembered settings until it has its own. */
export const inheritTemplatePreference = (own?: TemplatePreference, source?: TemplatePreference): RememberedSettings => ({
    lastPlayerCount: own?.lastPlayerCount ?? source?.lastPlayerCount,
    lastSoloOpponentCount: own?.lastSoloOpponentCount ?? source?.lastSoloOpponentCount,
    lastModeIds: own?.lastModeIds ?? source?.lastModeIds,
    defaultScoringRule: own?.defaultScoringRule ?? source?.defaultScoringRule,
});

/** Remembered settings of a board known only by ID. */
export const loadTemplatePreference = async (templateId: string): Promise<RememberedSettings> => {
    const [own, template] = await Promise.all([db.templatePrefs.get(templateId), db.templates.get(templateId)]);
    const source = template?.sourceTemplateId ? await db.templatePrefs.get(template.sourceTemplateId) : undefined;
    return inheritTemplatePreference(own, source);
};
