import { describe, expect, it } from 'vitest';
import type { ScoreboardModes } from '../types';
import { getStartModeIds } from '../utils/scoreboardModes';
import { inheritTemplatePreference, rememberModeIds } from './templatePreferences';

const modes: ScoreboardModes = {
    options: [{ id: 'a', name: 'A', inBase: true }, { id: 'b', name: 'B' }],
    columns: [],
};
const pref = (lastModeIds?: string[]) => ({ templateId: 't', lastModeIds });
const start = (...prefs: Parameters<typeof inheritTemplatePreference>) =>
    getStartModeIds(modes, inheritTemplatePreference(...prefs).lastModeIds);

describe('remembered module choices', () => {
    it('uses the defaults when an older version stored an empty list for a board without modules', () => {
        expect(start(pref([]))).toEqual(['a']);
        expect(start(undefined, pref([]))).toEqual(['a']);
        expect(start(pref([]), pref(['b']))).toEqual(['b']);
    });

    it('keeps every module off after the player turned them off', () => {
        const off = rememberModeIds(pref(['a']), true, undefined);
        expect(start(off)).toEqual([]);
        expect(start(off, pref(['b']))).toEqual([]);
        expect(start(undefined, off)).toEqual([]);
    });

    it('replaces the mark with the next choice and forgets both on a board without modules', () => {
        const off = rememberModeIds({ ...pref(), lastPlayerCount: 3 }, true, []);
        expect(rememberModeIds(off, true, ['b'])).toEqual({ templateId: 't', lastPlayerCount: 3, lastModeIds: ['b'] });
        expect(rememberModeIds(off, false, [])).toEqual({ templateId: 't', lastPlayerCount: 3 });
    });
});
