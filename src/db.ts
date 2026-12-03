
import Dexie, { Table } from 'dexie';
import { GameTemplate, GameSession, TemplatePreference, HistoryRecord, SavedListItem, LocalImage, AnalyticsLog, BggGame, SystemWeightConfig, TemplateShareCache, MultiplayerRoomRecord, MultiplayerDeviceRecord, MultiplayerSequenceRecord, MultiplayerOutboxRecord, MultiplayerPatchReceiptRecord, MultiplayerParticipantBindingRecord } from './types';
import { generateId } from './utils/idGenerator';
import { DATA_LIMITS } from './dataLimits';
import type { CatalogSyncState, OfficialVersionRecord, ShareCatalogEntry, StoredGameCatalogEntry } from './features/official-boards/types';
import type { RuleContentRecord, RuleSummaryRecord } from './features/game-rules/types';
import type { HistoryTemplateSnapshot, StoredHistoryRecord } from './types';

export class ScorePadDatabase extends Dexie {
    templates!: Table<GameTemplate>;
    builtins!: Table<GameTemplate>; // 內建遊戲表
    sessions!: Table<GameSession>;
    templatePrefs!: Table<TemplatePreference>; // 模板偏好設定表
    history!: Table<StoredHistoryRecord, string>; // 歷史紀錄表
    historySnapshots!: Table<HistoryTemplateSnapshot, string>;
    savedPlayers!: Table<SavedListItem>; // [v4] 儲存的玩家清單
    savedLocations!: Table<SavedListItem>; // [v4] 儲存的地點清單
    savedGames!: Table<SavedListItem>; // [v12] 儲存的遊戲清單 (使用者習慣)
    savedCurrentSession!: Table<SavedListItem>; // [v25] 短期會話推薦者 (App重啟即清空)
    templateShareCache!: Table<TemplateShareCache>; // [v26] Template cloud share cache
    multiplayerRooms!: Table<MultiplayerRoomRecord>;
    multiplayerDevices!: Table<MultiplayerDeviceRecord>;
    multiplayerSequences!: Table<MultiplayerSequenceRecord>;
    multiplayerOutbox!: Table<MultiplayerOutboxRecord>;
    multiplayerPatchReceipts!: Table<MultiplayerPatchReceiptRecord>;
    multiplayerParticipantBindings!: Table<MultiplayerParticipantBindingRecord>;
    bggGames!: Table<BggGame>; // [v19] BGG 資料庫 (獨立架構)
    savedWeekdays!: Table<SavedListItem>; // [v12] 星期維度 (0-6)
    savedTimeSlots!: Table<SavedListItem>; // [v12] 時段維度 (0-7, 3hr/slot)
    savedPlayerCounts!: Table<SavedListItem>; // [v15] 玩家人數維度 (1-24)
    savedGameModes!: Table<SavedListItem>; // [v23] 遊戲模式維度 (HIGHEST_WINS, etc.)
    images!: Table<LocalImage>; // [v7] 離線圖片儲存
    analyticsLogs!: Table<AnalyticsLog>; // [v14] 統計處理記錄表
    weights!: Table<SystemWeightConfig>; // [v24] 系統權重設定表
    savedGameLifecycleContexts!: Table<SavedListItem>;
    gameCatalog!: Table<StoredGameCatalogEntry, string>; // [v36] 遊戲目錄：每個 BGG 編號一筆，含官方計分板與規則（取代 v34 officialCatalog）
    officialVersions!: Table<OfficialVersionRecord>; // [v34] 已下載的雲端內建版本
    shareCatalog!: Table<ShareCatalogEntry>; // [v34] 雲端分享目錄（本機副本）
    catalogSync!: Table<CatalogSyncState>; // [v34] 各目錄的同步位置
    ruleSummaries!: Table<RuleSummaryRecord>; // [v35] 規則站：各 BGG 編號的規則數與版本（快取 1 小時）
    ruleContents!: Table<RuleContentRecord>; // [v35] 規則站：各本體遊戲的規則（依版本，最多 7 天）

