import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import LookupRateLabel from './LookupRateLabel';

it('shows a rate as amount to points, and any other lookup as unit to points', () => {
    localStorage.setItem('app_language', 'zh-TW');
    render(<LanguageProvider>
        <LookupRateLabel rate={{ per: 5, points: 1 }} unit="元" />
        <LookupRateLabel unit="個" />
    </LanguageProvider>);
    expect(screen.getByText('5元 → 1分')).toBeInTheDocument();
    expect(screen.getByText('個 → 分')).toBeInTheDocument();
});
