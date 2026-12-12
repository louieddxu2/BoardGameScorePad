// @ts-nocheck
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

/**
 * A button that shows only an icon must say what it does (`aria-label` or `title`) and be large enough to tap.
 * Existing exceptions per file; the numbers may only go down.
 */
const UNNAMED: Record<string, number> = {
    'components/analysis/inspector/InspectorContainer.tsx': 1,
    'components/analysis/inspector/inspectors/ImageInspector.tsx': 1,
    'components/analysis/inspector/shared/InspectorCommon.tsx': 1,
    'components/dashboard/HistoryPhotoGridShareModal.tsx': 1,
    'components/dashboard/modals/CloudLibraryModal.tsx': 1,
    'components/dashboard/modals/CloudManagerModal.tsx': 1,
    'components/dashboard/modals/DataManagerModal.tsx': 1,
    'components/dashboard/modals/GameSetupModal.tsx': 5,
    'components/dashboard/modals/SearchTemplateOnlineModal.tsx': 1,
    'components/dashboard/modals/ShareTemplateModal.tsx': 1,
    'components/dashboard/modals/SyncDashboard.tsx': 1,
    'components/dashboard/parts/DashboardHeader.tsx': 2,
    'components/dashboard/parts/GameCard.tsx': 2,
    'components/dashboard/parts/HistoryCard.tsx': 1,
    'components/editor/GridPhase.tsx': 1,
    'components/editor/StructurePhase.tsx': 1,
    'components/editor/TemplateEditor.tsx': 3,
    'components/editor/TextureMapper.tsx': 1,
    'components/history/HistoryReviewView.tsx': 1,
    'components/history/modals/HistorySettingsModal.tsx': 1,
    'components/modals/InstallGuideModal.tsx': 1,
    'components/scanner/CameraView.tsx': 4,
    'components/scanner/PhotoScanner.tsx': 1,
    'components/scanner/ScanPreview.tsx': 1,
    'components/scanner/ScannerControls.tsx': 1,
    'components/session/modals/AddColumnModal.tsx': 1,
    'components/session/modals/ScreenshotModal.tsx': 1,
    'components/session/modals/SessionBackgroundModal.tsx': 1,
    'components/session/modals/SessionExitModal.tsx': 2,
    'components/session/parts/SessionHeader.tsx': 2,
    'components/shared/ColumnConfigEditor.tsx': 2,
    'components/shared/GameSettingsEditor.tsx': 1,
    'components/shared/LayoutEditor.tsx': 1,
    'components/shared/Toast.tsx': 1,
    'components/shared/column-editor/EditorTabAuto.tsx': 3,
    'components/shared/column-editor/EditorTabMapping.tsx': 1,
    'components/shared/column-editor/QuickActionsEditor.tsx': 1,
    'components/tools/MemoTool.tsx': 1,
    'features/ai-generator/components/AiPromptModal.tsx': 2,
    'features/ai-generator/components/AiSimplePromptModal.tsx': 2,
    'features/bgstats/components/BgStatsModal.tsx': 1,
    'features/bgstats/components/ImportStagingView.tsx': 1,
    'features/game-catalog/components/GameCatalogImportModal.tsx': 1,
    'features/game-selector/components/GameLaunchDashboard.tsx': 2,
};
const TOO_SMALL: Record<string, number> = {
    'components/analysis/inspector/inspectors/ImageInspector.tsx': 1,
    'components/analysis/inspector/shared/InspectorCommon.tsx': 1,
    'components/dashboard/modals/CloudLibraryModal.tsx': 1,
    'components/dashboard/modals/CloudManagerModal.tsx': 3,
    'components/dashboard/modals/DataManagerModal.tsx': 1,
    'components/dashboard/modals/GameSetupModal.tsx': 1,
    'components/dashboard/modals/SearchTemplateOnlineModal.tsx': 1,
    'components/dashboard/modals/ShareTemplateModal.tsx': 1,
    'components/dashboard/modals/cloud-library/ShareCatalogTab.tsx': 1,
    'components/dashboard/parts/DashboardHeader.tsx': 1,
    'components/dashboard/parts/GameCard.tsx': 5,
    'components/dashboard/parts/HistoryCard.tsx': 1,
    'components/dashboard/views/LibraryView.tsx': 2,
    'components/editor/GridPhase.tsx': 1,
    'components/editor/StructurePhase.tsx': 2,
    'components/history/modals/HistorySettingsModal.tsx': 1,
    'components/modals/InstallGuideModal.tsx': 1,
    'components/session/modals/AddColumnModal.tsx': 1,
    'components/session/modals/ScoreDisplayModal.tsx': 1,
    'components/session/modals/ShareMenu.tsx': 1,
    'components/session/parts/GridFooter.tsx': 1,
    'components/session/parts/PhotoLightbox.tsx': 1,
    'components/session/parts/PlayerEditor.tsx': 1,
    'components/session/parts/ScoreInfoPanel.tsx': 1,
    'components/session/parts/TotalsBar.tsx': 1,
    'components/shared/ColumnConfigEditor.tsx': 1,
    'components/shared/Toast.tsx': 1,
    'components/shared/column-editor/EditorTabAuto.tsx': 3,
    'components/shared/column-editor/EditorTabMapping.tsx': 2,
    'components/shared/column-editor/QuickActionsEditor.tsx': 2,
    'components/tools/CountdownTool.tsx': 1,
    'components/tools/MemoTool.tsx': 1,
    'features/ai-generator/components/AiPromptModal.tsx': 2,
    'features/ai-generator/components/AiSimplePromptModal.tsx': 2,
    'features/bgstats/components/BgStatsModal.tsx': 1,
    'features/bgstats/components/ImportStagingView.tsx': 1,
    'features/game-catalog/components/GameCatalogImportModal.tsx': 1,
    'features/game-rules/components/RuleCard.tsx': 1,
    'features/game-rules/components/RulesBrowser.tsx': 1,
    'features/game-selector/components/GameLaunchDashboard.tsx': 1,
};

