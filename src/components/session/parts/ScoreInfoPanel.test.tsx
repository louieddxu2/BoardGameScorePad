import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LanguageContext, LanguageProvider } from '../../../i18n';
import { ScoreColumn } from '../../../types';
import ScoreInfoPanel from './ScoreInfoPanel';

const baseColumn: ScoreColumn = {
  id: 'score',
  name: 'Score',
  formula: 'a1',
  inputType: 'keypad',
  isScoring: true,
  rounding: 'none',
};

const columns: ScoreColumn[] = [
  baseColumn,
  { ...baseColumn, id: 'product', formula: 'a1×a2' },
  { ...baseColumn, id: 'parts', formula: 'a1+next' },
  {
    ...baseColumn,
    id: 'mapping',
    formula: 'f1(a1)',
    f1: [{ min: 0, max: 'next', score: 0 }],
  },
];

describe('ScoreInfoPanel sizing', () => {
  it.each(columns)('fills the sidebar through flex sizing for $id', (column) => {
    const { container } = render(
      <LanguageProvider>
        <ScoreInfoPanel column={column} value={{ value: 0, history: [] }} />
      </LanguageProvider>,
    );

    const panel = container.firstElementChild;

    expect(panel).toHaveClass('flex-1', 'min-h-0');
    expect(panel).not.toHaveClass('h-full');
  });
});

it('shows numeric calculation when the formula changes and lookup rules are retained', () => {
  const lookupColumn: ScoreColumn = {
    ...baseColumn,
    formula: 'f1(a1)',
    f1: [{ min: 2, max: 5, score: 9 }],
  };
  const { getByText, queryByText, rerender } = render(
    <ScoreInfoPanel column={lookupColumn} value={{ value: 4 }} />,
    {
      wrapper: ({ children }) => (
        <LanguageContext.Provider value={{ language: 'en', setLanguage: () => {} }}>
          {children}
        </LanguageContext.Provider>
      ),
    },
  );

  expect(getByText('2~5')).toBeInTheDocument();

  rerender(<ScoreInfoPanel column={{ ...lookupColumn, formula: 'a1' }} value={{ value: 4 }} />);

  expect(queryByText('2~5')).not.toBeInTheDocument();
  expect(getByText('Calculation')).toBeInTheDocument();
});
