import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageContext, type Language } from '../../../i18n';
import { setCloudDataEnabled } from '../../cloud-data/cloudDataPreference';
import { useSessionRules } from './useSessionRules';

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: (_query: () => unknown, [id]: [string?]) => id ? { ruleGameId: 'g', publishedRuleCount: 3, ruleVersion: 'v' } : null,
}));

const Entry = () => <>{useSessionRules('13').entry}</>;
const inLanguage = (language: Language) => <LanguageContext.Provider value={{ language, setLanguage: vi.fn() }}><Entry /></LanguageContext.Provider>;

afterEach(() => setCloudDataEnabled(false));

it('shows the rules entry only in Traditional Chinese, even with cloud data on', () => {
  setCloudDataEnabled(true);
  const { rerender } = render(inLanguage('zh-TW'));
  expect(screen.getByRole('button')).toBeVisible();
  rerender(inLanguage('en'));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
