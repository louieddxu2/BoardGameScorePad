import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { GameSession, GameTemplate, ScoreColumn } from '../../../types';
import { LanguageProvider } from '../../../i18n';
import ScreenshotView from './ScreenshotView';

const base: ScoreColumn = { id: 'coins', name: 'Coins', unit: 'coin', formula: 'a1', inputType: 'keypad', isScoring: true };
const columns: ScoreColumn[] = [
    { ...base, formula: 'f1(a1)', f1: [
        { min: 1, max: 'next', isLinear: true, unit: 3, unitScore: 1, score: 0 },
        { min: 60, score: 20 },
    ] },
    { ...base, id: 'note', name: 'Note', isScoring: false },
];
const session = {
    id: 's', templateId: 't', name: 'Game', startTime: 0, status: 'active',
    players: [{ id: 'p', name: 'P', color: '#ff0000', scores: {}, totalScore: 0 }],
} as unknown as GameSession;
const template = { id: 't', name: 'Game', columns, createdAt: 0 } as unknown as GameTemplate;

it.each(['full', 'simple'] as const)('shows lookup rates and module names beside items in the %s image', mode => {
    const { container } = render(<LanguageProvider><ScreenshotView session={session} template={template} zoomLevel={1} mode={mode} layout={null}
        columnModeLabels={new Map([['note', { name: 'Dawn', description: '', notScored: 'Not scored here' }]])} /></LanguageProvider>);
    const coins = container.querySelector(`#ss-row-${mode}-coins`)!.firstElementChild!.textContent;
    expect(coins).toMatch(/3 ?coin → 1/);
    const note = container.querySelector(`#ss-row-${mode}-note`)!.firstElementChild!.textContent;
    expect(note).toMatch(/^DawnNoteNot scored here/);
    expect(coins).not.toContain('Dawn');
});
