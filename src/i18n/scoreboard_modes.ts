import { useTranslation } from './index';
import type { ScoreboardMode } from '../types';
import type { resolveScoreboardModes } from '../utils/scoreboardModes';

const messages = {
    'zh-TW': {
        modes: '擴充',
        original: '原版',
        select: '本局模式',
        applies: '下列擴充全部啟用時套用',
        create: '加入擴充',
        name: '擴充名稱',
        group: '互斥組名稱（選填）',
        groupHelp: '同組擴充只能選一個。',
        duplicateName: '已有同名擴充。',
        replace: '啟用時替換「{name}」',
        add: '啟用時新增一列',
        copyTitle: '要改回原項目名稱嗎？',
        copyMessage: '目前名稱是「{copy}」。改回「{name}」後，啟用擴充時會依同名規則套用。',
        restoreName: '改回原名',
        keepName: '保留副本名稱',
        added: '新增 · {modes}',
        replaced: '替換 · {modes}',
        conflict: '原版有多個「{name}」，擴充無法判斷要替換哪一個，遊玩時會改成直接填分數。把其中一個改名就能修正。',
        sameRule: '另一條規則也在相同擴充下設定「{name}」，遊玩時會改成直接填分數。改選其他擴充或刪掉其中一條就能修正。',
        saveFailed: '無法儲存計分項目。',
        modeChangeFailed: '無法切換本局模式。',
        direct: '規則衝突 · 直接輸入分數',
        directLabel: '直接填分數',
        duplicateLabel: '名稱重複',
        directNotice: '這個組合下「{name}」無法決定要用哪條規則，改為直接輸入分數。',
        notScored: '本局不計分',
        enabledForPlay: '已為本局啟用「{modes}」。',
        enabledReplacing: '已為本局啟用「{modes}」，並關閉同組的「{removed}」。',
        showAll: '全部',
        showAllHint: '顯示全部項目，可在這裡調整順序；要填分數請選擇擴充或原版。',
        edit: '編輯「{name}」',
        save: '儲存',
        cancel: '取消',
        delete: '刪除',
        deleteAsk: '「{name}」底下有 {count} 個項目。',
        keepHint: '保留的項目會拿掉這個擴充條件；只屬於這個擴充的項目會移回原版。',
        deleteKeepRows: '刪除擴充，保留項目',
        deleteWithRows: '連同項目一起刪除',
    },
    en: {
        modes: 'Expansions',
        original: 'Base',
        select: 'Play modes',
        applies: 'Use when all selected expansions are active',
        create: 'Add expansion',
        name: 'Expansion name',
        group: 'Exclusive group name (optional)',
        groupHelp: 'Only one expansion in each group can be active.',
        duplicateName: 'An expansion with that name already exists.',
        replace: 'Replaces “{name}” when active',
        add: 'Adds a row when active',
        copyTitle: 'Use the original item name?',
        copyMessage: 'This copy is named “{copy}”. Change it back to “{name}” to apply the matching-name rule when the expansion is active.',
        restoreName: 'Use original name',
        keepName: 'Keep copy name',
        added: 'Added · {modes}',
        replaced: 'Replaced · {modes}',
        conflict: 'The base game has more than one “{name}”, so expansions can’t tell which one to replace; in play, its points are entered directly. Rename one of them to fix this.',
        sameRule: 'Another rule also sets “{name}” for the same expansions; in play, its points are entered directly. Choose different expansions or delete one of the rules to fix this.',
        saveFailed: 'Could not save the score item.',
        modeChangeFailed: 'Could not switch play modes.',
        direct: 'Conflicting rules · enter points directly',
        directLabel: 'Enter points',
        duplicateLabel: 'Same name',
        directNotice: 'No single rule decides “{name}” in this combination, so enter its points directly.',
        notScored: 'Not scored in this play',
        enabledForPlay: 'Turned on “{modes}” for this play.',
        enabledReplacing: 'Turned on “{modes}” for this play and turned off “{removed}” in the same group.',
        showAll: 'All',
        showAllHint: 'Showing every item; you can reorder them here. To enter points, choose the base game or expansions.',
        edit: 'Edit “{name}”',
        save: 'Save',
        cancel: 'Cancel',
        delete: 'Delete',
        deleteAsk: '“{name}” has {count} items.',
        keepHint: 'Kept items drop this expansion as a condition; items that needed only this expansion return to the base game.',
        deleteKeepRows: 'Delete expansion, keep items',
        deleteWithRows: 'Delete with its items',
    },
};

export function useScoreboardModesTranslation() {
    const { language } = useTranslation();
    return (key: keyof typeof messages.en, params: Record<string, string> = {}) =>
        (messages[language] ?? messages['zh-TW'])[key].replace(/\{([^}]+)\}/g, (token, name: string) => params[name] ?? token);
}

export interface ModeColumnLabel {
    name: string;
    description: string;
    notScored?: string;
    /** A problem the user should notice (direct point entry, a duplicate name); shown in warning colour. */
    warning?: boolean;
}

export function getModeColumnLabels(
    result: ReturnType<typeof resolveScoreboardModes>,
    options: readonly ScoreboardMode[],
    t: ReturnType<typeof useScoreboardModesTranslation>,
): ReadonlyMap<string, ModeColumnLabel> | undefined {
    if (!result.sources.size) return undefined;
    return new Map([...result.sources].map(([id, source]): [string, ModeColumnLabel] => {
        const name = options.filter(option => source.requiredModeIds.includes(option.id)).map(option => option.name).join(' + ');
        if (source.direct) return [id, { name: t('directLabel'), description: t('direct'), warning: true }];
        return [id, {
            name,
            description: t(source.replaced ? 'replaced' : 'added', { modes: name }),
            notScored: source.column.isScoring ? undefined : t('notScored'),
        }];
    }));
}
