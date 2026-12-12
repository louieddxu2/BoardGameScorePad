// @ts-nocheck
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

/**
 * Text fields and bottom panels share one look, like the colour tokens do. These files still style their own
 * text fields; the numbers may only go down. New fields use the `field` class or `DraftField`.
 */
const OWN_STYLE_FIELDS: Record<string, number> = {
    'components/analysis/inspector/inspectors/ImageInspector.tsx': 1,
    'components/analysis/inspector/shared/InspectorCommon.tsx': 1,
    'components/dashboard/HistoryDateWheel.tsx': 1,
    'components/dashboard/modals/DataManagerModal.tsx': 1,
    'components/dashboard/modals/ShareTemplateModal.tsx': 1,
    'components/dashboard/parts/DashboardHeader.tsx': 1,
    'components/editor/ImportTemplateModal.tsx': 1,
    'components/editor/TemplateEditor.tsx': 1,
    'components/history/modals/HistorySettingsModal.tsx': 4,
    'components/session/modals/SessionExitModal.tsx': 1,
    'components/session/parts/PlayerEditor.tsx': 1,
    'components/session/parts/SessionHeader.tsx': 1,
    'components/shared/GameSettingsEditor.tsx': 1,
    'components/shared/GameSettingsModuleExpansions.tsx': 1,
    'components/shared/column-editor/EditorTabAuto.tsx': 1,
    'components/shared/column-editor/EditorTabMapping.tsx': 2,
    'components/shared/column-editor/QuickActionsEditor.tsx': 1,
    'components/tools/MemoTool.tsx': 1,
    'features/bgstats/components/ImportStagingView.tsx': 1,
    'features/game-catalog/components/GameCatalogImportModal.tsx': 1,
    'features/game-rules/components/RulesBrowser.tsx': 1,
    'features/game-selector/components/GameLaunchDashboard.tsx': 1,
    'features/official-boards/components/OfficialCatalogList.tsx': 1,
    'features/official-boards/components/OfficialPublishSection.tsx': 1,
};

const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'file', 'color', 'date', 'time', 'datetime-local', 'hidden']);
const src = path.resolve(__dirname, '..');

const sourceFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return file.endsWith('.tsx') && !file.includes('.test.') ? [file] : [];
});

/** How many text fields in a file do not carry the shared `field` class. */
const countOwnStyleFields = (content: string) => {
    let count = 0;
    const visit = (node: ts.Node) => {
        if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && ['input', 'textarea'].includes(node.tagName.getText())) {
            const attribute = (name: string) => node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText() === name)
                ?.initializer?.getText() ?? '';
            const isText = !NOT_TEXT.has(attribute('type').replace(/['"{}]/g, ''));
            if (isText && !/(^|[\s"'`{])field(?=[\s"'`])/.test(attribute('className'))) count += 1;
        }
        ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile('file.tsx', content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return count;
};

describe('Shared UI building blocks', () => {
    const files = sourceFiles(src).map(file => ({
        name: path.relative(src, file).replace(/\\/g, '/'), content: fs.readFileSync(file, 'utf8'),
    }));

    it('tells shared fields from fields with their own styling', () => {
        expect(countOwnStyleFields('<input className="field w-full" onChange={e => set(e)} />')).toBe(0);
        expect(countOwnStyleFields('<input className={`field text-sm ${extra}`} />')).toBe(0);
        expect(countOwnStyleFields('<input type="checkbox" className="m-1" />')).toBe(0);
        expect(countOwnStyleFields('<textarea className="rounded border" />')).toBe(1);
        expect(countOwnStyleFields('<input className="my-field" />')).toBe(1);
    });

    it('adds no text field with its own styling (use the `field` class or components/ui/DraftField)', () => {
        const found = Object.fromEntries(files.map(file => [file.name, countOwnStyleFields(file.content)]).filter(([, count]) => count));
        expect(found, 'Use `field` for new fields; when a count went down, lower it in OWN_STYLE_FIELDS.').toEqual(OWN_STYLE_FIELDS);
    });

    it('builds bottom panels only with components/ui/BottomPanel', () => {
        const own = files.filter(file => file.name !== 'components/ui/BottomPanel.tsx'
            && /["'`][^"'`]*\bfixed inset-0\b[^"'`]*\bitems-end\b/.test(file.content)).map(file => file.name);
        expect(own).toEqual([]);
    });
});
