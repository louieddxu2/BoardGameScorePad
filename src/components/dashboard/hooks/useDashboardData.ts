
import { useMemo } from 'react';
import { GameTemplate, GameSession, ScoringRule } from '../../../types';
import { DATA_LIMITS } from '../../../dataLimits';
import { createVirtualTemplate } from '../../../utils/templateUtils';
import type { GameOption } from '../../../features/game-selector/types';
import { searchService } from '../../../services/searchService';

export interface RecentTemplateShortcut {
  template: GameTemplate;
  needsResolution: boolean;
  ambiguousName?: boolean;
  nameMatchPending?: boolean;
}

interface UseDashboardDataProps {
  userTemplates: GameTemplate[];
  systemTemplates: GameTemplate[];
  pinnedIds: string[];
  recentlyPlayedGames: GameOption[];
  activeSessionIds: string[];
  activeSessions: GameSession[] | undefined; 
  getSessionPreview: (templateId: string) => GameSession | null;
  searchQuery?: string;
}

export const useDashboardData = ({
  userTemplates,
  systemTemplates,
  pinnedIds,
  recentlyPlayedGames,
  activeSessions, 
  searchQuery = '',
}: UseDashboardDataProps) => {
  const isSearching = searchQuery.trim().length > 0;

  const allTemplates = useMemo(() => [...userTemplates, ...systemTemplates], [userTemplates, systemTemplates]);
  const templatesById = useMemo(() => new Map(allTemplates.map(template => [template.id, template])), [allTemplates]);

  // 1. Active Sessions
  // 直接對 Session 進行時間排序，完全不依賴 Template 資料；搜尋時與遊戲庫用同樣方式比對名稱
  const sortedActiveSessions = useMemo(() => {
      if (!activeSessions) return [];
      const sorted = [...activeSessions].sort((a, b) => {
          const timeA = a.lastUpdatedAt || a.startTime;
          const timeB = b.lastUpdatedAt || b.startTime;
          return timeB - timeA;
      });
      if (!isSearching) return sorted;
      const matched = new Set(searchService.search(sorted, searchQuery, [{ name: 'name', weight: 1 }]));
      return sorted.filter(session => matched.has(session));
  }, [activeSessions, isSearching, searchQuery]);

  // 2. Pinned
  const pinnedTemplates = useMemo(() => {
    return pinnedIds
      .map(id => templatesById.get(id))
      .filter((t): t is GameTemplate => t !== undefined);
  }, [pinnedIds, templatesById]);

  const recentShortcutLimit = Math.max(0, DATA_LIMITS.DISPLAY.HOME_QUICK_START_GAMES - pinnedTemplates.length);
  const recentTemplates = useMemo(() => {
    return recentlyPlayedGames.slice(0, recentShortcutLimit).map(game => {
      const template = game.templateId ? templatesById.get(game.templateId) : undefined;
      const shortcutId = game.templateId || `shortcut:${game.savedGameId || game.bggId || game.cleanName || game.displayName}`;
      return {
        template: template ?? createVirtualTemplate(
          shortcutId,
          game.cleanName || game.displayName,
          game.bggId,
          game.lastUsed || 0,
          game.defaultPlayerCount,
          game.defaultScoringRule as ScoringRule
        ),
        needsResolution: !template,
        ...(game.ambiguousName && { ambiguousName: true }),
        ...(game.nameMatchPending && { nameMatchPending: true })
      };
    });
  }, [recentlyPlayedGames, recentShortcutLimit, templatesById]);
  
  // 3. User Library (Filtered & Sliced for UI)
  const userTemplatesToShow = useMemo(() => {
    const filtered = userTemplates.filter(t => 
        (isSearching || !pinnedIds.includes(t.id)) &&
        !t.sourceTemplateId
    );
    return filtered.slice(0, DATA_LIMITS.QUERY.USER_TEMPLATES);
  }, [userTemplates, pinnedIds, isSearching]);

  // 4. System Library (Filtered & Sliced for UI)
  const systemTemplatesToShow = useMemo(() => {
    const filtered = systemTemplates.filter(t => isSearching || !pinnedIds.includes(t.id));
    return filtered.slice(0, DATA_LIMITS.QUERY.BUILTIN_TEMPLATES);
  }, [systemTemplates, pinnedIds, isSearching]);

  // 5. Merged list for Search/StartGamePanel (Full List)
  const allVisibleTemplates = useMemo(() => {
      return [...userTemplates, ...systemTemplates];
  }, [userTemplates, systemTemplates]);

  return {
    sortedActiveSessions,
    pinnedTemplates,
    recentTemplates,
    userTemplatesToShow,
    systemTemplatesToShow,
    allVisibleTemplates
  };
};
