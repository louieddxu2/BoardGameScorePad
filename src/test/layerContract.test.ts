// @ts-nocheck -- node modules have no types here, as in the other source scans
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAYERS, popupLayer } from '../utils/layers';

/**
 * Older code that sets its own high layer or renders on the page body. Remove an entry when the
 * code moves to the shared layers. New code takes its layer from `useModalBackHandler` or `LAYERS`.
 */
const HAND_SET_LAYERS: Record<string, number[]> = {
  'components/analysis/inspector/InspectorContainer.tsx': [100],
  'components/app/AppWorkspace.tsx': [9999, 10000, 10000],
  'components/dashboard/modals/GameSetupModal.tsx': [70, 70],
  'components/dashboard/views/SettingsView.tsx': [120],
  'components/editor/ImportTemplateModal.tsx': [90],
  'components/editor/TextureMapper.tsx': [80, 9999],
  'components/modals/IOSPwaGuide.tsx': [999999],
  'components/modals/InAppBrowserGuide.tsx': [999999],
  'components/modals/InstallGuideModal.tsx': [60],
  'components/scanner/Magnifier.tsx': [100],
  'components/scanner/PhotoScanner.tsx': [70],
  'components/scanner/ScanPreview.tsx': [70],
  'components/session/parts/PhotoLightbox.tsx': [100],
  'components/session/parts/SessionViewportDiagnostics.tsx': [10000],
  'components/shared/ColumnConfigEditor.tsx': [70],
  'components/shared/LayoutEditor.tsx': [100],
  'components/shared/UpwardSelectMenu.tsx': [60],
  'features/bgstats/components/BgStatsModal.tsx': [60, 60],
  'features/game-catalog/components/GameCatalogImportModal.tsx': [60, 60],
};
const PORTALS = [
  'components/analysis/inspector/InspectorContainer.tsx',
  'components/dashboard/HistoryDateFilterModal.tsx',
  'components/dashboard/views/SettingsView.tsx',
  'components/scanner/CameraView.tsx',
  'components/session/modals/PhotoGalleryModal.tsx',
  'components/session/modals/ScoreDisplayModal.tsx',
  'components/session/parts/ScoreboardModeBar.tsx',
  'components/session/parts/TexturedTotalCell.tsx',
  'components/shared/AppSelect.tsx',
  'components/tools/player-selector/PlayerSelectorModal.tsx',
  'components/ui/BottomPanel.tsx',
  'features/board-photo/BoardCamera.tsx',
  'features/board-photo/PhotoCorrector.tsx',
];

const HIGHEST_SCREEN_LAYER = 50;
/** `z-[N]`, `zIndex: N`, `zIndex={N}` and CSS `z-index: N` written as a number. */
const layersIn = (source: string): number[] => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  return [...code.matchAll(/\bz-\[(\d+)\]|\bz(?:Index|-index)['"]?\s*[:=]\s*\{?\s*['"]?(\d+)/g)]
    .map(match => Number(match[1] ?? match[2]))
    .filter(layer => layer > HIGHEST_SCREEN_LAYER)
    .sort((left, right) => left - right);
};

const root = resolve(__dirname, '..');
const sources = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(tsx?|css)$/.test(entry.name) && !entry.name.includes('.test.'))
  .map(entry => join(entry.parentPath, entry.name))
  .map(file => ({ file: relative(root, file).replaceAll('\\', '/'), text: readFileSync(file, 'utf8') }));

describe('Layer contract', () => {
  it('recognises each way of writing a layer, but not comments or low layers', () => {
    expect(layersIn('<a className="z-[61]" style={{ zIndex: 62 }} /><B zIndex={63} />')).toEqual([61, 62, 63]);
    expect(layersIn('.a { z-index: 64; }')).toEqual([64]);
    expect(layersIn('// z-[99]\n/* zIndex: 99 */ <a className="z-50 z-[45]" style={{ zIndex }} />')).toEqual([]);
  });

  it('allows no new hand-set high layer (use useModalBackHandler or LAYERS)', () => {
    const found = Object.fromEntries(sources.map(({ file, text }) => [file, layersIn(text)] as const).filter(([, layers]) => layers.length));
    expect(found).toEqual(HAND_SET_LAYERS);
  });

  it('allows no new portal without a decision about where it belongs', () => {
    expect(sources.filter(({ text }) => /\bcreatePortal\(/.test(text)).map(({ file }) => file).sort()).toEqual([...PORTALS].sort());
  });

  it('keeps questions above any stack of popups, and messages above questions', () => {
    expect([0, 1, 2, 3].map(popupLayer)).toEqual([101, 110, 120, 130]);
    expect(popupLayer(50)).toBeLessThan(LAYERS.confirm);
    expect(LAYERS.confirm).toBeLessThan(LAYERS.toast);
  });
});
