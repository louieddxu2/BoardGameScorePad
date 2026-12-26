import { useState, useCallback } from 'react';
import { GameTemplate, ScoringRule, ScoreColumn } from '../../../types';
import { GameOption } from '../types';
import { useToast } from '../../../hooks/useToast';
import { generateId } from '../../../utils/idGenerator';
import { useAppTranslation } from '../../../i18n/app';
import { createTemplateFromOption } from '../../../utils/templateUtils';
import type { RecentGameTemplateIdentity } from '../../../utils/recentTemplateResolution';
import { ensureOfficialBoard } from '../../official-boards/officialBoards';
import { useOfficialBoardsTranslation } from '../../../i18n/officialBoards';
import { db } from '../../../db';

const bggIdToFill = (template: GameTemplate, option: GameOption) =>
  template.bggId?.trim() || option.ambiguousName || option.nameMatchPending
    ? undefined
    : option.bggId?.trim();

/**
 * The BGG ID the start panel matched to a board that has none, when the match is
 * certain: one game by this name, already resolved. Built-in boards are left alone.
 */
export const matchedBggIdFor = async (template: GameTemplate, option: GameOption): Promise<string | undefined> => {
  const bggId = bggIdToFill(template, option);
  if (!bggId) return undefined;
  return (await db.builtins.get(template.id)) ? undefined : bggId;
};

interface UseGameLauncherProps {
  allVisibleTemplates: GameTemplate[];
  onGetFullTemplate: (id: string, identity?: RecentGameTemplateIdentity) => Promise<GameTemplate | null>;
  onTemplateSave: (template: GameTemplate, options?: { skipCloud?: boolean; preserveTimestamps?: boolean }) => void;
  onGameStart: (template: GameTemplate, playerCount: number, location: string, locationId?: string, extra?: { opponentCount?: number, startTimeStr?: string, scoringRule?: ScoringRule }) => void;
}

interface PendingLaunchData {
  option: GameOption;
  playerCount: number;
  location: string;
  locationId?: string;
  extra?: { opponentCount?: number, startTimeStr?: string, scoringRule?: ScoringRule };
}

export const useGameLauncher = ({
  allVisibleTemplates,
  onGetFullTemplate,
  onTemplateSave,
  onGameStart
}: UseGameLauncherProps) => {
  const { showToast } = useToast();
  const { t } = useAppTranslation();
  const { t: tOfficial } = useOfficialBoardsTranslation();
  
  // 暫存即將啟動的參數，用於觸發彈窗
  const [pendingLaunch, setPendingLaunch] = useState<PendingLaunchData | null>(null);

  /**
   * 正式執行啟動（內部函式，供直接啟動或 AI 完成後呼叫）
   */
  const executeLaunch = async (
    data: PendingLaunchData,
    injectedColumns?: ScoreColumn[]
  ) => {
    const { option, playerCount, location, locationId, extra } = data;
    let templateToStart: GameTemplate;
    let resolvedPendingTemplate = false;

    // 1. 解析 Template 來源
    if (option.templateId && option.officialBoardStatus) {
      // Official board missing locally or with a newer catalog version: download on start.
      const ensured = await ensureOfficialBoard(option.templateId);
      if (ensured.status === 'unavailable') {
        // Stay on the panel so the chosen settings are kept for a retry.
        showToast({ message: tOfficial('official_download_failed'), type: 'error' });
        return;
      }
      if (ensured.status === 'fallback') showToast({ message: tOfficial('official_using_local'), type: 'warning' });
      templateToStart = ensured.template;
    } else if (option.templateId) {
      // Library summaries omit scoring columns and settings. Only use one for a read-only launch.
      const summary = allVisibleTemplates.find(t => t.id === option.templateId);
      const found = summary && !injectedColumns?.length && !bggIdToFill(summary, option)
        ? summary
        : await onGetFullTemplate(option.templateId);

      if (found) {
        templateToStart = found;
      } else {
        showToast({ message: t('app_toast_launch_error'), type: 'error' });
        return;
      }
    } else {
      // A loading-state option may have a real board. Resolve it by indexed
      // name/catalog lookup at click time before creating a disposable board.
      const pendingMatch = option.nameMatchPending
        ? await onGetFullTemplate(`shortcut:${option.savedGameId || option.uid}`, {
            gameName: option.cleanName || option.displayName,
            bggId: option.bggId,
            ambiguousName: option.ambiguousName,
            nameMatchPending: true
          })
        : null;
      if (pendingMatch) {
        templateToStart = pendingMatch;
        resolvedPendingTemplate = true;
      } else {
        // 建立新模板
        templateToStart = createTemplateFromOption(option);

        // 如果有 AI 注入的欄位，在此時填入
        if (injectedColumns && injectedColumns.length > 0) {
          templateToStart.columns = injectedColumns;
        }

        await onTemplateSave(templateToStart, { skipCloud: true });
      }
    }

    // An existing board without a BGG ID keeps the one the start panel matched by name.
    if (templateToStart.id === option.templateId || resolvedPendingTemplate) {
        const bggId = await matchedBggIdFor(templateToStart, option);
        if (bggId) {
            templateToStart = { ...templateToStart, bggId };
            if (!injectedColumns?.length) await onTemplateSave(templateToStart);
        }
    }

    // 如果是現有模板，但這次透過 AI 掃描注入了欄位
    if (injectedColumns && injectedColumns.length > 0 && (templateToStart.id === option.templateId || resolvedPendingTemplate)) {
        templateToStart = { ...templateToStart, columns: injectedColumns };
        await onTemplateSave(templateToStart, { skipCloud: true });
    }

    try {
      // 2. 啟動遊戲
      onGameStart(templateToStart, playerCount, location, locationId, extra);
    } finally {
      // 清空暫存狀態
      setPendingLaunch(null);
    }
  };

  /**
   * 面板點擊 Start 的主要入口 (攔截點)
   */
  const handlePanelStart = async (
    option: GameOption, 
    playerCount: number, 
    location: string, 
    locationId?: string, 
    extra?: { opponentCount?: number, startTimeStr?: string, scoringRule?: ScoringRule }
  ) => {
    const isSimple = !option.templateId;
    const currentPayload: PendingLaunchData = { option, playerCount, location, locationId, extra };

    // 離線防線：若處於離線狀態，直接靜默進入簡易計分板，不彈出智能面板
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

    // 直接啟動，完全無阻礙，一秒開局！
    await executeLaunch(currentPayload);
  };

  return { 
    handlePanelStart,
    pendingLaunch,
    cancelAiLaunch: () => setPendingLaunch(null),
    // 提供給外部直接跳過 AI 啟動的接口
    confirmDirectLaunch: () => pendingLaunch && executeLaunch(pendingLaunch),
    // 提供給外部注入 AI 結果後啟動的接口
    confirmAiLaunch: (result: Partial<GameTemplate>) => {
        if (!pendingLaunch) return;
        executeLaunch(pendingLaunch, result.columns as ScoreColumn[] || []);
    }
  };
};
