
import { GameTemplate, Player, ScoringRule } from '../types';
import { generateId } from './idGenerator';
import { migrateTemplate } from './dataMigration';
import { GameOption } from '../features/game-selector/types';

/**
 * 從搜尋選項建立模板 (Create Template from Search Option)
 * 用於將搜尋到的遊戲 (GameOption) 轉換為資料庫中的模板 (GameTemplate)。
 */
export const createTemplateFromOption = (
    option: GameOption,
    overrides?: Partial<GameTemplate>
): GameTemplate => {
    return {
        id: generateId(),
        name: option.cleanName || option.displayName,
        columns: [], // 簡易模式
        bggId: option.bggId || '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        defaultScoringRule: (option.defaultScoringRule as ScoringRule) || 'HIGHEST_WINS',
        hasImage: false,
        ...overrides
    };
};

/**
 * 建立虛擬模板 (Virtual Template)
 * 用於當原始模板遺失 (Fail-safe) 或簡易模式 (Simple Mode) 時，
 * 動態產生一個符合 GameTemplate 介面的物件。
 */
export const createVirtualTemplate = (
    id: string,
    name: string,
    bggId?: string,
    timestamp: number = Date.now(),
    playerCount: number = 0,
    scoringRule: ScoringRule = 'HIGHEST_WINS'
): GameTemplate => {
    return {
        id,
        name,
        bggId: bggId || '',
        columns: [], // 空欄位代表簡易模式
        createdAt: timestamp,
        updatedAt: timestamp,
        lastPlayerCount: playerCount,
        defaultScoringRule: scoringRule,
        hasImage: false,
        description: "Virtual Template (Original Missing)"
    };
};

/**
 * 判定是否為「免洗」計分板 (Disposable Template)
 * 
 * 這類模板通常是透過「快速開始」自動產生，或使用者手動建立但未做任何設定的簡易計分板。
 * 為了保持遊戲庫整潔，這類模板在遊戲結束後會被自動清理。
 * 
 * 條件 (必須全部滿足):
 * 1. 無結構 (columns 為空，即簡易模式)
 * 2. 無圖片 (無 imageId, cloudImageId 且無 hasImage 標記)
 * 3. 無自訂顏色 (supportedColors 為空)
 * 4. 未釘選 (不在 pinnedIds 列表中)
 */
export const isDisposableTemplate = (template: GameTemplate, pinnedIds: string[] = []): boolean => {
    // 0. 優先檢查：如果已被釘選，絕對不是免洗模板
    if (pinnedIds.includes(template.id)) {
        return false;
    }

    // 1. 無結構
    // 由於我們現在是在 extractDataSummaries 產生摘要前就呼叫此函式，
    // 傳入的 template 保證是完整的，因此直接檢查 columns 長度即可。
    if (template.columns && template.columns.length > 0) {
        return false;
    }

    // 2. 無圖片
    if (template.imageId || template.cloudImageId || template.hasImage) {
        return false;
    }

    // 3. 無自訂顏色
    if (template.supportedColors && template.supportedColors.length > 0) {
        return false;
    }

    return true;
};

/**
 * 計算遊戲贏家
 * @param players 玩家列表 (需包含 totalScore, isForceLost, tieBreaker 等狀態)
 * @param rule 勝負規則 (預設 HIGHEST_WINS)
 * @returns 贏家的 Player ID 陣列
 */
export const calculateWinners = (players: Player[], rule: ScoringRule = 'HIGHEST_WINS'): string[] => {
    if (rule === 'COMPETITIVE_NO_SCORE' || rule === 'COOP_NO_SCORE') return [];
    let winnerIds: string[] = [];

    if (rule === 'COOP') {
        // 合作模式：只要沒人強制落敗，全員皆贏
        const anyForcedLost = players.some(p => p.isForceLost);
        if (!anyForcedLost) {
            winnerIds = players.map(p => p.id);
        }
        // 若有人強制落敗，則 winnerIds 為空 (全員輸)
    } else {
        // 競爭模式
        const validPlayers = players.filter(p => !p.isForceLost);

        if (validPlayers.length > 0) {
            let targetScore: number;

            if (rule === 'LOWEST_WINS') {
                targetScore = Math.min(...validPlayers.map(p => p.totalScore));
            } else {
                // HIGHEST_WINS, COMPETITIVE_NO_SCORE (treat as highest for ranking)
                targetScore = Math.max(...validPlayers.map(p => p.totalScore));
            }

            const candidates = validPlayers.filter(p => p.totalScore === targetScore);

            // Tie Breaker 邏輯
            const hasTieBreaker = candidates.some(p => p.tieBreaker);
            if (hasTieBreaker) {
                winnerIds = candidates.filter(p => p.tieBreaker).map(p => p.id);
            } else {
                winnerIds = candidates.map(p => p.id);
            }
        }
    }

    return winnerIds;
};

/**
 * 準備儲存模板 (處理內建模板分叉邏輯)
 * 
 * 邏輯：
 * 1. 執行資料遷移 (migrateTemplate) 確保結構最新。
 * 2. 檢查 ID 是否為內建 (透過 callback)。
 * 3. 若為內建，則自動產生新 ID 並設定 sourceTemplateId (分叉)。
 * 4. 若為一般模板，則直接回傳。
 * 
 * @param template 欲儲存的模板物件
 * @param checkIsBuiltin 非同步函式，檢查該 ID 是否為內建
 * @returns 準備好寫入 DB 的 GameTemplate (ID 可能已變更)
 */
