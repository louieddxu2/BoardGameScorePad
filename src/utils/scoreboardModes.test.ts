import { describe, expect, it } from 'vitest';
import { saveModeColumn, saveModeOptions } from '../components/session/hooks/useScoreboardModeEditing';
import { applyScoreValuePatch } from '../features/multiplayer/scoreValuePatch';
import { loadSessionActivation } from '../hooks/sessionActivation';
import type { GameSession, GameTemplate, ScoreColumn } from '../types';
import { calculateScoreSession } from './sessionScoring';
import { findAmbiguousReplacements, getPlayableModeOptions, getItemColumns, hasAnyItem, getEnabledModeNames, getRowOrder, getStartModeIds, isScoreboardModes, resolveScoreboardModes, toggleMode, chooseGroupMode, getBaseModeIds, normalizeModeIds, moveShownRow, sortGroupsByItems } from './scoreboardModes';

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
        const moved = moveShownRow(table, rows('shards', 'coins', 'sets', 'harbor'), rows('harbor', 'shards', 'coins', 'sets'));
        expect(ids(moved, ['a'])).toEqual(['harbor', 'shards', 'coins', 'sets']);
        expect(ids(moved, [])).toEqual(['shards', 'coins', 'sets']);
        // Moving a base row leaves the hidden expansion row in its place.
        const swapped = moveShownRow(moved, rows('shards', 'coins', 'sets'), rows('coins', 'sets', 'shards'));
        expect(getRowOrder(swapped)).toEqual(['harbor', 'coins', 'sets', 'shards']);

        // Moving a base item into an expansion and back keeps its position.
        const assignment = { options, requiredModeIds: ['b'] };
        const out = saveModeColumn(table, coins, {}, assignment);
        expect(out.columns.map(column => column.id)).toEqual(['shards', 'sets']);
        const back = saveModeColumn(out, coins, {}, { options, requiredModeIds: [] });
        expect(back.columns.map(column => column.id)).toEqual(['shards', 'coins', 'sets']);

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

    it('removes only the deleted expansion’s requirement', () => {
        const renamed = saveModeOptions(board, options.map(option => option.id === 'a' ? { ...option, name: 'Harbor' } : option));
        expect(renamed.scoreboardModes!.options[0].name).toBe('Harbor');
        expect(renamed.scoreboardModes!.columns).toEqual(board.scoreboardModes!.columns);

        const removed = saveModeOptions(board, options.filter(option => option.id !== 'a'));
        expect(removed.scoreboardModes!.options.map(option => option.id)).toEqual(['b', 'c', 'd']);
        expect(removed.columns).toEqual([shards, { ...table, name: 'Shards (A)' }, extra]);
        expect(getRowOrder(removed)).toEqual(getRowOrder(board));
        expect(removed.scoreboardModes!.columns.find(entry => entry.column.id === 'award-ab')?.requiredModeIds).toEqual(['b']);
        const active = resolveScoreboardModes(removed, ['b']);
        expect(active.directInputs).toEqual([]);
        expect(active.template.columns.map(column => column.name)).toContain('Shards (A) 2');
        expect(removed.scoreboardModes!.columns.some(entry => entry.requiredModeIds.includes('a'))).toBe(false);
        expect(removed.scoreboardModes!.columns).toHaveLength(6);
    });

    it('keeps every row and its formula when all modules are removed', () => {
        const plain = saveModeOptions(board, []);
        expect(plain.scoreboardModes).toBeUndefined();
        expect(plain.columns.map(column => column.id)).toEqual(getRowOrder(board));
        expect(plain.columns.map(column => column.formula)).toEqual(
            [shards, ...board.scoreboardModes!.columns.map(entry => entry.column)].map(column => column.formula));
        expect(new Set(plain.columns.map(column => column.name)).size).toBe(plain.columns.length);
        expect(board.scoreboardModes!.columns[0].requiredModeIds).toEqual(['a']);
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
        { id: 'fox', name: 'Fox', group: 'Fox' },
        { id: 'harbor', name: 'Harbor' },
    ];

    it.each([true, false])('accepts legacy groupOptional=%s without forcing a choice', groupOptional => {
        const legacy = { options: [{ id: 'fox', name: 'Fox', group: 'Fox', groupOptional }], columns: [] };
        expect(isScoreboardModes(legacy)).toBe(true);
        expect(getStartModeIds(legacy)).toEqual([]);
        expect(getStartModeIds(legacy, ['fox'])).toEqual(['fox']);
    });

    it('limits each group without filling empty places', () => {
        expect(normalizeModeIds(options, ['bearB', 'bearA', 'harbor'])).toEqual(['bearA', 'harbor']);
        expect(getBaseModeIds(options)).toEqual(['bearB']);
        expect(getStartModeIds({ options, columns: [] }, ['harbor'])).toEqual(['harbor']);
        expect(getStartModeIds({ options, columns: [] })).toEqual(['bearB']);
    });

    it('replaces the other choice of a group when one is turned on', () => {
        expect(toggleMode(options, ['bearA', 'harbor'], 'bearB')).toEqual(['bearB', 'harbor']);
        expect(toggleMode(options, ['bearA', 'harbor'], 'harbor')).toEqual(['bearA']);
    });

    it('chooses within a group, allowing every group to be cleared', () => {
        expect(chooseGroupMode(options, ['bearA', 'elkA'], 'Elk', 'elkA', 'elkB')).toEqual(['bearA', 'elkB']);
        expect(chooseGroupMode(options, ['bearA', 'elkA'], 'Elk', 'elkA', '')).toEqual(['bearA']);
        expect(chooseGroupMode(options, ['bearA', 'fox'], 'Fox', 'fox', '')).toEqual(['bearA']);
    });

    const venues = [
        { id: 'bistro', name: 'Bistro', group: 'Venue', groupPick: 3, inBase: true },
        { id: 'festival', name: 'Festival', group: 'Venue', groupPick: 3, inBase: true },
        { id: 'banca', name: 'Banca', group: 'Venue', groupPick: 3 },
        { id: 'regioni', name: 'Regioni', group: 'Venue', groupPick: 3 },
        { id: 'orders', name: 'New orders' },
    ];

    it('lets a group use several members, keeping partial defaults and previous choices', () => {
        expect(getBaseModeIds(venues)).toEqual(['bistro', 'festival']);
        expect(getStartModeIds({ options: venues, columns: [] }, [])).toEqual([]);
        expect(chooseGroupMode(venues, ['festival', 'banca'], 'Venue', 'festival', '')).toEqual(['banca']);
        expect(normalizeModeIds(venues, ['regioni', 'banca', 'festival', 'bistro'])).toEqual(['banca', 'festival', 'bistro']);
        expect(getStartModeIds({ options: venues, columns: [] }, ['orders', 'regioni'])).toEqual(['regioni', 'orders']);
    });

    it('swaps one place of a several-member group and fills a free place', () => {
        expect(chooseGroupMode(venues, ['bistro', 'festival', 'banca'], 'Venue', 'festival', 'regioni')).toEqual(['bistro', 'regioni', 'banca']);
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

describe('a group shown as one run of rows', () => {
    const venue = (id: string) => ({ id, name: id, group: 'Venue', groupPick: 2 });
    const row = (id: string): ScoreColumn => ({ ...shards, id: `${id}-row`, name: `${id} row` });
    const building: ScoreColumn = { ...shards, id: 'building', name: 'Building' };
    const fruit: ScoreColumn = { ...shards, id: 'fruit', name: 'Fruit' };
    const venues = ['bistro', 'festival', 'banca', 'vigneto'];
    const table: GameTemplate = {
        ...board, columns: [building, fruit],
        scoreboardModes: {
            options: [...venues.map(venue), { id: 'orders', name: 'Orders' }],
            columns: [...venues.map(id => ({ requiredModeIds: [id], column: row(id) })),
                { requiredModeIds: ['orders'], column: { ...shards, id: 'orders-row', name: 'Orders row' } }],
            order: [...venues.map(id => `${id}-row`), 'building', 'fruit', 'orders-row'],
        },
    };
    const shown = (template: GameTemplate, ids: string[]) => resolveScoreboardModes(template, ids).template.columns.map(column => column.id);
    const keys = (template: GameTemplate, ids: string[]) => resolveScoreboardModes(template, ids).template.columns.map(column => ({ id: column.id, key: column.id }));
    const rows = (...ids: string[]) => ids.map(id => ({ id, key: id }));

    it('puts a new choice in the place it replaces, and shows the rows in that order', () => {
        const ids = chooseGroupMode(table.scoreboardModes!.options, ['bistro', 'festival'], 'Venue', 'bistro', 'vigneto');
        expect(ids).toEqual(['vigneto', 'festival']);
        expect(shown(table, ids)).toEqual(['vigneto-row', 'festival-row', 'building', 'fruit']);
        // Remembered choices start a new play in the order of the rows.
        expect(getStartModeIds(table.scoreboardModes, ids)).toEqual(['festival', 'vigneto']);
    });

    it('keeps board order when the group rows are not one run', () => {
        const split = { ...table, scoreboardModes: { ...table.scoreboardModes!, order: ['bistro-row', 'building', 'festival-row', 'banca-row', 'vigneto-row', 'fruit', 'orders-row'] } };
        expect(shown(split, ['vigneto', 'bistro'])).toEqual(['bistro-row', 'building', 'vigneto-row', 'fruit']);
    });

    it('moves only the dragged row, as seen, leaving hidden rows in place', () => {
        const ids = ['vigneto', 'festival'];
        const top = moveShownRow(table, keys(table, ids), rows('building', 'vigneto-row', 'festival-row', 'fruit'));
        expect(getRowOrder(top)).toEqual(['building', 'bistro-row', 'vigneto-row', 'banca-row', 'festival-row', 'fruit', 'orders-row']);
        expect(shown(top, ids)).toEqual(['building', 'vigneto-row', 'festival-row', 'fruit']);

        const between = moveShownRow(table, keys(table, ids), rows('vigneto-row', 'building', 'festival-row', 'fruit'));
        expect(shown(between, ids)).toEqual(['vigneto-row', 'building', 'festival-row', 'fruit']);
    });

    it('lets a drag inside the run change the play order too', () => {
        const ids = ['vigneto', 'festival'];
        const moved = moveShownRow(table, keys(table, ids), rows('festival-row', 'vigneto-row', 'building', 'fruit'));
        const next = sortGroupsByItems(moved.scoreboardModes, ids);
        expect(next).toEqual(['festival', 'vigneto']);
        expect(shown(moved, next)).toEqual(['festival-row', 'vigneto-row', 'building', 'fruit']);
        expect(moveShownRow(table, keys(table, ids), keys(table, ids))).toBe(table);
    });
});

describe('a group member without items', () => {
    const river: ScoreColumn = { ...shards, id: 'river', name: 'River' };
    const sides: GameTemplate = {
        ...board, columns: [river],
        scoreboardModes: {
            options: [
                { id: 'side-a', name: 'Side A', group: 'Board', inBase: true },
                { id: 'side-b', name: 'Side B', group: 'Board' },
                { id: 'side-c', name: 'Side C', group: 'Board' },
                { id: 'unused', name: 'Unused' },
                { id: 'lone', name: 'Lone', group: 'Empty group' },
            ],
            columns: [
                { requiredModeIds: ['side-b'], column: { ...river, id: 'river-b', formula: 'a1×c1', constants: { c1: 5 } } },
                { requiredModeIds: ['side-c'], column: { ...shards, id: 'spirit', name: 'Spirit' } },
            ],
        },
    };

    it('is a choice of its group and shows as chosen, while modules that change nothing stay hidden', () => {
        expect(getPlayableModeOptions(sides.scoreboardModes).map(option => option.id)).toEqual(['side-a', 'side-b', 'side-c']);
        const start = getStartModeIds(sides.scoreboardModes);
        const result = resolveScoreboardModes(sides, start);
        expect(result.enabled).toEqual(['side-a']);
        expect(result.template.columns.map(column => column.id)).toEqual(['river']);
        expect(getEnabledModeNames(sides, ['side-c'])).toEqual(['Side C']);
    });

    it('starts a play when the last one left its group unchosen, but keeps another choice', () => {
        expect(getStartModeIds(sides.scoreboardModes, [])).toEqual(['side-a']);
        expect(getStartModeIds(sides.scoreboardModes, ['side-c'])).toEqual(['side-c']);
        const defaultB = { ...sides.scoreboardModes!, options: sides.scoreboardModes!.options.map(({ inBase: _base, ...option }) =>
            option.id === 'side-b' ? { ...option, inBase: true } : option) };
        expect(getStartModeIds(defaultB, [])).toEqual([]);
    });
});
