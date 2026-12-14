import { useTranslation } from './index';
import type { ScoreboardMode } from '../types';
import type { resolveScoreboardModes } from '../utils/scoreboardModes';

const messages = {
    'zh-TW': {
        modes: '模組',
        original: '預設',
        select: '本局模組',
        create: '新增模組',
        newModeName: '新模組 {n}',
        name: '模組名稱',
        duplicateName: '已有同名模組。',
        duplicateGroup: '已有同名分組。',
        replace: '開啟{modes}時，取代始終顯示的「{name}」。',
        replaceAll: '{modes}都開啟時，才取代始終顯示的「{name}」。',
        add: '開啟{modes}時，新增這個項目。',
        addAll: '{modes}都開啟時，才新增這個項目。',
        base: '每一局都會出現。',
        quote: '「{name}」',
        listSep: '、',
        playedWith: '+ {names}',
        listLast: '、',
        baseReplaced: '每一局都會出現；開啟取代它的模組時，改用模組的版本。',
        copyTitle: '要改回原項目名稱嗎？',
        copyMessage: '目前名稱是「{copy}」。改回「{name}」後，啟用模組時會依同名規則套用。',
        restoreName: '改回原名',
        keepName: '保留副本名稱',
        added: '新增 · {modes}',
        replaced: '替換 · {modes}',
        conflict: '有多個始終顯示的「{name}」，模組無法判斷要替換哪一個，遊玩時會改成直接填分數。把其中一個改名就能修正。',
        sameRule: '另一條規則也在相同模組下設定「{name}」，遊玩時會改成直接填分數。改選其他模組或刪掉其中一條就能修正。',
        saveFailed: '無法儲存計分項目。',
        modeChangeFailed: '無法切換本局模組。',
        direct: '規則衝突 · 直接輸入分數',
        directLabel: '直接填分數',
        duplicateLabel: '名稱重複',
        directNotice: '這個組合下「{name}」無法決定要用哪條規則，改為直接輸入分數。',
        notScored: '本局不計分',
        enabledForPlay: '已為本局啟用「{modes}」。',
        groupChoice: '{group}：{name}',
        groupNone: '不使用',
        membership: '所屬模組',
        groupSettings: '「{group}」分組設定',
        groupDefaults: '開局預設',
        swapDefault: '要換選，先取消一項',
        defaultSummary: '預設：{names}',
        noDefaults: '無',
        done: '完成',
        createGroup: '新增分組',
        newGroupName: '新分組 {n}',
        groupToggle: '展開或收合「{group}」',
        groupUngroup: '解散「{group}」（保留模組）',
        groupUngroupShort: '解散',
        closeMenu: '關閉',
        groupAddTo: '新增模組到「{group}」',
        groupOneButton: '1 個按鈕',
        groupButtons: '{n} 個按鈕',
        groupChecked: '已勾 {n}',
        groupRename: '「{group}」的組名',
        groupButtonCount: '{group}按鈕數量',
        rename: '「{name}」的名稱',
        deleteNamed: '刪除「{name}」',
        dragOrder: '拖曳調整「{name}」的順序',
        cancel: '取消',
        delete: '刪除',
        deleteAsk: '「{name}」底下的 {count} 個項目也會一起刪除。',
    },
    en: {
        modes: 'Modules',
        original: 'Default',
        select: 'Modules for this game',
        create: 'Add module',
        newModeName: 'Module {n}',
        name: 'Module name',
        duplicateName: 'A module with that name already exists.',
        duplicateGroup: 'A group with that name already exists.',
        replace: 'Replaces the always-shown “{name}” when {modes} is on.',
        replaceAll: 'Replaces the always-shown “{name}” only when {modes} are on.',
        add: 'Adds this item when {modes} is on.',
        addAll: 'Adds this item only when {modes} are on.',
        base: 'Shown in every game.',
        quote: '“{name}”',
        listSep: ', ',
        playedWith: '+ {names}',
        listLast: ' and ',
        baseReplaced: 'Shown in every game; a module that replaces it uses its own version when on.',
        copyTitle: 'Use the original item name?',
        copyMessage: 'This copy is named “{copy}”. Change it back to “{name}” to apply the matching-name rule when the module is active.',
        restoreName: 'Use original name',
        keepName: 'Keep copy name',
        added: 'Added · {modes}',
        replaced: 'Replaced · {modes}',
        conflict: 'More than one “{name}” is always shown, so modules can’t tell which one to replace; in play, its points are entered directly. Rename one of them to fix this.',
        sameRule: 'Another rule also sets “{name}” for the same modules; in play, its points are entered directly. Choose different modules or delete one of the rules to fix this.',
        saveFailed: 'Could not save the score item.',
        modeChangeFailed: 'Could not switch modules for this game.',
        direct: 'Conflicting rules · enter points directly',
        directLabel: 'Enter points',
        duplicateLabel: 'Same name',
        directNotice: 'No single rule decides “{name}” in this combination, so enter its points directly.',
        notScored: 'Not scored in this play',
        enabledForPlay: 'Turned on “{modes}” for this play.',
        groupChoice: '{group}: {name}',
        groupNone: 'None',
        rename: 'Name of “{name}”',
        deleteNamed: 'Delete “{name}”',
        dragOrder: 'Drag to reorder “{name}”',
        cancel: 'Cancel',
        membership: 'Modules for this item',
        groupSettings: 'Settings for “{group}”',
        groupDefaults: 'Starting defaults',
        swapDefault: 'Uncheck one to switch',
        defaultSummary: 'Defaults: {names}',
        noDefaults: 'None',
        done: 'Done',
        createGroup: 'Add group',
        newGroupName: 'Group {n}',
        groupToggle: 'Show or hide “{group}”',
        groupUngroup: 'Dissolve “{group}” (keeps the modules)',
        groupUngroupShort: 'Split',
        closeMenu: 'Close',
        groupAddTo: 'Add a module to “{group}”',
        groupOneButton: '1 button',
        groupButtons: '{n} buttons',
        groupChecked: '{n} ticked',
        groupRename: 'Name of group “{group}”',
        groupButtonCount: 'Number of buttons for “{group}”',
        delete: 'Delete',
        deleteAsk: 'Its {count} items will be deleted with “{name}”.',
    },
};

export function useScoreboardModesTranslation() {
    const { language } = useTranslation();
    return (key: keyof typeof messages.en, params: Record<string, string> = {}) =>
        (messages[language] ?? messages['zh-TW'])[key].replace(/\{([^}]+)\}/g, (token, name: string) => params[name] ?? token);
}

/** The expansions a play used, as one short line such as "+ Harbor, Dragons" (empty for the base game). */
export function usePlayedWithLabel() {
    const t = useScoreboardModesTranslation();
    return (names: readonly string[] = []) => names.length ? t('playedWith', { names: names.join(t('listSep')) }) : '';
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
