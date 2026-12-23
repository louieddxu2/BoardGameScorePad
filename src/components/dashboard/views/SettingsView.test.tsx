import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsView } from './SettingsView';
import { LanguageContext, LanguageProvider } from '../../../i18n';
import { setCloudDataEnabled } from '../../../features/cloud-data/cloudDataPreference';
import { useMobileZoom } from '../../../hooks/useMobileZoom';
import { BackupError } from '../../../services/offlineBackup/errors';
import { BackupInProgressError, withBackupAccess } from '../../../services/backupAccess';
import type { OfflineBackupResult } from '../../../services/offlineBackup/import';

const mocks = vi.hoisted(() => ({ confirm: vi.fn(), exportData: vi.fn(), importData: vi.fn(), readData: vi.fn(), deviceRecords: vi.fn(),
  openCloud: vi.fn(), openBgStats: vi.fn(), openCatalog: vi.fn(), selectTheme: vi.fn(), busy: vi.fn() }));
vi.mock('../../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: mocks.confirm }) }));
vi.mock('../../../services/offlineBackup/export', () => ({ exportOfflineBackup: mocks.exportData }));
vi.mock('../../../services/offlineBackup/import', () => ({ applyOfflineBackup: mocks.importData }));
vi.mock('../../../services/offlineBackup/validate', () => ({ validateOfflineBackup: mocks.readData }));
vi.mock('../../../services/offlineBackup/preview', () => ({
  previewBackupRecords: () => ({ total: 12, recent: [
    { name: 'Carcassonne', endTime: new Date(2026, 9, 28, 20).getTime() },
    { name: 'Splendor', endTime: new Date(2026, 9, 27, 20).getTime() },
  ] }),
  previewDeviceRecords: mocks.deviceRecords,
  deviceHasNewerRecords: (backup: { recent: { endTime: number }[] }, device: { recent: { endTime: number }[] }) =>
    !!device.recent[0] && (!backup.recent[0] || device.recent[0].endTime > backup.recent[0].endTime),
}));
const backup = { createdAt: new Date(2026, 9, 28, 21, 30).getTime(), issues: [] };
beforeEach(() => {
  mocks.readData.mockResolvedValue(backup);
  mocks.deviceRecords.mockResolvedValue({ total: 0, recent: [] });
});
afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const renderSettings = (busy = vi.fn(), language: 'en' | 'zh-TW' = 'en', isCloudConnected = false) => render(<LanguageContext.Provider value={{ language, setLanguage: vi.fn() }}>
  <SettingsView themeMode="sage" onSelectTheme={vi.fn()} onBusyChange={busy}
    zoomLevel={1} onZoomChange={vi.fn()} isCloudConnected={isCloudConnected} isCloudSyncing={false} onOpenCloud={mocks.openCloud}
    onOpenBgStats={mocks.openBgStats} onOpenGameCatalogImport={mocks.openCatalog} />
</LanguageContext.Provider>);

function SettingsWithLivePreferences() {
  const { zoomLevel, setZoomLevel } = useMobileZoom();
  return <SettingsView themeMode="sage" onSelectTheme={mocks.selectTheme} onBusyChange={mocks.busy}
    zoomLevel={zoomLevel} onZoomChange={setZoomLevel} isCloudConnected={false} isCloudSyncing={false} onOpenCloud={mocks.openCloud}
    onOpenBgStats={mocks.openBgStats} onOpenGameCatalogImport={mocks.openCatalog} />;
}

it('shows the cloud opt-in in both languages, rules only in Traditional Chinese, and remembers the checkbox on this device', () => {
  const view = renderSettings(undefined, 'zh-TW');
  const name = '連結雲端資料庫(尚未完善暫時供手動啟用，未來會預設開啟)：';
  const checkbox = screen.getByRole('checkbox', { name });
  expect(checkbox).not.toBeChecked();
  expect(screen.getByText('啟用後App會在需要時連結雲端資料庫取得資料，此功能不會傳遞你的資料出去。')).toBeVisible();
  expect(screen.getByText('下載雲端有的遊戲目錄與內建計分板(如果有的話)。')).toBeVisible();
  expect(screen.getByText('自動查詢《玩錯的桌遊規則》網站裡記錄的規則。')).toBeVisible();

  try {
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(mocks.openCloud).not.toHaveBeenCalled();
    view.unmount();

    const english = renderSettings();
    expect(screen.getByRole('checkbox', { name: /^Connect to the cloud database/ })).toBeChecked();
    expect(screen.queryByText(/rules site/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /BGG \/ GeekGroup game data/ })).toBeVisible();
    english.unmount();

    renderSettings(undefined, 'zh-TW');
    const savedCheckbox = screen.getByRole('checkbox', { name });
    expect(savedCheckbox).toBeChecked();
    fireEvent.click(savedCheckbox);
    expect(savedCheckbox).not.toBeChecked();
  } finally {
    act(() => setCloudDataEnabled(false));
  }
});

