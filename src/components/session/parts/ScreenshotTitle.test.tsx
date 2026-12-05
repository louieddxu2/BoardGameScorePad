import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { LanguageContext } from '../../../i18n';
import type { GameSession, GameTemplate } from '../../../types';
import ScreenshotTitle from './ScreenshotTitle';

const shards = { id: 'shards', name: 'Shards', formula: 'a1' } as GameTemplate['columns'][number];
const template = {
    id: 't', name: 'Board name', columns: [shards],
    scoreboardModes: {
        options: [{ id: 'a', name: '港口' }, { id: 'b', name: '龍' }, { id: 'empty', name: '空' }],
        columns: [
            { requiredModeIds: ['a'], column: { ...shards, id: 'harbor', name: 'Harbor' } },
            { requiredModeIds: ['b'], column: { ...shards, id: 'dragon', name: 'Dragon' } },
        ],
    },
} as unknown as GameTemplate;
const play = (enabledModeIds?: string[]) => ({
    id: 's', name: 'Play name', templateId: 't', startTime: new Date(2026, 0, 15).getTime(), players: [], status: 'completed', enabledModeIds,
}) as unknown as GameSession;
const renderTitle = (session: GameSession) => render(
    <LanguageContext.Provider value={{ language: 'zh-TW', setLanguage: () => undefined }}>
        <ScreenshotTitle session={session} template={template} iconBoxClass="" />
    </LanguageContext.Provider>,
);

it('uses the play’s name and date and lists its expansions beside the name', () => {
    const { container, getByRole } = renderTitle(play(['b', 'a', 'empty']));
    expect(getByRole('heading')).toHaveTextContent('Play name');
    // Board order; an expansion without items is left out.
    expect(container.querySelector('[data-screenshot-expansions]')).toHaveTextContent('+ 港口、龍');
    expect(container).toHaveTextContent(new Date(2026, 0, 15).toLocaleDateString('zh-TW'));
});

it('adds nothing for a base-game play', () => {
    const { container } = renderTitle(play());
    expect(container.querySelector('[data-screenshot-expansions]')).toBeNull();
});
