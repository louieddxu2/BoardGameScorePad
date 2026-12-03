
import { useState, useEffect, useCallback } from 'react';
import { db } from '../db';
import { deleteHistoryRecordWithSnapshot, getHistoryRecord, getHistoryRecords, putRestoredHistoryRecord } from '../services/historySnapshots';
import { migrateFromLocalStorage } from '../utils/dbMigration';
import { syncGameCatalogInBackground } from '../features/official-boards/catalogSync';
import { installOfficialPackInBackground } from '../features/official-boards/officialPack';
import { useCloudDataEnabled } from '../features/cloud-data/cloudDataPreference';
import { GameTemplate, GameSession, HistoryRecord } from '../types';
import { googleDriveService, getAutoConnectPreference } from '../services/googleDrive';
import { backupTemplateToCloud } from './sessionCloudBackup';
import { imageService } from '../services/imageService';
import { cleanupService } from '../services/cleanupService';
import { bgStatsImportService } from '../features/bgstats/services/bgStatsImportService';
import { BgStatsExport, ImportManualLinks } from '../features/bgstats/types';
import { useToast } from './useToast';
import { generateId } from '../utils/idGenerator';
import { useAppTranslation } from '../i18n/app';
import { prepareTemplateForSave, isDisposableTemplate, createTemplateFromOption } from '../utils/templateUtils';
import { deleteSessionRecord } from '../features/multiplayer/sessionDeletionEvents';
import { purgeOrphanMultiplayerRooms } from '../features/multiplayer/multiplayerLocalStore';
import { GameOption } from '../features/game-selector/types';
import {
    extractSessionContextWeights,
    getSessionContextWeightUpdates,
    mergeBggGames,
    mergeTemplatePrefs,
    SESSION_CONTEXT_WEIGHT_MODEL_IDS
} from '../services/systemBackupMerge';

// Sub-hooks
import { useAppQueries } from './useAppQueries';
import { useSessionManager } from './useSessionManager';
import { useLibrary } from './useLibrary';
import { useDebounce } from './useDebounce';
import { useAppTheme } from './useAppTheme';