it('uses the existing zoom and language owners and opens cloud management only when requested', () => {
  const oldLanguage = localStorage.getItem('app_language');
  const oldZoom = localStorage.getItem('app_zoom_level');
  const oldFont = document.documentElement.style.fontSize;
  const oldFactor = document.documentElement.style.getPropertyValue('--app-zoom-level');
  const oldLang = document.documentElement.lang;
  localStorage.setItem('app_language', 'en');
  localStorage.setItem('app_zoom_level', '1.15');
  const swipeStart = vi.fn();
  const view = render(<LanguageProvider><div onTouchStart={swipeStart}><SettingsWithLivePreferences /></div></LanguageProvider>);
  try {
    const slider = screen.getByRole('slider', { name: 'Interface size' });
    expect(slider).toHaveValue('115');
    expect(screen.getByText('115%')).toBeInTheDocument();
    fireEvent.touchStart(slider, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(slider, { touches: [] });
    expect(swipeStart).not.toHaveBeenCalled();
    fireEvent.change(slider, { target: { value: '125' } });
    expect(screen.getByText('125%')).toBeInTheDocument();
    expect(localStorage.getItem('app_zoom_level')).toBe('1.25');
    expect(document.documentElement.style.fontSize).toBe('20px');
    fireEvent.click(screen.getByRole('button', { name: 'Reset to 100%' }));
    expect(slider).toHaveValue('100');
    expect(localStorage.getItem('app_zoom_level')).toBe('1');
    expect(screen.queryByRole('button', { name: 'Reset to 100%' })).toBeNull();
    expect(mocks.openCloud).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Cloud backup/ }));
    expect(mocks.openCloud).toHaveBeenCalledTimes(1);
    expect(mocks.openCatalog).not.toHaveBeenCalled();
    expect(mocks.openBgStats).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /BGG \/ GeekGroup game data/ }));
    expect(mocks.openCatalog).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /BG Stats import \/ export/ }));
    expect(mocks.openBgStats).toHaveBeenCalledTimes(1);
    const themes = screen.getByRole('radiogroup', { name: 'Appearance' });
    expect(within(themes).getByRole('radio', { name: 'Sage' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(themes).getByRole('radio', { name: 'Sage' }));
    expect(mocks.selectTheme).not.toHaveBeenCalled();
    fireEvent.click(within(themes).getByRole('radio', { name: 'Warm paper' }));
    expect(mocks.selectTheme).toHaveBeenCalledWith('light');
    fireEvent.click(screen.getByRole('radio', { name: '繁體中文' }));
    expect(localStorage.getItem('app_language')).toBe('zh-TW');
    expect(within(screen.getByRole('radiogroup', { name: '語言' })).getByRole('radio', { name: '繁體中文' }))
      .toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: /雲端備份/ })).toBeInTheDocument();
  } finally {
    view.unmount();
    for (const [key, previous] of [['app_language', oldLanguage], ['app_zoom_level', oldZoom]]) {
      if (previous === null) localStorage.removeItem(key!);
      else localStorage.setItem(key!, previous!);
    }
    document.documentElement.style.fontSize = oldFont;
    if (oldFactor) document.documentElement.style.setProperty('--app-zoom-level', oldFactor);
    else document.documentElement.style.removeProperty('--app-zoom-level');
    document.documentElement.lang = oldLang;
  }
});

it.each([true, false])('reloads after the completion notice closes with result %s', async result => {
  let finishImport!: (result: OfflineBackupResult) => void;
  let acknowledge!: (value: boolean) => void;
  mocks.confirm.mockResolvedValueOnce(true).mockImplementationOnce(() => new Promise<boolean>(resolve => { acknowledge = resolve; }));
  mocks.importData.mockImplementationOnce(() => new Promise<OfflineBackupResult>(resolve => { finishImport = resolve; }));
  const reload = vi.fn();
  vi.stubGlobal('window', new Proxy(window, { get(target, property) {
    return property === 'location' ? { reload } : Reflect.get(target, property, target);
  } }));
  const busy = vi.fn();
  renderSettings(busy, 'en', true);
  fireEvent.change(screen.getByLabelText('Restore from backup'), {
    target: { files: [new File(['zip'], 'backup.zip', { type: 'application/zip' })] },
  });
  await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(1));
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('dialog', { name: 'Validating and importing' })).toBeInTheDocument();
  expect(reload).not.toHaveBeenCalled();
  await act(async () => { finishImport({ issues: [] }); });
  expect(mocks.confirm).toHaveBeenLastCalledWith({
    title: 'Import complete', message: 'All data imported. Closing this message reloads the page and applies settings.',
    confirmText: 'Confirm', hideCancel: true,
  });
  expect(screen.queryByRole('dialog', { name: 'Validating and importing' })).not.toBeInTheDocument();
  expect(busy).toHaveBeenLastCalledWith(true);
  expect(reload).not.toHaveBeenCalled();
  expect(await screen.findByText(/^All data imported/)).toHaveAttribute('role', 'status');
  const drive = vi.fn(async () => {});
  await expect(withBackupAccess('drive', drive)).rejects.toBeInstanceOf(BackupInProgressError);
  await act(async () => { acknowledge(result); });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(mocks.openCloud).not.toHaveBeenCalled();
  expect(drive).not.toHaveBeenCalled();
});

