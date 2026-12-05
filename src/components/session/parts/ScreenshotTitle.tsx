import { Trophy } from 'lucide-react';
import type { GameSession, GameTemplate } from '../../../types';
import { useSessionTranslation } from '../../../i18n/session';
import { usePlayedWithLabel } from '../../../i18n/scoreboard_modes';
import { getEnabledModeNames } from '../../../utils/scoreboardModes';

/**
 * The score-sheet screenshot's title: this play's name and date, with the expansions it used in
 * small type beside the name (moved as a whole to the next line when they do not fit).
 */
export default function ScreenshotTitle({ session, template, iconBoxClass }: {
    session: GameSession; template: GameTemplate; iconBoxClass: string;
}) {
    const { t, language } = useSessionTranslation();
    const playedWith = usePlayedWithLabel()(getEnabledModeNames(template, session.enabledModeIds));
    return (
        <>
            <div className={`p-2 rounded ${iconBoxClass}`}>
                <Trophy className="text-brand-primary" />
            </div>
            <div>
                <div className="flex flex-wrap items-start" style={{ columnGap: 8 }}>
                    <h2 className="text-2xl font-bold">{session.name || template.name}</h2>
                    {playedWith && <span data-screenshot-expansions="true" className="text-sm font-bold text-txt-secondary pt-1">{playedWith}</span>}
                </div>
                <p className="text-txt-muted text-xs">{t('ss_app_title')} • {new Date(session.startTime).toLocaleDateString(language)}</p>
            </div>
        </>
    );
}
