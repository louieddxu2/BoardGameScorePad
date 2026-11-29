
import { useMemo } from 'react';
import { GameTemplate, SavedListItem } from '../../../types';
import { BggGameSummary } from '../../../utils/extractDataSummaries';
import { GameOption } from '../types';

type TemplateIdentity = Pick<GameTemplate, 'id' | 'name' | 'bggId'>;
const EMPTY_TEMPLATE_IDENTITIES: TemplateIdentity[] = [];

/**
 * Game Option Aggregator
 * 
 * 職責：將來自不同來源 (Templates, SavedGames, BggGames) 的資料「聚合」為統一的 GameOption 列表。
 * 
 * 策略：
 * 1. Base Layer (SavedGames): 使用者玩過的遊戲 (最優先)。
 * 2. Overlay Layer (Templates): 模板設定 (覆蓋 SavedGames)。
 * 3. Dictionary Layer (BggGames): BGG 字典 (補完搜尋結果)。
 * 
 * 優化 (v25):
 * 引入雙重索引 (Name Map & ID Map)，優先使用 BGG ID 進行合併，
 * 解決了「已存遊戲有名稱與 ID，但 BGG 字典名稱不同」導致的分身問題。
 */
export const useGameOptionAggregator = (
  templates: GameTemplate[],
  savedGames: SavedListItem[],
  bggGames: BggGameSummary[] = [],
  pinnedIds: string[] = [], // [New] Pass pinned list
  allowNameOnlyMatches = true,
  hiddenTemplateIdentities: TemplateIdentity[] = EMPTY_TEMPLATE_IDENTITIES
) => {
  const allOptions = useMemo<GameOption[]>(() => {
    // Primary Index: Name -> Option
    const nameMap = new Map<string, GameOption>();
    // Secondary Index: BGG ID -> Option (For reliable merging)
    const bggIdMap = new Map<string, GameOption>();
    const conflictingOptions = new Set<GameOption>();
    const conflictedNames = new Set<string>();

    // Helper: Generate Normalized Key (去除前後空白、轉小寫)
    const getKey = (name: string) => name.trim().toLowerCase();
    const getBggKey = (id?: string) => id?.trim().toLowerCase() || '';
    const hasBggConflict = (a?: string, b?: string) =>
      !!getBggKey(a) && !!getBggKey(b) && getBggKey(a) !== getBggKey(b);

    // Resolve name-only history entries only when all available sources agree on
    // one identity. This must be known before the first template/dictionary merge.
    const unidentifiedNames = new Set(savedGames
      .filter(game => !getBggKey(game.bggId))
      .map(game => getKey(game.name))
      .filter(Boolean));
    const ambiguousNames = new Set<string>(allowNameOnlyMatches ? [] : unidentifiedNames);
    if (allowNameOnlyMatches && unidentifiedNames.size > 0) {
      const templateIdsByName = new Map<string, string>();
      const bggIdsByName = new Map<string, string>();
      const rememberBggId = (key: string, bggId: string) => {
        if (!unidentifiedNames.has(key) || !bggId) return;
        const previous = bggIdsByName.get(key);
        if (previous && previous !== bggId) ambiguousNames.add(key);
        else bggIdsByName.set(key, bggId);
      };

      savedGames.forEach(game => rememberBggId(getKey(game.name), getBggKey(game.bggId)));
      const rememberTemplateIdentity = (template: TemplateIdentity) => {
        const key = getKey(template.name);
        if (!unidentifiedNames.has(key)) return;
        const previous = templateIdsByName.get(key);
        if (previous && previous !== template.id) ambiguousNames.add(key);
        else templateIdsByName.set(key, template.id);
        rememberBggId(key, getBggKey(template.bggId));
      };
      templates.forEach(rememberTemplateIdentity);
      hiddenTemplateIdentities.forEach(rememberTemplateIdentity);
      bggGames.forEach(game => {
        const bggId = getBggKey(game.id);
        rememberBggId(getKey(game.name), bggId);
        game.altNames?.forEach(name => rememberBggId(getKey(name), bggId));
      });
    }

    const findNameMatch = (key: string, bggId?: string): GameOption | undefined => {
      if (!allowNameOnlyMatches) return undefined;
      const candidate = nameMap.get(key);
      if (!candidate || hasBggConflict(candidate.bggId, bggId)) return undefined;
      // Name-only matching is unsafe when multiple boards or BGG games use this name.
      if ((conflictedNames.has(key) || ambiguousNames.has(key))
        && (!getBggKey(bggId) || !getBggKey(candidate.bggId))) return undefined;
      return candidate;
    };

    // Helper: Register option to maps
    const registerOption = (key: string, option: GameOption) => {
        const previous = nameMap.get(key);
        const uncertainIdentity = !!previous && (!allowNameOnlyMatches || ambiguousNames.has(key))
            && (!getBggKey(previous.bggId) || !getBggKey(option.bggId));
        if (previous?.savedGameId && option.savedGameId
            && !hasBggConflict(previous.bggId, option.bggId) && !uncertainIdentity) {
            // Keep the newest record when saved games share a name, regardless of usage-count order.
            const newest = previous.lastUsed >= option.lastUsed ? previous : option;
            if (!newest.bggId) newest.bggId = (newest === previous ? option : previous).bggId;
            if (newest === previous) {
                if (previous.bggId) bggIdMap.set(getBggKey(previous.bggId), previous);
                return;
            }
        }
        if (previous && previous !== option
            && (hasBggConflict(previous.bggId, option.bggId) || uncertainIdentity || conflictedNames.has(key))) {
            conflictingOptions.add(previous);
            if (hasBggConflict(previous.bggId, option.bggId) || uncertainIdentity) conflictedNames.add(key);
        }
        nameMap.set(key, option);
        if (option.bggId) {
            const bggKey = getBggKey(option.bggId);
            const previousByBgg = bggIdMap.get(bggKey);
            if (!previousByBgg || !previousByBgg.savedGameId || !option.savedGameId || option.lastUsed > previousByBgg.lastUsed) {
                bggIdMap.set(bggKey, option);
            }
        }
    };

    // Entries linked to a board after it was renamed (UX-007). Links to missing
    // boards are ignored so name/BGG matching applies as before.
    const templateIds = new Set(templates.map(t => t.id));
    const linkedOptions = new Map<string, GameOption[]>();
    const linkedTemplateIds = new Map<GameOption, string>();

    // --- 1. Base Layer: SavedGames (已存遊戲) ---
    savedGames.forEach(g => {
      const key = getKey(g.name);
      
      const searchTokens = [g.name];
      // 嘗試讀取別名
      if ((g as any).altName) searchTokens.push((g as any).altName);

      const option: GameOption = {
        uid: g.id,
        templateId: undefined, // 預設無模板
        savedGameId: g.id,
        bggId: g.bggId,
        ambiguousName: !getBggKey(g.bggId) && ambiguousNames.has(key),
        nameMatchPending: !getBggKey(g.bggId) && !allowNameOnlyMatches,
        displayName: g.name,
        // [New] 嘗試將已存的別名(通常是匯入時的英文名)設為 BGG Name 初值
        bggName: (g as any).altName, 
        coverUrl: undefined, 
        lastUsed: g.lastUsed || 0,
        usageCount: g.usageCount || 0,
        isPinned: pinnedIds.includes(g.id),
        defaultPlayerCount: 4,
        defaultScoringRule: 'HIGHEST_WINS',
        _searchTokens: searchTokens
      };
      
      registerOption(key, option);
      if (g.templateId && templateIds.has(g.templateId)) {
        option.ambiguousName = false;
        linkedOptions.set(g.templateId, [...(linkedOptions.get(g.templateId) ?? []), option]);
        linkedTemplateIds.set(option, g.templateId);
      }
    });

    // --- 2. Overlay Layer: Templates (模板) ---
    // [Optimization] Sort templates by priority before processing:
    // Priority 1: User templates (!id.startsWith('Built-in-')) > Built-in templates
    // Priority 2: Newer updatedAt > Older updatedAt
    const sortedTemplates = [...templates].sort((a, b) => {
        const isAUser = !a.id.startsWith('Built-in-');
        const isBUser = !b.id.startsWith('Built-in-');
        if (isAUser !== isBUser) return isAUser ? 1 : -1;
        return (a.updatedAt || 0) - (b.updatedAt || 0);
    });

    sortedTemplates.forEach(t => {
      const key = getKey(t.name);
      
      // Try an explicit entry link first, then BGG ID, then Name
      const linked = linkedOptions.get(t.id) ?? [];
      let existing: GameOption | undefined = linked[0];
      // Every entry linked to this board opens it; the first one merges below.
      linked.slice(1).forEach(option => {
        option.templateId = t.id;
        option.isPinned = pinnedIds.includes(t.id);
      });
      if (!existing && t.bggId) existing = bggIdMap.get(getBggKey(t.bggId));
      if (!existing) existing = findNameMatch(key, t.bggId);
      // An entry linked to another board must not be taken over by BGG ID or name.
      const linkedTo = existing && linkedTemplateIds.get(existing);
      if (linkedTo && linkedTo !== t.id) existing = undefined;

      if (existing) {
          // Merge: 既有遊戲庫資料又有模板
          existing.templateId = t.id;
          // Use pinnedIds to determine status
          existing.isPinned = pinnedIds.includes(t.id);
          
          existing.defaultPlayerCount = t.lastPlayerCount || 4;
          existing.defaultScoringRule = t.defaultScoringRule || 'HIGHEST_WINS';

          // [Update] Update displayName if the template has a more specific name
          // or if it's a high-priority match that should define the entry
          if (!existing.savedGameId || !t.id.startsWith('Built-in-')) {
             existing.displayName = t.name;
          }

          // Defensive: ensure this template's name is fully searchable even if not set as display name
          if (!existing._searchTokens.includes(t.name)) existing._searchTokens.push(t.name);

          if (t.bggId && !existing.bggId) {
             existing.bggId = t.bggId;
             // Update ID map with new info
             bggIdMap.set(getBggKey(t.bggId), existing);
          }
          
          // Ensure name map is consistent if merged by ID but names differed
          if (!nameMap.has(key)) nameMap.set(key, existing);

      } else {
          // Create: 純模板 (尚未玩過)
          const searchTokens = [t.name];

          const option: GameOption = {
              uid: t.id,
              templateId: t.id,
              savedGameId: undefined,
              bggId: t.bggId,
              displayName: t.name,
              // [New] Template doesn't strictly have bggName info locally, leave undefined
              bggName: undefined, 
              coverUrl: undefined,
              lastUsed: t.updatedAt || 0,
              usageCount: 0,
              isPinned: pinnedIds.includes(t.id),
              defaultPlayerCount: t.lastPlayerCount || 4,
              defaultScoringRule: t.defaultScoringRule || 'HIGHEST_WINS',
              _searchTokens: searchTokens
          };
          registerOption(key, option);
      }
    });

    // --- 3. Dictionary Layer: BGG Games (字典補完) ---
    bggGames.forEach(bgg => {
        // [Crucial Upgrade] Priority 1: Merge by BGG ID
        let existing = bggIdMap.get(getBggKey(bgg.id));

        const key = getKey(bgg.name);

        // Priority 2: Merge by Name or Alias (if ID didn't match)
        if (!existing) {
            existing = findNameMatch(key, bgg.id);
            
            // 嘗試透過別名匹配
            if (!existing && bgg.altNames) {
                for (const alt of bgg.altNames) {
                    const altKey = getKey(alt);
                    const aliasMatch = findNameMatch(altKey, bgg.id);
                    if (aliasMatch) {
                        existing = aliasMatch;
                        break;
                    }
                }
            }
        }

        if (existing) {
            // Enrich: 補充現有項目的搜尋關鍵字與 BGG ID
            if (!existing.bggId) {
                existing.bggId = bgg.id;
                bggIdMap.set(getBggKey(bgg.id), existing);
            }
            
            // [New] Update BGG Name from the authoritative dictionary
            existing.bggName = bgg.name;
            
            // Enrich: Stats
            if (!existing.minPlayers) existing.minPlayers = bgg.minPlayers;
            if (!existing.maxPlayers) existing.maxPlayers = bgg.maxPlayers;
            if (!existing.playingTime) existing.playingTime = bgg.playingTime;
            if (!existing.complexity) existing.complexity = bgg.complexity;
            if (!existing.bestPlayers) existing.bestPlayers = bgg.bestPlayers;
            if (!existing.year) existing.year = bgg.year;
            if (existing.cooperative === undefined) existing.cooperative = bgg.cooperative;
            if (!existing.rank) existing.rank = bgg.rank;
            if (!existing.rating) existing.rating = bgg.rating;
            
            // [New] Enrich rich metadata
            if (!existing.domains) existing.domains = bgg.domains;
            if (!existing.families) existing.families = bgg.families;
            if (!existing.mechanisms) existing.mechanisms = bgg.mechanisms;
            if (!existing.categories) existing.categories = bgg.categories;
            
            // 將 BGG 的名稱與別名都加入搜尋索引
            if (!existing._searchTokens.includes(bgg.name)) existing._searchTokens.push(bgg.name);
            if (bgg.altNames) {
                bgg.altNames.forEach(n => {
                    if (!existing!._searchTokens.includes(n)) existing!._searchTokens.push(n);
                });
            }
        } else {
            // Create: 字典中的新遊戲
            const searchTokens = [bgg.name, ...(bgg.altNames || [])];
            const smartPlayerCount = bgg.bestPlayers?.[0] || (bgg.minPlayers ? Math.max(2, bgg.minPlayers) : 4);

            const option: GameOption = {
                uid: `bgg_${bgg.id}`,
                templateId: undefined,
                savedGameId: undefined,
                bggId: bgg.id,
                displayName: bgg.name,
                bggName: bgg.name, // [New] BGG Item's primary name IS the bggName
                coverUrl: undefined,
                lastUsed: 0,
                usageCount: 0,
                isPinned: false,
                defaultPlayerCount: smartPlayerCount,
                defaultScoringRule: 'HIGHEST_WINS',
                minPlayers: bgg.minPlayers,
                maxPlayers: bgg.maxPlayers,
                playingTime: bgg.playingTime,
                complexity: bgg.complexity,
                bestPlayers: bgg.bestPlayers,
                year: bgg.year,
                cooperative: bgg.cooperative,
                rank: bgg.rank,
                rating: bgg.rating,
                domains: bgg.domains,
                families: bgg.families,
                mechanisms: bgg.mechanisms,
                categories: bgg.categories,
                _searchTokens: searchTokens
            };
            
            // Register only to Name Map (ID map not strictly needed as this is the last layer)
            registerOption(key, option);
        }
    });

    // Multiple saved names may point at the same BGG game. The ID index chooses
    // the most recent saved entry (and receives its board and catalog metadata),
    // but nameMap still contains the other entries. Collapse only known equal
    // IDs here, keeping every name searchable without changing stored records.
    const options = Array.from(new Set([...nameMap.values(), ...conflictingOptions]));
    const available = new Set(options);
    const mergedByBggId = new Map<string, GameOption>();
    const result: GameOption[] = [];
    for (const option of options) {
      const id = getBggKey(option.bggId);
      if (!id) { result.push(option); continue; }
      let merged = mergedByBggId.get(id);
      if (!merged) {
        const indexed = bggIdMap.get(id);
        merged = indexed && available.has(indexed) ? indexed : option;
        mergedByBggId.set(id, merged);
        result.push(merged);
      }
      for (const name of [option.displayName, option.cleanName, option.bggName, ...option._searchTokens]) {
        if (name && !merged._searchTokens.includes(name)) merged._searchTokens.push(name);
      }
    }
    return result;
  }, [templates, savedGames, bggGames, pinnedIds, allowNameOnlyMatches, hiddenTemplateIdentities]);

  return allOptions;
};
