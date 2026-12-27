import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../../../db';
import { LanguageProvider } from '../../../i18n';
import GameSetupModal from '../../../components/dashboard/modals/GameSetupModal';
import { putHistoryRecord } from '../../../services/historySnapshots';
import { relationshipService } from '../../../services/relationshipService';
import type { GameTemplate, HistoryRecord, ScoringRule } from '../../../types';
import { SCORING_RULE_WEIGHTS_ID, weightAdjustmentEngine } from '../../recommendation/WeightAdjustmentEngine';
import { DEFAULT_SCORING_RULE_WEIGHTS } from '../../recommendation/types';
import { useGameOptionAggregator } from './useGameOptionAggregator';
import { useStartGamePanelController } from './useStartGamePanelController';

const board: GameTemplate = {
    id: 'my-board', name: 'Island', bggId: '8765', columns: [], createdAt: 1, updatedAt: 1,
    defaultScoringRule: 'HIGHEST_WINS',
};

function play(id: string, scoringRule: ScoringRule, startTime: number): HistoryRecord {
    return {
        id, templateId: board.id, gameName: board.name, bggId: board.bggId,
        startTime, endTime: startTime + 1000, scoringRule,
        players: ['Nina', 'Tom'].map(name => ({ id: name, name, scores: {}, totalScore: 0, color: 'transparent' })),
        winnerIds: [],
    };
}

beforeEach(async () => { await db.open(); });
afterEach(async () => {
    cleanup();
    localStorage.clear();
    await db.delete();
});

it('uses the corrected cooperative rule on the first game in the panel and the board shortcut after a rebuild', async () => {
    localStorage.setItem('app_language', 'zh-TW');
    const record = play('first', 'HIGHEST_WINS', Date.now() - 60000);
    await db.templates.put(board);
    await db.templatePrefs.put({ templateId: board.id, defaultScoringRule: 'HIGHEST_WINS' });
    await putHistoryRecord(record);
    await relationshipService.processGameEnd(record);
    expect(await db.analyticsLogs.get(record.id)).toBeDefined();
    const prior = await db.savedCurrentSession.get('current_session');
    expect(prior?.meta?.relations?.gameModes).toMatchObject([{ id: 'HIGHEST_WINS' }]);

    await putHistoryRecord({ ...record, scoringRule: 'COOP' });
    await relationshipService.rebuildAllModelsFromHistory();
    const after = await db.savedCurrentSession.get('current_session');
    expect(after).toEqual(prior);
    expect(await db.savedGameModes.toArray()).toMatchObject([{ id: 'COOP' }]);
    const games = await db.savedGames.toArray();
    expect(games[0].meta?.relations?.gameModes).toMatchObject([{ id: 'COOP' }]);
    const { result: options } = renderHook(() => useGameOptionAggregator([board], games));
    const onStart = vi.fn();
    const { result } = renderHook(() => useStartGamePanelController({ options: options.current, onStart }),
        { wrapper: LanguageProvider });
    await waitFor(() => expect(result.current.scoringRule).toBe('COOP'));
    act(() => result.current.handleStart());
    expect(onStart.mock.calls[0][4].scoringRule).toBe('COOP');

    const startFromShortcut = vi.fn();
    render(<GameSetupModal template={board} previewSession={null} onStart={startFromShortcut}
        onResume={vi.fn()} onClose={vi.fn()} />, { wrapper: LanguageProvider });
    await screen.findByText('合作模式');
    fireEvent.click(screen.getByText('開始計分'));
    expect(startFromShortcut.mock.calls[0][1].scoringRule).toBe('COOP');
    expect(await db.templates.get(board.id)).toEqual(board);
    expect((await db.templatePrefs.get(board.id))?.defaultScoringRule).toBe('HIGHEST_WINS');
});

it('learns a separate model during play and replays saved games without learning from the answer in advance', async () => {
    const first = play('a', 'COOP_NO_SCORE', 10000);
    const second = play('b', 'COOP_NO_SCORE', 20000);
    for (const record of [first, second]) {
        await putHistoryRecord(record);
        await relationshipService.processGameEnd(record);
    }
    const learned = (await db.weights.get(SCORING_RULE_WEIGHTS_ID))!.weights;
    expect(learned.game).toBeGreaterThan(1);
    expect(learned.relatedPlayer).toBeGreaterThan(1);
    expect(learned.sessionContext).toBeGreaterThan(1);
    expect(learned).not.toHaveProperty('gameMode');
    expect((await db.analyticsLogs.get('a'))?.predictionStrength?.scoringRule).toBeUndefined();
    expect((await db.analyticsLogs.get('b'))?.predictionStrength?.scoringRule).toEqual({ hits: 1, total: 1 });

    await weightAdjustmentEngine.saveWeights(SCORING_RULE_WEIGHTS_ID, {
        ...DEFAULT_SCORING_RULE_WEIGHTS, game: 5, sessionContext: 2.7,
    });
    const session = await db.savedCurrentSession.get('current_session');
    await relationshipService.rebuildAllModelsFromHistory();
    expect(await db.savedCurrentSession.get('current_session')).toEqual(session);
    const replayed = (await db.weights.get(SCORING_RULE_WEIGHTS_ID))!.weights;
    expect(replayed).toMatchObject({ game: learned.game, relatedPlayer: learned.relatedPlayer, sessionContext: 2.7 });
    expect((await db.analyticsLogs.get('a'))?.predictionStrength?.scoringRule).toBeUndefined();
    expect((await db.analyticsLogs.get('b'))?.predictionStrength?.scoringRule).toEqual({ hits: 1, total: 1 });
});