/** The smallest side, in CSS pixels, of an icon button in this app's rows. */
const MIN_TAP_SIZE = 36;

const src = path.resolve(__dirname, '..');

const sourceFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return file.endsWith('.tsx') && !file.includes('.test.') ? [file] : [];
});

/** The icon's size when the children are icons alone; undefined when there is, or may be, text. */
const iconOnlySize = (children: readonly ts.Node[]) => {
    const sizes: number[] = [];
    const visit = (node: ts.Node): boolean => {
        if (ts.isJsxText(node)) return !node.text.trim();
        if (ts.isJsxExpression(node)) return !node.expression || visit(node.expression);
        if (ts.isParenthesizedExpression(node)) return visit(node.expression);
        if (ts.isConditionalExpression(node)) return visit(node.whenTrue) && visit(node.whenFalse);
        if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return visit(node.right);
        if (!ts.isJsxSelfClosingElement(node)) return node.kind === ts.SyntaxKind.NullKeyword;
        const size = node.getText().match(/\bsize=\{(\d+)\}/);
        if (size) sizes.push(Number(size[1]));
        return !!size;
    };
    return children.every(visit) && sizes.length ? Math.max(...sizes) : undefined;
};

/** The smaller side of an icon button as its classes give it; undefined when the layout decides it. */
const tapSize = (className: string, icon: number) => {
    const value = (...names: string[]) => {
        for (const name of names) {
            const match = className.match(new RegExp(`(?:^|[\\s"'\`])${name}-(?:\\[(\\d+)px\\]|(\\d+(?:\\.\\d+)?))(?=[\\s"'\`]|$)`));
            if (match) return match[1] ? Number(match[1]) : Number(match[2]) * 4;
        }
        return undefined;
    };
    if (/\b(absolute|fixed)\b[^"'`]*\binset-0\b|\b[wh]-full\b|\bflex-1\b|\baspect-|\bself-stretch\b/.test(className)) return undefined;
    const side = (fixed: string, axis: string) => Math.max(value(fixed, `min-${fixed}`) ?? 0, icon + 2 * (value(axis, 'p') ?? 0));
    return Math.min(side('w', 'px'), side('h', 'py'));
};

const checkButtons = (content: string) => {
    const found = { unnamed: 0, tooSmall: 0 };
    const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'button') {
            const { properties } = node.openingElement.attributes;
            const attribute = (name: string) => properties.find(item => ts.isJsxAttribute(item) && item.name.getText() === name)?.initializer?.getText();
            const icon = iconOnlySize(node.children);
            if (icon !== undefined) {
                if (!attribute('aria-label') && !attribute('title') && !attribute('aria-labelledby')) found.unnamed += 1;
                const size = tapSize(attribute('className') ?? '', icon);
                if (size !== undefined && size < MIN_TAP_SIZE) found.tooSmall += 1;
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile('file.tsx', content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return found;
};

describe('Icon buttons', () => {
    const files = sourceFiles(src).map(file => ({
        name: path.relative(src, file).replace(/\\/g, '/'), ...checkButtons(fs.readFileSync(file, 'utf8')),
    }));
    const counts = (key: 'unnamed' | 'tooSmall') => Object.fromEntries(files.filter(file => file[key]).map(file => [file.name, file[key]]));

    it('recognizes unnamed and small icon buttons', () => {
        expect(checkButtons('<button className="w-9 h-9" aria-label={t("close")}><X size={20} /></button>')).toEqual({ unnamed: 0, tooSmall: 0 });
        expect(checkButtons('<button className="p-2"><X size={20} /></button>')).toEqual({ unnamed: 1, tooSmall: 0 });
        expect(checkButtons('<button className="p-1" title="x">{on ? <X size={16} /> : <Y size={16} />}</button>')).toEqual({ unnamed: 0, tooSmall: 1 });
        expect(checkButtons('<button className="p-1"><X size={16} />{t("close")}</button>')).toEqual({ unnamed: 0, tooSmall: 0 });
        expect(checkButtons('<button className="w-full"><X size={16} /></button>')).toEqual({ unnamed: 1, tooSmall: 0 });
    });

    it('gives every icon-only button a name', () => {
        expect(counts('unnamed'), 'Add an aria-label; when a count went down, lower it in UNNAMED.').toEqual(UNNAMED);
    });

    it(`makes every icon-only button at least ${MIN_TAP_SIZE}px on its smaller side`, () => {
        expect(counts('tooSmall'), 'Enlarge the button (e.g. w-9 h-9); when a count went down, lower it in TOO_SMALL.').toEqual(TOO_SMALL);
    });
});
