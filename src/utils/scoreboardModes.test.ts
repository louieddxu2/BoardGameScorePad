import { describe, expect, it } from 'vitest';
import { deleteModeOption, saveModeColumn, saveModeOptions } from '../components/session/hooks/useScoreboardModeEditing';
import { applyScoreValuePatch } from '../features/multiplayer/scoreValuePatch';
import { loadSessionActivation } from '../hooks/sessionActivation';
import type { GameSession, GameTemplate, ScoreColumn } from '../types';
import { calculateScoreSession } from './sessionScoring';
import { findAmbiguousReplacements, getItemColumns, hasAnyItem, getEnabledModeNames, getRowOrder, getStartModeIds, isScoreboardModes, moveShownRows, resolveAllRows, resolveScoreboardModes, toggleMode, chooseGroupMode, getBaseModeIds, normalizeModeIds } from './scoreboardModes';

const shards: ScoreColumn = { id: 'shards', name: 'Shards', isScoring: true, inputType: 'keypad', formula: 'a1', unit: 'pieces' };
const extra: ScoreColumn = { ...shards, id: 'award-a', name: 'Awards' };
const bonus: ScoreColumn = { ...shards, id: 'bonus-b', name: 'Bonus' };
const multiply = (column: ScoreColumn, id: string, factor: number): ScoreColumn => ({
    ...column, id, formula: 'a1×c1', constants: { c1: factor },
});
const options = [
    { id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' },
];
const table: ScoreColumn = {
    ...shards, id: 'shards-a', formula: 'f1(a1)', f1: [{ min: 6, score: 11 }],
};
const incompatible: ScoreColumn = { ...shards, id: 'shards-d', unit: 'sets' };
const board: GameTemplate = {
    id: 'test', name: 'Test board', createdAt: 1, columns: [shards],
    scoreboardModes: {
        options,
        columns: [
            { requiredModeIds: ['a'], column: table },
            { requiredModeIds: ['a'], column: extra },
            { requiredModeIds: ['b'], column: multiply(shards, 'shards-b', 2) },
            { requiredModeIds: ['b'], column: bonus },
            { requiredModeIds: ['a', 'b'], column: multiply(shards, 'shards-ab', 3) },
            { requiredModeIds: ['a', 'b'], column: multiply(extra, 'award-ab', 4) },
            { requiredModeIds: ['c'], column: { ...bonus, id: 'side-c', name: 'Side' } },
            { requiredModeIds: ['d'], column: incompatible },
        ],
    },
};
const play: GameSession = {
    id: 'play', name: board.name, templateId: board.id, startTime: 1, status: 'active',
    players: [{
        id: 'player', name: 'Player', color: '#fff', totalScore: 0,
        scores: { shards: { parts: [6] }, 'shards-d': { parts: [2] }, 'award-a': { parts: [2] }, 'bonus-b': { parts: [3] } },
    }],
};

describe('scoreboard expansions', () => {
    it('uses A and B together, with explicit A+B rules taking precedence over either condition', () => {
        const result = resolveScoreboardModes(board, ['c', 'b', 'a']);
        expect(result.enabled).toEqual(['a', 'b', 'c']);
        expect(result.template.columns.map(column => column.id)).toEqual(['shards', 'award-a', 'bonus-b', 'side-c']);
        expect(result.sources.get('shards')).toMatchObject({ requiredModeIds: ['a', 'b'], replaced: true });
        expect(result.sources.get('award-a')).toMatchObject({ requiredModeIds: ['a', 'b'], replaced: false });
        expect(calculateScoreSession({ ...play, enabledModeIds: result.enabled }, board).players[0].totalScore).toBe(29);
    });

    it('turns an item into direct point entry when active expansions disagree, keeping those points on reload', async () => {
        const config = board.scoreboardModes!;
        const withoutCombination = {
            ...board, scoreboardModes: { ...config, columns: config.columns.filter(entry => entry.requiredModeIds.length === 1) },
        };
        const result = resolveScoreboardModes(withoutCombination, ['b', 'a']);
        expect(result.directInputs).toEqual(['Shards']);
        expect(result.template.columns[0]).toMatchObject({ id: 'shards~direct', name: 'Shards', formula: 'a1', inputType: 'keypad' });
        expect(result.sources.get('shards~direct')).toMatchObject({ column: shards, direct: true, replaced: true });

        const typed = { ...play, enabledModeIds: ['a', 'b'], players: [{ ...play.players[0], scores: { ...play.players[0].scores, 'shards~direct': { parts: [20] } } }] };
        const loaded = await loadSessionActivation(typed, async () => withoutCombination, () => true);
        expect(loaded!.session.players[0].scores['shards~direct']).toEqual({ parts: [20] });
        // The quantity under the base row is untouched and counts again once the conflict is gone.
        expect(loaded!.session.players[0].scores.shards).toEqual({ parts: [6] });
        expect(calculateScoreSession({ ...loaded!.session, enabledModeIds: [] }, withoutCombination).players[0].totalScore).toBe(6);
    });

    it('uses the same quantity for base points, lookups and multipliers, with separate input for a different unit', async () => {
        const base = calculateScoreSession(play, board);
        expect(base.players[0].totalScore).toBe(6);
        const table = calculateScoreSession({ ...base, enabledModeIds: ['a'] }, board, base);
        expect(table.players[0].totalScore).toBe(13);
        const times = calculateScoreSession({ ...table, enabledModeIds: ['b'] }, board, table);
        expect(times.players[0].totalScore).toBe(15);
        const alternate = await loadSessionActivation({ ...times, enabledModeIds: ['d'] }, async () => board, () => true);
        expect(alternate?.session.players[0].totalScore).toBe(2);
        expect(alternate?.session.players[0].scores).toEqual(play.players[0].scores);
        expect(calculateScoreSession({ ...alternate!.session, enabledModeIds: [] }, board).players[0].totalScore).toBe(6);
    });

    it('points automatic formula bindings to the active row even when its input is separate', () => {
        const linked: ScoreColumn = {
            ...shards, id: 'auto', name: 'Automatic', isScoring: true, isAuto: true, inputType: 'auto', formula: 'x1 * 2',
            variableMap: { x1: { id: shards.id, name: shards.name, mode: 'value' } },
        };
        const automatic = { ...board, columns: [shards, linked] };
        const result = resolveScoreboardModes(automatic, ['d']);
        expect(result.template.columns[1].variableMap?.x1.id).toBe(incompatible.id);
        expect(calculateScoreSession({ ...play, enabledModeIds: ['d'] }, automatic).players[0].totalScore).toBe(6);
    });

    it('moves a copy between a new expansion row, an exact-name replacement and the base game', () => {
        const copy = { ...shards, id: 'copy', name: 'Shards (Copy)', copySource: { name: shards.name, generatedName: 'Shards (Copy)' } };
        const simple = { ...board, columns: [shards, copy], scoreboardModes: undefined };
        const assignment = { options, requiredModeIds: ['a'] };
        const added = saveModeColumn(simple, copy, {}, assignment);
        expect(added.columns).toEqual([shards]);
        expect(resolveScoreboardModes(added, ['a']).template.columns.map(column => column.name)).toEqual(['Shards', 'Shards (Copy)']);
        const stored = added.scoreboardModes!.columns[0].column;
        const replacement = saveModeColumn(added, stored, { name: 'Shards' }, assignment);
        expect(resolveScoreboardModes(replacement, ['a']).sources.get(shards.id)?.column.id).toBe(copy.id);
        // Moving it back under the same name is allowed; the base game just has two rows with that name.
        const twice = saveModeColumn(replacement, replacement.scoreboardModes!.columns[0].column, {}, { options, requiredModeIds: [] });
        expect(twice.columns.map(column => column.name)).toEqual(['Shards', 'Shards']);
        const moved = saveModeColumn(replacement, stored, { name: 'More shards' }, { options, requiredModeIds: [] });
        expect(moved.columns.map(column => column.name)).toEqual(['Shards', 'More shards']);
        expect(moved.scoreboardModes?.columns).toEqual([]);
    });

    it('moves a base item under the chosen expansions instead of leaving a copy behind', () => {
        const coins: ScoreColumn = { ...shards, id: 'coins', name: 'Coins' };
        const simple = { ...board, columns: [shards, coins], scoreboardModes: { options, columns: [] } };
        const moved = saveModeColumn(simple, coins, { name: 'Harbor coins' }, { options, requiredModeIds: ['a'] });
        expect(moved.columns).toEqual([shards]);
        expect(moved.scoreboardModes!.columns).toEqual([{ requiredModeIds: ['a'], column: { ...coins, name: 'Harbor coins' } }]);
    });

    it('renames the module items that replace a base item when that base item is renamed', () => {
        const renamed = saveModeColumn(board, shards, { name: 'Crystals' }, { options, requiredModeIds: [] });
        const names = renamed.scoreboardModes!.columns.map(entry => entry.column.name);
        expect(names).toEqual(['Crystals', 'Awards', 'Crystals', 'Bonus', 'Crystals', 'Awards', 'Side', 'Crystals']);
        expect(resolveScoreboardModes(renamed, ['b']).sources.get(shards.id)?.replaced).toBe(true);
        // Renaming a module item, or a base item whose name several base items share, renames nothing else.
        const moduleOnly = saveModeColumn(board, table, { name: 'Crystals' }, { options, requiredModeIds: ['a'] });
        expect(moduleOnly.scoreboardModes!.columns.filter(entry => entry.column.name === 'Shards')).toHaveLength(3);
        const twin = { ...shards, id: 'twin' };
        const shared = saveModeColumn({ ...board, columns: [shards, twin] }, twin, { name: 'Crystals' }, { options, requiredModeIds: [] });
        expect(shared.scoreboardModes!.columns.filter(entry => entry.column.name === 'Shards')).toHaveLength(4);
    });

    it('keeps one order for the whole table: rows reorder with expansions on, and keep their place when moved', () => {
        const coins: ScoreColumn = { ...shards, id: 'coins', name: 'Coins' };
        const sets: ScoreColumn = { ...shards, id: 'sets', name: 'Sets' };
        const harbor: ScoreColumn = { ...shards, id: 'harbor', name: 'Harbor' };
        const table: GameTemplate = {
            ...board, columns: [shards, coins, sets],
            scoreboardModes: { options, columns: [{ requiredModeIds: ['a'], column: harbor }] },
        };
        const ids = (template: GameTemplate, modes: string[]) => resolveScoreboardModes(template, modes).template.columns.map(column => column.id);
        expect(ids(table, ['a'])).toEqual(['shards', 'coins', 'sets', 'harbor']);

        // Drag the expansion row to the top while it is shown; the base order stays as it was.
        const rows = (...ids: string[]) => ids.map(id => ({ id, key: id }));
        const moved = moveShownRows(table, rows('harbor', 'shards', 'coins', 'sets'));
        expect(ids(moved, ['a'])).toEqual(['harbor', 'shards', 'coins', 'sets']);
        expect(ids(moved, [])).toEqual(['shards', 'coins', 'sets']);
        // Reordering only the base rows leaves the hidden expansion row in its place.
        const swapped = moveShownRows(moved, rows('sets', 'coins', 'shards'));
        expect(getRowOrder(swapped)).toEqual(['harbor', 'sets', 'coins', 'shards']);

        // Moving a base item into an expansion and back keeps its position.
        const assignment = { options, requiredModeIds: ['b'] };
        const out = saveModeColumn(table, coins, {}, assignment);
        expect(out.columns.map(column => column.id)).toEqual(['shards', 'sets']);
        const back = saveModeColumn(out, coins, {}, { options, requiredModeIds: [] });
        expect(back.columns.map(column => column.id)).toEqual(['shards', 'coins', 'sets']);

        const all = resolveAllRows(moved);
        expect(all.template.columns.map(column => column.id)).toEqual(['harbor', 'shards', 'coins', 'sets']);
        expect(all.sources.get('harbor')).toMatchObject({ requiredModeIds: ['a'], replaced: false });
    });

    it('shows a replacement right under the item it replaces in the All view, moving with it until renamed', () => {
        const coins: ScoreColumn = { ...shards, id: 'coins', name: 'Coins' };
        const sets: ScoreColumn = { ...shards, id: 'sets', name: 'Sets' };
        const harborShards = multiply(shards, 'shards-h', 2);
        const table: GameTemplate = {
            ...board, columns: [shards, coins, sets],
            scoreboardModes: { options, columns: [{ requiredModeIds: ['a'], column: harborShards }] },
        };
        const all = resolveAllRows(table);
        expect(all.template.columns.map(column => column.id)).toEqual(['shards', 'shards-h', 'coins', 'sets']);
        expect([...all.fixedRowIds]).toEqual(['shards-h']);

        // Dropping Sets just below the replacement puts it after the pair, in every view.
        const shown = ['shards', 'sets', 'shards-h', 'coins'].map(id => ({ id, key: all.orderKeys.get(id) ?? id }));
        const moved = moveShownRows(table, shown);
        expect(resolveAllRows(moved).template.columns.map(column => column.id)).toEqual(['shards', 'shards-h', 'sets', 'coins']);
        expect(resolveScoreboardModes(moved, ['a']).template.columns.map(column => column.id)).toEqual(['shards', 'sets', 'coins']);

        // Renamed, it is an added row with a place of its own.
        const renamed = { ...table, scoreboardModes: { options, columns: [{ requiredModeIds: ['a'], column: { ...harborShards, name: 'Harbor shards' } }] } };
        const separate = resolveAllRows(renamed);
        expect(separate.template.columns.map(column => column.id)).toEqual(['shards', 'coins', 'sets', 'shards-h']);
        expect(separate.fixedRowIds.size).toBe(0);
    });

    it('saves layouts no single rule decides and plays those items by direct point entry', () => {
        const simple = { ...board, scoreboardModes: { options, columns: [{ requiredModeIds: ['a'], column: table }] } };
        const twin = { ...shards, id: 'shards-twin' };
        const duplicated = saveModeColumn({ ...simple, columns: [shards, twin] }, { ...shards, id: 'new' }, {}, { options, requiredModeIds: ['b'] });
        expect(findAmbiguousReplacements(duplicated)).toEqual(['Shards']);
        expect(findAmbiguousReplacements(simple)).toEqual([]);
        // Both same-named base rows become one direct-entry row while an expansion replaces the name.
        const played = resolveScoreboardModes(duplicated, ['a']);
        expect(played.directInputs).toEqual(['Shards']);
        expect(played.template.columns.map(column => column.id)).toEqual(['shards~direct']);
        expect(resolveScoreboardModes(duplicated, []).template.columns.map(column => column.id)).toEqual(['shards', 'shards-twin']);

        const tie = saveModeColumn(simple, { ...table, id: 'other' }, {}, { options, requiredModeIds: ['a'] });
        expect(tie.scoreboardModes!.columns).toHaveLength(2);
        expect(resolveScoreboardModes(tie, ['a']).directInputs).toEqual(['Shards']);
    });

    it('renames and deletes an expansion together with its rows', () => {
        const renamed = saveModeOptions(board, options.map(option => option.id === 'a' ? { ...option, name: 'Harbor' } : option));
        expect(renamed.scoreboardModes!.options[0].name).toBe('Harbor');
        expect(renamed.scoreboardModes!.columns).toEqual(board.scoreboardModes!.columns);

        const removed = deleteModeOption(board, 'a');
        expect(removed.scoreboardModes!.options.map(option => option.id)).toEqual(['b', 'c', 'd']);
        expect(removed.columns).toEqual([shards]);
        expect(removed.scoreboardModes!.columns.some(entry => entry.requiredModeIds.includes('a'))).toBe(false);
        expect(removed.scoreboardModes!.columns).toHaveLength(4);
    });

    it('turns expansions on and off independently, and the base game turns them all off', () => {
        expect(toggleMode(options, ['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
        expect(toggleMode(options, ['a', 'c'], 'c')).toEqual(['a']);
        expect(toggleMode(options, ['a', 'c'], '')).toEqual([]);
    });

    it('treats expansions marked as base game as the base setup', () => {
        const marked = options.map(option => option.id === 'a' || option.id === 'b' ? { ...option, inBase: true } : option);
        const config = { ...board.scoreboardModes!, options: marked };
        expect(toggleMode(marked, ['c'], '')).toEqual(['a', 'b']);
        // A new play carries the last saved choice; with none (or none left), it starts from the base setup.
        expect(getStartModeIds(config, undefined)).toEqual(['a', 'b']);
        expect(getStartModeIds(config, ['c', 'gone'])).toEqual(['c']);
        expect(getStartModeIds(config, [])).toEqual([]);
        expect(getStartModeIds(config, ['gone'])).toEqual(['a', 'b']);
        expect(getStartModeIds(board.scoreboardModes, undefined)).toEqual([]);
        // Photos and screenshots name the expansions only when the play differs from the base setup.
        const markedBoard = { ...board, scoreboardModes: config };
        expect(getEnabledModeNames(markedBoard, ['b', 'a'])).toEqual([]);
        expect(getEnabledModeNames(markedBoard, ['a', 'c']).length).toBe(2);
        expect(isScoreboardModes(config)).toBe(true);
        expect(isScoreboardModes({ ...config, options: [{ id: 'x', name: 'X', inBase: 'yes' }] })).toBe(false);
        expect(isScoreboardModes(board.scoreboardModes)).toBe(true);
        expect(isScoreboardModes({ options, columns: [{ requiredModeIds: ['missing'], column: shards }] })).toBe(false);
    });

    it('accepts a multiplayer score patch only for an active input', () => {
        const patch = {
            actor: { role: 'player' as const, playerId: 'player' },
            targetPlayerId: 'player', colId: incompatible.id, scoreValue: { parts: [7] },
        };
        expect(applyScoreValuePatch(play, board, patch)).toEqual({ ok: false, reason: 'column_not_found' });
        const result = applyScoreValuePatch({ ...play, enabledModeIds: ['d'] }, board, patch);
        expect(result).toMatchObject({ ok: true, session: { players: [{ totalScore: 7, scores: { shards: { parts: [6] } } }] } });
    });

    it('keeps a selected expansion while it has no rows, so adding one back applies it again', () => {
        const empty: GameTemplate = { ...board, scoreboardModes: { options, columns: [] } };
        const kept = calculateScoreSession({ ...play, enabledModeIds: ['a'] }, empty);
        expect(kept.enabledModeIds).toEqual(['a']);
        expect(kept.players[0].totalScore).toBe(6);
        expect(calculateScoreSession(kept, board).players[0].totalScore).toBe(calculateScoreSession({ ...play, enabledModeIds: ['a'] }, board).players[0].totalScore);
        expect(calculateScoreSession({ ...play, enabledModeIds: ['removed'] }, empty).enabledModeIds).toEqual([]);
    });
    it('counts module items as items: every item once, a replacement through the item it replaces', () => {
        expect(getItemColumns(board).map(column => column.id)).toEqual(['shards', 'award-a', 'bonus-b', 'side-c']);
        expect(hasAnyItem({ columns: [], scoreboardModes: board.scoreboardModes })).toBe(true);
        expect(hasAnyItem({ columns: [], scoreboardModes: { options, columns: [] } })).toBe(false);
    });
});

describe('module expansion IDs', () => {
    it('reads typed IDs, validates stored ones and lists a play’s expansions in module order', async () => {
        const { parseBggIds, getEnabledExpansionBggIds } = await import('./scoreboardModes');
        expect(parseBggIds('12, 0034\n12 abc')).toEqual(['12', '34']);
        const withIds = { ...board, scoreboardModes: { ...board.scoreboardModes!, options: [
            { id: 'a', name: 'A', bggIds: ['100'] }, { id: 'b', name: 'B' }, { id: 'c', name: 'C', bggIds: ['300', '100'] }, { id: 'd', name: 'D' },
        ] } };
        expect(isScoreboardModes(withIds.scoreboardModes, withIds.columns)).toBe(true);
        expect(isScoreboardModes({ ...withIds.scoreboardModes, options: [{ id: 'a', name: 'A', bggIds: ['x'] }] }, withIds.columns)).toBe(false);
        expect(getEnabledExpansionBggIds(withIds, ['c', 'a', 'b'])).toEqual(['100', '300']);
        expect(getEnabledExpansionBggIds(withIds, [])).toEqual([]);
    });
});

describe('groups of alternative modules', () => {
    const options = [
        { id: 'bearA', name: 'Bear A', group: 'Bear' },
        { id: 'bearB', name: 'Bear B', group: 'Bear', inBase: true },
        { id: 'elkA', name: 'Elk A', group: 'Elk' },
        { id: 'elkB', name: 'Elk B', group: 'Elk' },
        { id: 'fox', name: 'Fox', group: 'Fox', groupOptional: true },
        { id: 'harbor', name: 'Harbor' },
    ];

    it('keeps one choice per group and fills the groups that need one', () => {
        expect(normalizeModeIds(options, ['bearB', 'bearA', 'harbor'])).toEqual(['bearA', 'harbor']);
        expect(getBaseModeIds(options)).toEqual(['bearB', 'elkA']);
        expect(getStartModeIds({ options, columns: [] }, ['harbor'])).toEqual(['bearB', 'elkA', 'harbor']);
        expect(getStartModeIds({ options, columns: [] })).toEqual(['bearB', 'elkA']);
    });

    it('replaces the other choice of a group when one is turned on', () => {
        expect(toggleMode(options, ['bearA', 'harbor'], 'bearB')).toEqual(['bearB', 'harbor']);
        expect(toggleMode(options, ['bearA', 'harbor'], 'harbor')).toEqual(['bearA']);
    });

    it('chooses within a group, leaving it empty only when it is optional', () => {
        expect(chooseGroupMode(options, ['bearA', 'elkA'], 'Elk', 'elkA', 'elkB')).toEqual(['bearA', 'elkB']);
        expect(chooseGroupMode(options, ['bearA', 'elkA'], 'Elk', 'elkA', '')).toEqual(['bearA', 'elkA']);
        expect(chooseGroupMode(options, ['bearA', 'fox'], 'Fox', 'fox', '')).toEqual(['bearA']);
    });

    const venues = [
        { id: 'bistro', name: 'Bistro', group: 'Venue', groupPick: 3, inBase: true },
        { id: 'festival', name: 'Festival', group: 'Venue', groupPick: 3, inBase: true },
        { id: 'banca', name: 'Banca', group: 'Venue', groupPick: 3 },
        { id: 'regioni', name: 'Regioni', group: 'Venue', groupPick: 3 },
        { id: 'orders', name: 'New orders' },
    ];

    it('lets a group use several members, filling base members first', () => {
        expect(getBaseModeIds(venues)).toEqual(['bistro', 'festival', 'banca']);
        expect(normalizeModeIds(venues, ['regioni', 'banca', 'festival', 'bistro'])).toEqual(['bistro', 'festival', 'banca']);
        expect(getStartModeIds({ options: venues, columns: [] }, ['orders', 'regioni'])).toEqual(['bistro', 'festival', 'regioni', 'orders']);
    });

    it('swaps one place of a several-member group and fills a free place', () => {
        expect(chooseGroupMode(venues, ['bistro', 'festival', 'banca'], 'Venue', 'festival', 'regioni')).toEqual(['bistro', 'banca', 'regioni']);
        expect(chooseGroupMode(venues, ['bistro', 'festival'], 'Venue', '', 'regioni')).toEqual(['bistro', 'festival', 'regioni']);
        expect(chooseGroupMode(venues, ['bistro', 'festival', 'banca'], 'Venue', 'festival', 'banca')).toEqual(['bistro', 'festival', 'banca']);
        expect(toggleMode(venues, ['bistro', 'festival', 'banca'], 'regioni')).toEqual(['festival', 'banca', 'regioni']);
        expect(toggleMode(venues, ['bistro', 'festival'], 'regioni')).toEqual(['bistro', 'festival', 'regioni']);
        expect(isScoreboardModes({ options: venues, columns: [] })).toBe(true);
        expect(isScoreboardModes({ options: [{ id: 'a', name: 'A', group: 'G', groupPick: 0 }], columns: [] })).toBe(false);
    });

    it('accepts groups in stored boards and rejects an empty group name', () => {
        expect(isScoreboardModes({ options, columns: [] })).toBe(true);
        expect(isScoreboardModes({ options: [{ id: 'a', name: 'A', group: '' }], columns: [] })).toBe(false);
    });
});