it('shows damage details for the current import and clears them when settings is reopened', async () => {
  const result: OfflineBackupResult = {
    issues: [1, 2, 3, 4].map(index => ({ path: `_History/game/photo-${index}.jpg`, reason: 'missing' })),
  };
  mocks.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  mocks.importData.mockResolvedValueOnce(result);
  vi.stubGlobal('window', new Proxy(window, { get(target, property) {
    return property === 'location' ? { reload: vi.fn() } : Reflect.get(target, property, target);
  } }));
  const view = renderSettings();
  expect(screen.queryByText(/This import: missing or damaged items/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Restore from backup'), { target: { files: [new File(['zip'], 'backup.zip')] } });
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(2));
  expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'Usable data imported', message: expect.stringContaining('_History/game/photo-4.jpg — Missing'),
  }));
  expect(screen.getByText(/^Usable data imported\./)).toHaveAttribute('role', 'status');
  expect(screen.getByText('This import: missing or damaged items (4)')).toBeInTheDocument();
  view.unmount();
  renderSettings();
  expect(screen.queryByText(/This import: missing or damaged items/)).not.toBeInTheDocument();
});

it('rejects ZIP actions while Drive is busy, even without the cloud activity indicator', async () => {
  await withBackupAccess('drive', async () => {
    renderSettings(undefined, 'en', true);
    fireEvent.click(screen.getByRole('button', { name: 'Export backup' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A backup or restore is in progress.');
    fireEvent.change(screen.getByLabelText('Restore from backup'), {
      target: { files: [new File(['zip'], 'backup.zip')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('A backup or restore is in progress.');
  });
  expect(mocks.exportData).not.toHaveBeenCalled();
  expect(mocks.readData).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it('previews the chosen backup before replacing data and rejects invalid files before asking', async () => {
  mocks.confirm.mockResolvedValueOnce(false);
  renderSettings();
  const file = new File(['invalid'], 'backup.zip', { type: 'application/zip' });
  const input = screen.getByLabelText('Restore from backup');
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({
    isDangerous: true, confirmText: 'Replace and import',
    message: expect.stringContaining('Built-in scoreboards are preserved'),
  }));
  expect(mocks.confirm.mock.calls[0][0].message).toContain([
    'File: backup.zip', 'Backed up: 2026-10-28 21:30', '',
    'Latest records in this backup (12 total):', '・2026-10-28 Carcassonne', '・2026-10-27 Splendor', '',
    'Latest record on this device (0 total):', '・No game records',
  ].join('\n'));
  expect(mocks.importData).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /Restore from backup/ }))
    .toHaveAccessibleDescription('Replaces all data on this device');
  expect(mocks.confirm.mock.calls[0][0].message).not.toContain('newer than this backup');
  mocks.confirm.mockResolvedValueOnce(false);
  mocks.deviceRecords.mockResolvedValueOnce({ total: 13, recent: [{ name: 'Azul', endTime: new Date(2026, 9, 30).getTime() }] });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(2));
  expect(mocks.confirm.mock.calls[1][0].message).toMatch(
    /^⚠ This device has records newer than this backup\. They will be lost\.\n\nFile: backup\.zip/);
  expect(mocks.importData).not.toHaveBeenCalled();
  mocks.readData.mockRejectedValueOnce(new BackupError('invalid', 'table: history'));
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByRole('alert');
  expect(mocks.readData).toHaveBeenLastCalledWith(file, expect.any(Function));
  expect(mocks.importData).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Existing data has not been replaced');
  expect(screen.getByRole('alert')).toHaveTextContent('Check location: table: history');
  expect(mocks.confirm).toHaveBeenCalledTimes(2);
});

it('locks the controls during export and downloads a ZIP with the backup filename', async () => {
  let finish!: (blob: Blob) => void;
  mocks.exportData.mockImplementation((_progress, onMissing) => {
    onMissing(['old-background']);
    return new Promise<Blob>(resolve => { finish = resolve; });
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const createUrl = vi.fn(() => 'blob:backup');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  const busy = vi.fn();
  localStorage.removeItem('settings_last_export_at');
  renderSettings(busy);
  expect(screen.getByText('No backup exported on this device yet')).toBeInTheDocument();
  const exportButton = screen.getByRole('button', { name: /Export backup/ });
  fireEvent.click(exportButton);
  const progress = screen.getByRole('dialog', { name: 'Exporting' });
  expect(progress.parentElement).toBe(document.body);
  expect(document.activeElement).toBe(progress);
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  expect(progress.dispatchEvent(tab)).toBe(false);
  expect(exportButton).toBeDisabled();
  expect(screen.getByRole('button', { name: /Restore from backup/ })).toBeDisabled();
  expect(screen.getByRole('slider', { name: 'Interface size' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'English' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Sage' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Cloud backup/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /BGG \/ GeekGroup game data/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /BG Stats import \/ export/ })).toBeDisabled();
  expect(busy).toHaveBeenLastCalledWith(true);
  const blob = new Blob(['zip'], { type: 'application/zip' });
  await act(async () => { finish(blob); });
  expect(createUrl).toHaveBeenCalledWith(blob);
  const anchor = click.mock.instances[0] as HTMLAnchorElement;
  expect(anchor.download).toMatch(/^BoardGameScorePad-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(anchor.href).toBe('blob:backup');
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(exportButton).not.toBeDisabled();
  expect(screen.getByText(/^Readable local data exported/)).toHaveTextContent('Missing or damaged items and image references were recorded');
  expect(screen.getByText(/^Last export: \d{4}-\d{2}-\d{2}$/)).toBeInTheDocument();
  expect(localStorage.getItem('settings_last_export_at')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  localStorage.removeItem('settings_last_export_at');
});

it('shows release status and notes in the reader language with earlier updates collapsed', async () => {
  const { RELEASE_NOTES } = await import('../../../data/releaseNotes');
  const view = renderSettings();
  const [latest, previous] = RELEASE_NOTES;
  expect(screen.getByRole('heading', { name: 'About' })).toBeInTheDocument();
  expect(screen.getByText(latest.date ? 'Latest update' : 'Upcoming update')).toBeInTheDocument();
  if (latest.date) expect(screen.getByText(latest.date)).toBeInTheDocument();
  else expect(screen.queryByText('Latest update')).not.toBeInTheDocument();
  const visibleNote = latest.items.find(item => item.en);
  expect(screen.getByText(visibleNote!.en!)).toBeVisible();
  expect(screen.queryByText(latest.items[0].zh)).toBeNull();
  expect(screen.queryByText(/cloud built-in scoreboard|rule mistakes site/i)).not.toBeInTheDocument();
  const earlier = screen.getByText('Earlier updates').closest('details')!;
  expect(earlier).not.toHaveAttribute('open');
  const previousEnglishNote = previous.items.find(item => item.en);
  expect(earlier).toHaveTextContent(previousEnglishNote!.en!);
  const september = earlier.querySelector('section[aria-label="2026-09-30"]')!;
  expect(september).toHaveTextContent('Quick start lists up to five recent games.');
  expect(september).not.toHaveTextContent('Sweet Lands');
  expect(september).not.toHaveTextContent('甜蜜國度');
  expect(september.querySelectorAll('li:empty')).toHaveLength(0);
  const october = earlier.querySelector('section[aria-label="2026-10-02"]')!;
  expect(october).not.toHaveTextContent('Sweet Lands');
  view.unmount();
  renderSettings(undefined, 'zh-TW');
  expect(screen.getByText(latest.items[0].zh)).toBeVisible();
  expect(screen.getByText('內建計分板新增甜蜜國度。')).toBeInTheDocument();
});

it('shows the installed service worker revision next to the About heading', async () => {
  vi.stubGlobal('caches', { keys: vi.fn().mockResolvedValue(['other-cache', 'boardgame-scorepad-cache-2026-10-31-02']) });
  renderSettings();
  expect(await screen.findByText('Version 2026-10-31-02')).toBeInTheDocument();
});

it('keeps release notes newest first with nonempty available translations', async () => {
  const { RELEASE_NOTES } = await import('../../../data/releaseNotes');
  expect(RELEASE_NOTES.slice(1).every(note => !!note.date)).toBe(true);
  const dates = RELEASE_NOTES.flatMap(note => note.date ? [note.date] : []);
  for (const date of dates) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(new Set(dates).size).toBe(dates.length);
  expect([...dates].sort().reverse()).toEqual(dates);
  for (const note of RELEASE_NOTES) {
    expect(note.items.length).toBeGreaterThan(0);
    for (const item of note.items) {
      expect(item.zh.trim()).toBeTruthy();
      if (item.en !== undefined) expect(item.en.trim()).toBeTruthy();
    }
  }
});
