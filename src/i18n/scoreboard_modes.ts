import { useTranslation } from './index';
import type { ScoreboardMode } from '../types';
import type { resolveScoreboardModes } from '../utils/scoreboardModes';

const messages = {
    'zh-TW': {
        modes: '擴充',
        original: '原版',
        select: '本局模式',
        preview: '預覽模式',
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
        conflict: '原版有多個「{name}」，擴充無法判斷要替換哪一個。請先把其中一個改名。',
        sameRule: '已經有一條在相同擴充下替換「{name}」的規則。請改選其他擴充，或直接編輯那一條。',
        originalConflict: '原版已有「{name}」。請先改名再移回原版。',
        saveFailed: '無法儲存計分項目。',
        modeChangeFailed: '無法切換本局模式。',
        direct: '規則衝突 · 直接輸入分數',
        directLabel: '直接填分數',
        directNotice: '這個組合沒有「{name}」的規則，改為直接輸入分數。',
        notScored: '本局不計分',
    },
    en: {
        modes: 'Expansions',
        original: 'Base',
        select: 'Play modes',
        preview: 'Preview modes',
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
        conflict: 'The base game has more than one “{name}”, so expansions can’t tell which one to replace. Rename one of them first.',
        sameRule: 'Another rule already replaces “{name}” with the same expansions. Choose different expansions or edit that rule instead.',
        originalConflict: '“{name}” already exists in the base game. Rename it before moving it back.',
        saveFailed: 'Could not save the score item.',
        modeChangeFailed: 'Could not switch play modes.',
        direct: 'Conflicting rules · enter points directly',
        directLabel: 'Enter points',
        directNotice: 'This combination has no rule for “{name}”, so enter its points directly.',
        notScored: 'Not scored in this play',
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
    /** Rules disagree here, so the row takes points directly; the label says so in place of the expansion names. */
    direct?: boolean;
}

export function getModeColumnLabels(
    result: ReturnType<typeof resolveScoreboardModes>,
    options: readonly ScoreboardMode[],
    t: ReturnType<typeof useScoreboardModesTranslation>,
): ReadonlyMap<string, ModeColumnLabel> | undefined {
    if (!result.sources.size) return undefined;
    return new Map([...result.sources].map(([id, source]): [string, ModeColumnLabel] => {
        const name = options.filter(option => source.requiredModeIds.includes(option.id)).map(option => option.name).join(' + ');
        if (source.direct) return [id, { name: t('directLabel'), description: t('direct'), direct: true }];
        return [id, {
            name,
            description: t(source.replaced ? 'replaced' : 'added', { modes: name }),
            notScored: source.column.isScoring ? undefined : t('notScored'),
        }];
    }));
}
