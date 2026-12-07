import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import LookupRateLabel from './LookupRateLabel';

it('says the rate in words, with its cap on a second line', () => {
    localStorage.setItem('app_language', 'zh-TW');
    render(<LanguageProvider><LookupRateLabel rate={{ per: 5, points: 1, max: 3 }} unit="元" /></LanguageProvider>);
    expect(screen.getByText('每 5元 1 分')).toBeInTheDocument();
    expect(screen.getByText('最多 3 分')).toBeInTheDocument();
});