export const prepareTemplateForSave = async (
    template: GameTemplate,
    checkIsBuiltin: (id: string) => Promise<boolean>
): Promise<GameTemplate> => {
    // 確保結構正規化
    const migratedTemplate = migrateTemplate(template);

    // 檢查是否需要分叉 (Fork)
    const isBuiltin = await checkIsBuiltin(migratedTemplate.id);

    if (isBuiltin) {
        // 是內建模板 -> 建立副本
        const oldId = migratedTemplate.id;
        const newId = generateId();
        return {
            ...migratedTemplate,
            id: newId,
            sourceTemplateId: oldId
        };
    }

    // 一般模板 -> 直接回傳
    return migratedTemplate;
};

export interface FormulaClassification {
    formulaKey: string;
    bgClass: string;
    textClass: string;
}

/**
 * 高精度正規公式判定純函式 (High Precision Formula Classifier)
 * 依據膨脹後 Suggestions 的真實欄位結構特徵進行高精度分類判定，並對齊為 11 種項目編輯器命名。
 */
export const classifyColumnFormula = (col: any): FormulaClassification => {
    const inputType = col.inputType ?? 'keypad';
    const formula = col.formula ?? 'a1';
    const constants = col.constants ?? {};
    const isMultiSelect = !!col.isMultiSelect;
    const isAuto = !!col.isAuto;

    // 1. 自動計算: isAuto === true 且欄位引用了其他欄位
    if (isAuto) {
        return {
            formulaKey: 'formula_label_auto',
            bgClass: 'bg-violet-500/10 border-violet-500/20',
            textClass: 'text-violet-500'
        };
    }

    // 2. 按鈕多選: inputType === 'clicker' 且 isMultiSelect === true
    if (inputType === 'clicker' && isMultiSelect) {
        return {
            formulaKey: 'formula_label_button_multi',
            bgClass: 'bg-purple-500/10 border-purple-500/20',
            textClass: 'text-purple-500'
        };
    }

    // 3. 按鈕累加: inputType === 'clicker' 且 !isMultiSelect 且 formula 包含 'next'
    if (inputType === 'clicker' && !isMultiSelect && String(formula).includes('next')) {
        return {
            formulaKey: 'formula_label_button_addition',
            bgClass: 'bg-fuchsia-500/10 border-fuchsia-500/20',
            textClass: 'text-fuchsia-500'
        };
    }

    // 4. 按鈕單選: inputType === 'clicker' 且 !isMultiSelect 且 formula 不含 'next'
    if (inputType === 'clicker' && !isMultiSelect && !String(formula).includes('next')) {
        return {
            formulaKey: 'formula_label_button',
            bgClass: 'bg-sky-500/10 border-sky-500/20',
            textClass: 'text-sky-500'
        };
    }

    const formulaStr = String(formula);
    // Legacy data without a formula can infer lookup mode from its rules.
    const hasLegacyRules = !col.formula && (col.f1?.length || Object.keys(col.functions || {}).length);
    const hasFunction = /\bf\d+\s*\(/.test(formulaStr) || hasLegacyRules;
    if (hasFunction) {
        return {
            formulaKey: 'formula_label_table',
            bgClass: 'bg-amber-500/10 border-amber-500/20',
            textClass: 'text-amber-500'
        };
    }

    // 6. 倍率扣分: constants.c1 < 0 或公式內含負號（排除 '->' 箭頭）
    const hasNegative = ((!col.formula || formulaStr.includes('c1')) && constants.c1 < 0) ||
        (formulaStr.includes('-') && !formulaStr.includes('->'));
    if (hasNegative) {
        return {
            formulaKey: 'formula_label_subtraction',
            bgClass: 'bg-red-500/10 border-red-500/20',
            textClass: 'text-red-500'
        };
    }

    // 7. 相乘累加: 公式中同時包含變數 a1 與 a2，且公式內含 'next'
    if (formulaStr.includes('a1') && formulaStr.includes('a2') && formulaStr.includes('next')) {
        return {
            formulaKey: 'formula_label_product_addition',
            bgClass: 'bg-indigo-500/10 border-indigo-500/20',
            textClass: 'text-indigo-500'
        };
    }

    // 8. 兩數相乘: 公式中同時包含變數 a1 與 a2，且不含 'next'
    if (formulaStr.includes('a1') && formulaStr.includes('a2') && !formulaStr.includes('next')) {
        return {
            formulaKey: 'formula_label_product',
            bgClass: 'bg-purple-500/10 border-purple-500/20',
            textClass: 'text-purple-500'
        };
    }

    // 9. 分項累加: 非 clicker 類型，且公式包含 'next' 或是 '+'
    if (formulaStr.includes('next') || formulaStr.includes('+')) {
        return {
            formulaKey: 'formula_label_addition',
            bgClass: 'bg-emerald-500/10 border-emerald-500/20',
            textClass: 'text-emerald-500'
        };
    }

    // 10. 固定倍率: 公式含有相乘（'×' 或 '*'），且不包含 a2
    const hasMultiply = formulaStr.includes('×') || formulaStr.includes('*');
    if (hasMultiply && !formulaStr.includes('a2')) {
        return {
            formulaKey: 'formula_label_multiplier',
            bgClass: 'bg-cyan-500/10 border-cyan-500/20',
            textClass: 'text-cyan-500'
        };
    }

    // 11. 直接輸入: 其他所有類型
    return {
        formulaKey: 'formula_label_plain',
        bgClass: 'bg-slate-500/10 border-slate-500/20',
        textClass: 'text-txt-secondary'
    };
};