    /** 
     * [Arch] 宣告式清理註冊表 
     * 定義哪些表格應在刪除模板時一併清理。
     * null 表示 PK 即為 templateId；字串表示該欄位為關聯鍵。
     */
    readonly templateRegistry = {
        templates: null,
        templatePrefs: null,
        templateShareCache: null,
        multiplayerRooms: 'templateId',
        sessions: 'templateId',
    } as const;

    constructor() {
        super('BoardGameScorePadDB');

        // Version 1: 初始結構
        (this as any).version(1).stores({
            templates: 'id, name, updatedAt',
            systemOverrides: 'id',
            builtins: 'id, name',
            sessions: 'id, templateId, startTime, status'
        });

        // Version 2: 新增 templatePrefs
        (this as any).version(2).stores({
            templatePrefs: 'templateId'
        });

        // Version 3: 新增 history
        (this as any).version(3).stores({
            history: '++id, templateId, startTime, endTime'
        });

        // Version 4: 新增 lists
        (this as any).version(4).stores({
            savedPlayers: '++id, &name, lastUsed, usageCount',
            savedLocations: '++id, &name, lastUsed, usageCount'
        });

        // Version 5: 中繼遷移 (History PK Change Step 1)
        (this as any).version(5).stores({
            history: null, // 刪除舊表 (Auto-inc)
            history_migration: 'id, templateId, startTime, endTime', // 建立臨時表 (UUID)
            sessions: 'id, templateId, startTime, status' // 保持一致
        }).upgrade(async (trans: any) => {
            const oldHistory = await trans.table('history').toArray();
            if (oldHistory.length > 0) {
                const newHistory = oldHistory.map((rec: any) => ({
                    ...rec,
                    id: typeof rec.id === 'number' ? generateId() : rec.id
                }));
                await trans.table('history_migration').bulkAdd(newHistory);
            }
        });

        // Version 6: 完成遷移 (History PK Change Step 2)
        (this as any).version(6).stores({
            history_migration: null, // 刪除臨時表
            history: 'id, templateId, startTime, endTime' // 重建 history 表 (UUID)
        }).upgrade(async (trans: any) => {
            const migratedRecords = await trans.table('history_migration').toArray();
            if (migratedRecords.length > 0) {
                await trans.table('history').bulkAdd(migratedRecords);
            }
        });

        // Version 7: 新增 images 表
        (this as any).version(7).stores({
            images: 'id, relatedId, relatedType, createdAt' // 索引：ID, 關聯ID (查詢用), 類型, 時間
        });

        // Version 8: 新增 lastUpdatedAt 至 sessions 表
        (this as any).version(8).stores({
            sessions: 'id, templateId, startTime, lastUpdatedAt, status' // 新增 lastUpdatedAt 索引
        }).upgrade(async (trans: any) => {
            await trans.table('sessions').toCollection().modify((session: GameSession) => {
                if (!session.lastUpdatedAt) {
                    session.lastUpdatedAt = session.startTime;
                }
            });
        });

        // Version 9: 新增 updatedAt 至 history 表
        (this as any).version(9).stores({
            history: 'id, templateId, startTime, endTime, updatedAt'
        }).upgrade(async (trans: any) => {
            await trans.table('history').toCollection().modify((record: HistoryRecord) => {
                if (!record.updatedAt) {
                    record.updatedAt = record.endTime;
                }
            });
        });

        // Version 10: Migrate savedPlayers/Locations to UUID PK
        (this as any).version(10).stores({
            savedPlayers: null,
            savedLocations: null,
            savedPlayers_v2: 'id, &name, lastUsed, usageCount', // New UUID Schema
            savedLocations_v2: 'id, &name, lastUsed, usageCount' // New UUID Schema
        }).upgrade(async (trans: any) => {
            // Migrate Players
            const oldPlayers = await trans.table('savedPlayers').toArray();
            if (oldPlayers.length > 0) {
                const newPlayers = oldPlayers.map((p: any) => ({
                    ...p,
                    id: p.meta?.uuid || generateId(DATA_LIMITS.ID_LENGTH.DEFAULT),
                }));
                await trans.table('savedPlayers_v2').bulkAdd(newPlayers);
            }

            // Migrate Locations
            const oldLocations = await trans.table('savedLocations').toArray();
            if (oldLocations.length > 0) {
                const newLocations = oldLocations.map((l: any) => ({
                    ...l,
                    id: l.meta?.uuid || generateId(DATA_LIMITS.ID_LENGTH.DEFAULT),
                }));
                await trans.table('savedLocations_v2').bulkAdd(newLocations);
            }
        });

        // Version 11: Finalize Rename (savedPlayers_v2 -> savedPlayers)
        (this as any).version(11).stores({
            savedPlayers_v2: null,
            savedLocations_v2: null,
            savedPlayers: 'id, &name, lastUsed, usageCount', // UUID PK
            savedLocations: 'id, &name, lastUsed, usageCount' // UUID PK
        }).upgrade(async (trans: any) => {
            const players = await trans.table('savedPlayers_v2').toArray();
            if (players.length > 0) await trans.table('savedPlayers').bulkAdd(players);

            const locations = await trans.table('savedLocations_v2').toArray();
            if (locations.length > 0) await trans.table('savedLocations').bulkAdd(locations);
        });

        // Version 12: Add Games, Weekdays, TimeSlots
        (this as any).version(12).stores({
            savedGames: 'id, &name, lastUsed, usageCount',
            savedWeekdays: 'id, &name, lastUsed, usageCount',
            savedTimeSlots: 'id, &name, lastUsed, usageCount'
        }).upgrade(async (trans: any) => {
            const weekdays = Array.from({ length: 7 }, (_, i) => ({
                id: `weekday_${i}`,
                name: i.toString(),
                lastUsed: Date.now(),
                usageCount: 0,
                meta: {}
            }));
            await trans.table('savedWeekdays').bulkAdd(weekdays);

            const timeSlots = Array.from({ length: 8 }, (_, i) => {
                const startH = String(i * 3).padStart(2, '0');
                const endH = String((i + 1) * 3).padStart(2, '0');
                return {
                    id: `timeslot_${i}`,
                    name: `${startH}-${endH}`,
                    lastUsed: Date.now(),
                    usageCount: 0,
                    meta: {}
                };
            });
            await trans.table('savedTimeSlots').bulkAdd(timeSlots);
        });

        // Version 14: Add analyticsLogs table (Skip v13)
        (this as any).version(14).stores({
            analyticsLogs: 'historyId, status'
        }).upgrade(async (trans: any) => {
            const allHistory = await trans.table('history').toArray();
            if (allHistory.length > 0) {
                const logs: AnalyticsLog[] = allHistory.map((rec: HistoryRecord) => ({
                    historyId: rec.id,
                    status: rec.location ? 'processed' : 'missing_location',
                    lastProcessedAt: Date.now()
                }));
                await trans.table('analyticsLogs').bulkAdd(logs);
            }
        });

        // Version 15: Add savedPlayerCounts table
        (this as any).version(15).stores({
            savedPlayerCounts: 'id, &name, lastUsed, usageCount'
        }).upgrade(async (trans: any) => {
            const counts = Array.from({ length: 24 }, (_, i) => {
                const count = i + 1;
                return {
                    id: `count_${count}`,
                    name: count.toString(),
                    lastUsed: Date.now(),
                    usageCount: 0,
                    meta: {}
                };
            });
            await trans.table('savedPlayerCounts').bulkAdd(counts);
        });

        // Version 16: Add location to sessions schema
        (this as any).version(16).stores({
            sessions: 'id, templateId, startTime, lastUpdatedAt, status'
        });

        // Version 17: Drop systemOverrides (Cleanup)
        (this as any).version(17).stores({
            systemOverrides: null
        });

        // Version 18: Prepare for BGStats/BGG Import (Removed bgStatsId)
        (this as any).version(18).stores({
            savedPlayers: 'id, &name, lastUsed, usageCount',
            savedLocations: 'id, &name, lastUsed, usageCount',
            savedGames: 'id, &name, lastUsed, usageCount, bggId',
            history: 'id, templateId, startTime, endTime, updatedAt',
            templates: 'id, name, updatedAt'
        });

        // Version 19: Add dedicated BGG Games table
        (this as any).version(19).stores({
            bggGames: 'id, name' // Primary Key: BGG ID
        });

        // Version 20: Add altName (English Name) Index
        (this as any).version(20).stores({
            savedGames: 'id, &name, altName, lastUsed, usageCount, bggId',
            templates: 'id, name, altName, updatedAt'
        });

        // Version 21: Add *altNames multi-entry index to BggGame
        (this as any).version(21).stores({
            bggGames: 'id, name, *altNames'
        });

        // Version 22: Remove altName from savedGames/templates (Consolidated into BggGame)
        (this as any).version(22).stores({
            savedGames: 'id, &name, lastUsed, usageCount, bggId',
            templates: 'id, name, updatedAt'
        }).upgrade(async (trans: any) => {
            // Data cleaning optional, schema change is sufficient for index removal
        });

        // Version 23: Add savedGameModes table (ScoringRule Dimension)
        (this as any).version(23).stores({
            savedGameModes: 'id, &name, lastUsed, usageCount'
        }).upgrade(async (trans: any) => {
            // Seed standard game modes
            const modes = [
                'HIGHEST_WINS',
                'LOWEST_WINS',
                'COOP',
                'COMPETITIVE_NO_SCORE',
                'COOP_NO_SCORE'
            ];

            const seedData = modes.map(mode => ({
                id: mode, // ID is the enum key itself
                name: mode, // Name matches ID, translation handles display
                lastUsed: Date.now(),
                usageCount: 0,
                meta: {}
            }));

            await trans.table('savedGameModes').bulkAdd(seedData);
        });

        // Version 24: Add weights table for System Weight Configuration
        (this as any).version(24).stores({
            weights: 'id'
        });

        // Version 25: Add savedCurrentSession for short-term session memory
        (this as any).version(25).stores({
            savedCurrentSession: 'id' // 單例表格，主要用 ID 'current_session' 存取
        });

        // Version 26: Add template cloud share cache
        (this as any).version(26).stores({
            templateShareCache: 'templateId, templateUpdatedAt, cloudId'
        });

        // Version 27: Force update for built-in template changes
        (this as any).version(27).stores({});

        // Version 28: Force update for English templates
        (this as any).version(28).stores({});

        // Version 29: Migrate legacy Hex colors to CSS semantic variables
        (this as any).version(29).stores({}).upgrade(async (trans: any) => {
            const HEX_TO_SEMANTIC_MAP: Record<string, string> = {
              '#10b981': 'rgb(var(--c-p-emerald))',
              '#3b82f6': 'rgb(var(--c-p-blue))',
              '#facc15': 'rgb(var(--c-p-yellow))',
              '#ef4444': 'rgb(var(--c-p-red))',
              '#f97316': 'rgb(var(--c-p-orange))',
              '#8b5cf6': 'rgb(var(--c-p-violet))',
              '#1f2937': 'rgb(var(--c-p-black))',
              '#ffffff': 'rgb(var(--c-p-white))',
              '#ec4899': 'rgb(var(--c-p-pink))',
              '#06b6d4': 'rgb(var(--c-p-cyan))',
              '#84cc16': 'rgb(var(--c-p-lime))',
              '#f59e0b': 'rgb(var(--c-p-amber))',
              '#6366f1': 'rgb(var(--c-p-indigo))',
              '#14b8a6': 'rgb(var(--c-p-teal))',
              '#a16207': 'rgb(var(--c-p-brown))',
              '#6b7280': 'rgb(var(--c-p-gray))',
              '#fed7aa': 'rgb(var(--c-p-skin))',
            };

            const normalizeColorStr = (c: string): string => {
                if (!c) return c;
                const lower = c.toLowerCase().trim();
                return HEX_TO_SEMANTIC_MAP[lower] || c;
            };

            // 1. Migrate savedPlayers meta relations colors
            await trans.table('savedPlayers').toCollection().modify((player: any) => {
                if (player.meta?.relations?.colors) {
                    player.meta.relations.colors = player.meta.relations.colors.map((c: any) => {
                        if (typeof c === 'object' && c.id) {
                            return { ...c, id: normalizeColorStr(c.id) };
                        }
                        if (typeof c === 'string') {
                            return normalizeColorStr(c);
                        }
                        return c;
                    });
                }
            });

            // 2. Migrate sessions players colors
            await trans.table('sessions').toCollection().modify((session: any) => {
                if (Array.isArray(session.players)) {
                    session.players.forEach((p: any) => {
                        if (p.color) {
                            p.color = normalizeColorStr(p.color);
                        }
                    });
                }
            });

            // 3. Migrate history players colors
            await trans.table('history').toCollection().modify((record: any) => {
                if (Array.isArray(record.players)) {
                    record.players.forEach((p: any) => {
                        if (p.color) {
                            p.color = normalizeColorStr(p.color);
                        }
                    });
                }
            });

            // 4. Migrate templates supportedColors
            await trans.table('templates').toCollection().modify((template: any) => {
                if (Array.isArray(template.supportedColors)) {
                    template.supportedColors = template.supportedColors.map(normalizeColorStr);
                }
            });
        });

        // Version 30: Persist multiplayer room recovery metadata outside game sessions.
        (this as any).version(30).stores({
            multiplayerRooms: 'roomId, sessionId, templateId, role, updatedAt'
        });

        // Version 31: Persist delivery state so patch retries survive a reload.
        (this as any).version(31).stores({
            multiplayerDevices: 'id, deviceId',
            multiplayerSequences: 'id, updatedAt',
            multiplayerOutbox: 'id, roomId, sessionId, [roomId+sessionId], deviceId, updatedAt',
            multiplayerPatchReceipts: 'id, roomId, sessionId, deviceId, updatedAt'
        });

        // Version 32: Remember which room player this device claimed.
        (this as any).version(32).stores({
            multiplayerParticipantBindings: 'id, roomId, sessionId, deviceId, playerId, updatedAt'
        });

        // Version 33: Shared game lifecycle buckets for player recommendation.
        (this as any).version(33).stores({
            savedGameLifecycleContexts: 'id'
        }).upgrade(async (trans: any) => {
            const ids = [
                'game_play_stage:first',
                'game_play_stage:second',
                'game_play_stage:third_to_fourth',
                'game_play_stage:fifth_to_ninth',
                'game_play_stage:tenth_plus',
                'game_recency:within_1_day',
                'game_recency:within_7_days',
                'game_recency:within_30_days',
                'game_recency:within_90_days',
                'game_recency:over_90_days'
            ];
            const table = trans.table('savedGameLifecycleContexts');
            const existing = new Set(await table.toCollection().primaryKeys());
            const missing = ids.filter(id => !existing.has(id)).map(id => ({
                id,
                name: id,
                lastUsed: 0,
                usageCount: 0,
                meta: { relations: {}, confidence: {} }
            }));
            if (missing.length > 0) await table.bulkAdd(missing);
        });

        // Version 34: Local copies of the official and share catalogs, plus downloaded official versions.
        (this as any).version(34).stores({
            officialCatalog: 'id, bggId, lang',
            officialVersions: '[id+version], id',
            shareCatalog: 'id, bggId',
            catalogSync: 'kind'
        });

        // Version 35: Cached rules from the rules site (src/features/game-rules/rulesCache.ts).
        (this as any).version(35).stores({
            ruleSummaries: 'bggId, ruleGameId',
            ruleContents: 'gameId'
        });

        // Version 36: The game catalog (every game with a BGG ID, its official boards and rules)
        // replaces the board-only official catalog. Its sync position starts over under a new kind.
        (this as any).version(36).stores({
            officialCatalog: null,
            gameCatalog: 'bggId, *boardIds, *ruleGameIds'
        }).upgrade(async (trans: any) => {
            await trans.table('catalogSync').delete('official');
        });

        // Version 37: Index history by game name so a board rename can find and
        // rename every record with the old name without scanning all history.
        (this as any).version(37).stores({
            history: 'id, templateId, startTime, endTime, updatedAt, gameName'
        });

        this.version(38).stores({
            history: 'id, templateId, startTime, endTime, updatedAt, gameName, snapshotId',
            historySnapshots: 'id, [templateId+hash]',
        });
    }
}

export const db = new ScorePadDatabase();