export const useAppData = () => {
    const { showToast } = useToast();
    const { t: tApp } = useAppTranslation();
    const cloudDataEnabled = useCloudDataEnabled();
    const [isDbReady, setIsDbReady] = useState(false);
    const [historyRequested, setHistoryRequested] = useState(false);
    const [gameOptionsRequested, setGameOptionsRequested] = useState(false);
    const requestHistory = useCallback(() => setHistoryRequested(true), []);
    const requestGameOptions = useCallback(() => setGameOptionsRequested(true), []);

    // [State Moved Up] Pinned IDs must be initialized before queries
    const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
        try { return JSON.parse(localStorage.getItem('sm_pinned_ids') || '[]'); } catch { return []; }
    });

    // [Search State]
    const [searchQuery, setSearchQuery] = useState('');

    // [Performance] Debounce search query
    const debouncedSearchQuery = useDebounce(searchQuery, 300);

    // [System Dirty Tracking]
    const [systemDirtyTime, setSystemDirtyTime] = useState<number>(0);
    const markSystemDirty = useCallback(() => setSystemDirtyTime(Date.now()), []);

    // --- 1. Initialization & Migration ---
    useEffect(() => {
        const init = async () => {
            await migrateFromLocalStorage();
            setIsDbReady(true);
            // Rooms are few, so this reads a handful of rows; it never blocks startup.
            void purgeOrphanMultiplayerRooms().catch(error => console.warn('Failed to remove leftover multiplayer rooms', error));
        };
        init();
    }, []);

    const appLangCode = tApp('app_lang_code') || 'zh-TW';
    useEffect(() => {
        if (!isDbReady || !cloudDataEnabled) return;
        let current = true;
        const refreshCloud = () => {
            // The pack check shares the official catalog result.
            void syncGameCatalogInBackground()?.then(result => {
                if (current && result) installOfficialPackInBackground(appLangCode, result.state.throughVersion);
            });
        };
        refreshCloud();
        window.addEventListener('online', refreshCloud);
        return () => {
            current = false;
            window.removeEventListener('online', refreshCloud);
        };
    }, [isDbReady, cloudDataEnabled, appLangCode]);

    // --- 2. Queries, Library & Session Management ---
    // Pass pinnedIds so queries can correctly filter simple templates
    const queries = useAppQueries(debouncedSearchQuery, pinnedIds, isDbReady, { historyRequested, gameOptionsRequested });

    // Library Hook for Global Access
    const { updatePlayer, updateLocation, commitPlayerStats, commitLocationStats } = useLibrary(markSystemDirty);

    // [Standardized] Use shared helper
    const isCloudEnabled = getAutoConnectPreference;

    const sessionManager = useSessionManager({
        getTemplate: queries.getTemplate,
        activeSessions: queries.activeSessions,
        isCloudEnabled,
        pinnedIds
    });

    // --- 3. LocalStorage Settings & Global Actions ---
    const { themeMode, toggleTheme, setTheme, restoreTheme } = useAppTheme(markSystemDirty);

    const [newBadgeIds, setNewBadgeIds] = useState<string[]>(() => {
        try { return JSON.parse(localStorage.getItem('sm_new_badge_ids') || '[]'); } catch { return []; }
    });

    const [isVoiceEnabled, setIsVoiceEnabled] = useState<boolean>(() =>
        localStorage.getItem('app_voice_enabled') === 'true'
    );

    const [viewingHistoryRecord, setViewingHistoryRecord] = useState<HistoryRecord | null>(null);

    useEffect(() => { localStorage.setItem('sm_new_badge_ids', JSON.stringify(newBadgeIds)); }, [newBadgeIds]);
    useEffect(() => {
        localStorage.setItem('sm_pinned_ids', JSON.stringify(pinnedIds));
    }, [pinnedIds]);

    useEffect(() => {
        localStorage.setItem('app_voice_enabled', String(isVoiceEnabled));
    }, [isVoiceEnabled]);

    const clearNewBadges = () => {
        setNewBadgeIds([]);
        markSystemDirty();
    };

    // --- CRUD Actions ---

    const saveTemplate = async (template: GameTemplate, options: { skipCloud?: boolean, preserveTimestamps?: boolean } = {}) => {
        const finalUpdatedAt = options.preserveTimestamps ? (template.updatedAt || Date.now()) : Date.now();

        const finalTemplate = await prepareTemplateForSave(
            { ...template, updatedAt: finalUpdatedAt },
            async (id) => !!(await db.builtins.get(id))
        );

        await db.templates.put(finalTemplate);

        // Do not back up disposable templates; pinned simple templates remain eligible.
        if (!options.skipCloud && isCloudEnabled() && !isDisposableTemplate(finalTemplate, pinnedIds)) {
            backupTemplateToCloud(finalTemplate).catch(console.error);
        }
    };

    const deleteTemplate = async (id: string) => {
        try {
            const templateToDelete = await queries.getTemplate(id);
            if (!templateToDelete) return;

            // [Centralized] 使用統一的物理刪除服務
            await cleanupService.fullTemplateCleanup(id);

            // 若雲端同步開啟，則提示同步訊息 (維持原有 UX)
            if (isCloudEnabled()) {
                showToast({ message: tApp('app_toast_sync_trash'), type: 'info' });
            }
        } catch (error) {
            console.error("Delete failed", error);
            showToast({ message: tApp('app_toast_delete_failed'), type: 'error' });
        }
    };

    // [Moved & Enhanced] Toggle Pin with Auto-Cleanup Logic
    const togglePin = async (id: string) => {
        const isUnpinning = pinnedIds.includes(id);
        const nextPinnedIds = isUnpinning ? pinnedIds.filter(pid => pid !== id) : [id, ...pinnedIds];

        setPinnedIds(nextPinnedIds);
        markSystemDirty();

        // [Auto Cleanup] If unpinning a "Simple Template" (Disposable), delete it.
        if (isUnpinning) {
            const template = await queries.getTemplate(id);
            if (template) {
                // Check if it qualifies as disposable based on the NEW pinned state (unpinned)
                if (isDisposableTemplate(template, nextPinnedIds)) {
                    await deleteTemplate(id);
                    showToast({ message: tApp('app_toast_disposable_removed'), type: 'info' });
                }
            }
        }
    };

    /**
     * 專供「搜尋結果選項」使用的釘選邏輯 (Only for search panel)
     * 此方法負責處理尚未入庫的遊戲 (Promote to Template)
     */
    const togglePinOption = async (option: GameOption) => {
        if (option.templateId) {
            await togglePin(option.templateId);
        } else {
            // 尚未入庫的搜尋結果 -> 先建立模板
            const newTemplate = createTemplateFromOption(option);
            await saveTemplate(newTemplate, { skipCloud: true });
            await togglePin(newTemplate.id);
        }
    };

    const restoreSystemTemplate = async (templateId: string) => {
        try {
            let shadowTemplate = await db.templates.get(templateId);
            if (!shadowTemplate) {
                shadowTemplate = await db.templates.where('sourceTemplateId').equals(templateId).first();
            }

            if (!shadowTemplate || !shadowTemplate.sourceTemplateId) return;

            const backupId = generateId();
            const backupTemplate: GameTemplate = {
                ...shadowTemplate,
                id: backupId,
                name: shadowTemplate.name,
                sourceTemplateId: undefined,
                updatedAt: Date.now(),
                cloudImageId: undefined,
                lastSyncedAt: undefined
            };

            const relatedSessions = await db.sessions.where('templateId').equals(shadowTemplate.id).toArray();
            const relatedImages = await db.images.where('relatedId').equals(shadowTemplate.id).toArray();

            await (db as any).transaction('rw', db.templates, db.sessions, db.images, db.templatePrefs, async () => {
                await db.templates.add(backupTemplate);
                for (const session of relatedSessions) {
                    await db.sessions.update(session.id, { templateId: backupId });
                }
                for (const img of relatedImages) {
                    await db.images.update(img.id, { relatedId: backupId });
                }
                const prefs = await db.templatePrefs.get(shadowTemplate!.id);
                if (prefs) {
                    await db.templatePrefs.put({ ...prefs, templateId: backupId });
                    await db.templatePrefs.delete(shadowTemplate!.id);
                }
                await db.templates.delete(shadowTemplate!.id);
            });

            if (isCloudEnabled()) {
                googleDriveService.softDeleteFolder(shadowTemplate.id, 'template').catch(console.error);
            }

            showToast({ message: tApp('app_toast_restore_builtin'), type: 'success' });

        } catch (error) {
            console.error("Restore failed", error);
            showToast({ message: tApp('app_toast_restore_failed'), type: 'error' });
        }
    };

    const deleteHistoryRecord = async (id: string) => {
        // [Optimistic UI] Step 1: Mask immediately — React will re-render and hide the item
        queries.setPendingDeleteHistoryIds(prev => [...prev, id]);
        showToast({ message: tApp('app_toast_history_deleted'), type: 'info' });

        // [Async Scheduling] Step 2: Defer heavy DB work to next event loop tick.
        // This ensures the browser paints the masked state BEFORE IndexedDB blocks the main thread.
        setTimeout(async () => {
            try {
                const record = await db.history.get(id);
                await deleteHistoryRecordWithSnapshot(id);
                await imageService.deleteImagesByRelatedId(id);

                if (isCloudEnabled() && record?.cloudFolderId) {
                    googleDriveService.softDeleteFolder(record.cloudFolderId, 'history').catch(console.error);
                }
            } catch (error) {
                console.error("Failed to delete history:", error);
            }
        }, 0);
    };

    const viewHistory = async (id: string | null) => {
        if (!id) {
            setViewingHistoryRecord(null);
            return;
        }
        try {
            const fullRecord = await getHistoryRecord(id);
            if (fullRecord) setViewingHistoryRecord(fullRecord);
        } catch (error) {
            console.error('Failed to load history record:', error);
            showToast({ message: tApp('app_toast_history_read_failed'), type: 'error' });
        }
    };

    const getSystemExportData = async () => {
        const players = await db.savedPlayers.toArray();
        const locations = await db.savedLocations.toArray();
        const customTemplates = await db.templates.toArray();
        const overrides: GameTemplate[] = [];
        const history = await getHistoryRecords();
        const activeSessions = await db.sessions.toArray();
        const bggGames = await db.bggGames.toArray();
        const templatePrefs = await db.templatePrefs.toArray();
        const weightConfigs = await db.weights.bulkGet(Object.values(SESSION_CONTEXT_WEIGHT_MODEL_IDS));

        return {
            preferences: {
                theme: themeMode,
                pinnedIds,
                newBadgeIds,
                zoomLevel: parseFloat(localStorage.getItem('app_zoom_level') || '1.0'),
                isEditMode: localStorage.getItem('app_edit_mode') !== 'false'
            },
            library: {
                players,
                locations
            },
            data: {
                templates: customTemplates,
                overrides: overrides,
                history: history,
                sessions: activeSessions
            },
            system: {
                bggGames,
                templatePrefs,
                sessionContextWeights: extractSessionContextWeights(weightConfigs)
            },
            timestamp: Date.now()
        };
    };

    const importSystemSettings = async (settings: any) => {
        try {
            if (settings.preferences) {
                const { theme, pinnedIds, newBadgeIds, zoomLevel, isEditMode } = settings.preferences;
                if (theme) {
                    restoreTheme(theme);
                }
                if (pinnedIds) {
                    setPinnedIds(pinnedIds);
                    localStorage.setItem('sm_pinned_ids', JSON.stringify(pinnedIds));
                }
                if (newBadgeIds) {
                    setNewBadgeIds(newBadgeIds);
                    localStorage.setItem('sm_new_badge_ids', JSON.stringify(newBadgeIds));
                }
                if (zoomLevel) localStorage.setItem('app_zoom_level', String(zoomLevel));
                if (isEditMode !== undefined) localStorage.setItem('app_edit_mode', String(isEditMode));
            }

            if (settings.library) {
                if (Array.isArray(settings.library.players)) {
                    await db.savedPlayers.bulkPut(settings.library.players);
                }
                if (Array.isArray(settings.library.locations)) {
                    await db.savedLocations.bulkPut(settings.library.locations);
                }
            }

            if (settings.system) {
                if (Array.isArray(settings.system.bggGames)) {
                    const localBggGames = await db.bggGames.toArray();
                    await db.bggGames.bulkPut(mergeBggGames(localBggGames, settings.system.bggGames));
                }
                if (Array.isArray(settings.system.templatePrefs)) {
                    const localTemplatePrefs = await db.templatePrefs.toArray();
                    await db.templatePrefs.bulkPut(mergeTemplatePrefs(localTemplatePrefs, settings.system.templatePrefs));
                }

                const sessionContextUpdates = getSessionContextWeightUpdates(settings.system.sessionContextWeights);
                for (const { id, value } of sessionContextUpdates) {
                    const existing = await db.weights.get(id);
                    if (existing) {
                        await db.weights.update(id, {
                            'weights.sessionContext': value,
                            updatedAt: Date.now()
                        });
                    } else {
                        await db.weights.put({
                            id,
                            weights: { sessionContext: value },
                            updatedAt: Date.now()
                        });
                    }
                }
            }
            console.log("System settings restored successfully");
        } catch (e) {
            console.error("Failed to restore settings", e);
        }
    };

    const importSession = async (session: GameSession) => {
        try {
            await db.sessions.put(session);
            showToast({ message: tApp('app_toast_import_session'), type: 'success' });
        } catch (e) {
            console.error("Failed to import session", e);
            showToast({ message: tApp('app_toast_import_failed'), type: 'error' });
        }
    };

    const importHistoryRecord = async (record: HistoryRecord) => {
        try {
            await putRestoredHistoryRecord(record);
            const activeConflict = await db.sessions.get(record.id);
            if (activeConflict) {
                await deleteSessionRecord(record.id);
                console.log("Cleaned up conflicting active session during history restore");
            }

            showToast({ message: tApp('app_toast_history_restored'), type: 'success' });
        } catch (e) {
            console.error("Failed to import history", e);
            showToast({ message: tApp('app_toast_restore_failed'), type: 'error' });
            throw e; // Bulk restore counts this play as failed.
        }
    };

    const importBgStatsData = async (data: BgStatsExport, links: ImportManualLinks): Promise<boolean> => {
        try {
            const count = await bgStatsImportService.importData(data, links, (msgKey) => {
            });
            showToast({ message: tApp('msg_import_success', { count }), type: 'success' });
            markSystemDirty();
            return true;
        } catch (e) {
            console.error("BG Stats Import Failed", e);
            showToast({ message: tApp('msg_import_failed'), type: 'error' });
            return false;
        }
    };

    const saveImage = async (blob: Blob, relatedId: string, type: 'template' | 'session') => {
        return await imageService.saveImage(blob, relatedId, type);
    };

    const loadImage = async (id: string) => {
        return await imageService.getImage(id);
    };

    return {
        searchQuery,
        setSearchQuery,

        // Data from Queries
        isLibraryLoading: queries.isLibraryLoading,
        templates: queries.templates,
        userTemplatesCount: queries.userTemplatesCount,
        systemTemplates: queries.systemTemplates,
        systemTemplatesCount: queries.systemTemplatesCount,
        systemOverrides: queries.systemOverrides,
        shareableTemplateIds: queries.shareableTemplateIds,

        // [NEW] Merged Options (renamed from Candidates)
        gameOptions: queries.gameOptions,
        isGameOptionsLoading: queries.gameOptionsLoaded === false,
        requestGameOptions,

        activeSessionIds: queries.activeSessionIds,
        activeSessions: queries.activeSessions, // [Update] Expose this!
        historyRecords: queries.historyRecords,
        isHistoryLoading: queries.historyLoaded === false,
        requestHistory,
        historyStatsRecords: queries.historyStatsRecords,
        historyDateFilter: queries.historyDateFilter,
        setHistoryDateFilter: queries.setHistoryDateFilter,
        historyGameEntries: queries.historyGameEntries,
        recentlyPlayedGames: queries.recentlyPlayedGames,
        historyCount: queries.historyCount,

        savedPlayers: queries.savedPlayers,
        savedPlayersAll: queries.savedPlayersAll || [],
        savedLocations: queries.savedLocations,

        getTemplate: queries.getTemplate,
        getBuiltinTemplateByShortId: queries.getBuiltinTemplateByShortId,
        getSessionPreview: queries.getSessionPreview,

        // Session Manager State
        currentSession: sessionManager.currentSession,
        activeTemplate: sessionManager.activeTemplate,
        sessionImage: sessionManager.sessionImage,
        sessionPlayerCount: sessionManager.sessionPlayerCount,

        // Global State
        newBadgeIds,
        pinnedIds,
        themeMode,
        isVoiceEnabled,
        viewingHistoryRecord,
        systemDirtyTime,
        isDbReady,

        // Actions
        startSession: sessionManager.startSession,
        resumeSession: sessionManager.resumeSession,
        resumeSessionById: sessionManager.resumeSessionById,
        discardSession: sessionManager.discardSession,
        discardSessionById: sessionManager.discardSessionById,
        clearAllActiveSessions: sessionManager.clearAllActiveSessions,
        updateSession: sessionManager.updateSession,
        resetSessionScores: sessionManager.resetSessionScores,
        exitSession: sessionManager.exitSession,
        saveToHistory: sessionManager.saveToHistory,
        updateActiveTemplate: sessionManager.updateActiveTemplate,
        setSessionImage: sessionManager.setSessionImage,
        updateSavedPlayer: sessionManager.updateSavedPlayer,

        setTemplates: () => { },
        toggleTheme,
        setTheme,
        toggleVoice: () => setIsVoiceEnabled(prev => !prev),
        togglePin,
        togglePinOption,
        clearNewBadges,
        updateSavedLocation: updateLocation,
        commitLocationStats,
        saveTemplate,
        deleteTemplate,
        restoreSystemTemplate,
        deleteHistoryRecord,
        viewHistory,
        saveImage,
        loadImage,
        getSystemExportData,
        importSystemSettings,
        importSession,
        importHistoryRecord,
        importBgStatsData
    };
};
