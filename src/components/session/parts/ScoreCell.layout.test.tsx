import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import type { Player, ScoreColumn } from '../../../types';
import * as scoring from '../../../utils/scoring';
import ScoreCell from './ScoreCell';

const column: ScoreColumn = {
  id: 'labels', name: 'Labels', formula: 'a1', inputType: 'clicker', isScoring: true,
  isMultiSelect: true, renderMode: 'label_only',
  contentLayout: { x: 0, y: 0, width: 100, height: 100 },
  visuals: { cellRect: { x: 0, y: 0, width: 100, height: 100 } },
  quickActions: [{ id: 'a', label: 'A\nB', value: 2, color: '#ff0000' }, { id: 'b', label: 'C', value: 3 }]
};
const player: Player = { id: 'p1', name: 'Alice', color: '#ff0000', totalScore: 5,
  scores: { labels: { parts: [2, 3], multiOptionIds: ['a', 'b'] } } };

describe('label-only score cell layout', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('reuses the selected options for measurement and rendering in both normal and textured cells', () => {
    const resolver = vi.spyOn(scoring, 'resolveSelectedOptions');
    for (const baseImage of [undefined, 'unused-texture']) {
      resolver.mockClear();
      const view = render(<LanguageProvider><ScoreCell player={player} playerIndex={0} column={column}
        allColumns={[column]} allPlayers={[player]} isActive={false} onClick={vi.fn()}
        baseImage={baseImage} skipTextureRendering /></LanguageProvider>);
      expect(['A', 'B', 'C'].map(label => view.getByText(label).textContent)).toEqual(['A', 'B', 'C']);
      expect(resolver).toHaveBeenCalledTimes(1);
      expect(view.getByText('A').style.color).toBe('rgb(255, 0, 0)');
      view.unmount();
    }
  });
});

describe('unit in the corner of a score cell', () => {
  afterEach(() => cleanup());

  const cellText = (changes: Partial<ScoreColumn>, value?: number, active = false) => {
    const item: ScoreColumn = { id: 'n', name: 'Tokens', formula: 'a1', inputType: 'keypad', isScoring: true, unit: 'pt', ...changes };
    const owner: Player = { ...player, scores: value === undefined ? {} : { n: { parts: [value] } } };
    return render(<LanguageProvider><ScoreCell player={owner} playerIndex={0} column={item}
      allColumns={[item]} allPlayers={[owner]} isActive={active} previewValue={active ? { value } : undefined}
      onClick={vi.fn()} /></LanguageProvider>).container.textContent;
  };

  it('shows only the unit when the amount is the score', () => {
    expect(cellText({}, 3)).toBe('3pt');
    expect(cellText({ formula: 'a1×c1', constants: { c1: 1 } }, 3)).toBe('3pt');
    expect(cellText({}, 3, true)).toBe('3pt');
    expect(cellText({})).toBe('');
    expect(cellText({ unit: undefined }, 3)).toBe('3');
  });

  it('keeps the entered amount next to the unit when a rule turns it into points', () => {
    expect(cellText({ formula: 'a1×c1', constants: { c1: 2 } }, 3)).toBe('63pt');
    expect(cellText({ formula: 'f1(a1)', f1: [{ min: 0, score: 3 }] }, 3)).toBe('33pt');
    expect(cellText({ rounding: 'floor' }, 2.5)).toBe('22.5pt');
  });
});
