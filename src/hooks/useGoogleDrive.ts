
import { useState, useCallback, useEffect } from 'react';
import { clearCloudSession, ensureCloudSession } from '../services/cloud/cloudSession';
import { isOwnerEmail } from '../utils/ownerAccount';
import { googleDriveService, CloudFile, CloudResourceType, getAutoConnectPreference, setAutoConnectPreference } from '../services/googleDrive';
import { runGoogleDriveRestore } from '../services/cloud/googleDriveRestore';
import { extractCloudLocalId, getCloudUpdatedAt } from '../services/cloud/cloudMetadata';
import { systemSyncService } from '../services/systemSyncService';
import { useToast } from './useToast';
import { useCloudTranslation } from '../i18n/cloud';
import { GameTemplate, GameSession, HistoryRecord } from '../types';
import { googleAuth } from '../services/cloud/googleAuth';
import { isDisposableTemplate } from '../utils/templateUtils';
import { db } from '../db';
import { HistorySnapshotUnavailableError } from '../services/historySnapshots';

export const useGoogleDrive = () => {
    const [isSyncing, setIsSyncing] = useState(false);
    const [isConnected, setIsConnected] = useState(googleDriveService.isAuthorized);
    const [userEmail, setUserEmail] = useState<string | null>(localStorage.getItem('google_user_email'));

    // [Standardized] Initialize from shared helper
    const [isAutoConnectEnabled, setIsAutoConnectEnabled] = useState(getAutoConnectPreference);

    const { showToast } = useToast();
    const { t: tCloud } = useCloudTranslation();

    useEffect(() => {
        setIsConnected(googleDriveService.isAuthorized);
    }, []);

    useEffect(() => {
        if (isConnected) {
            googleAuth.fetchUserEmail().then(email => {
                setUserEmail(email);
                // The owner gets a device-bound session in the background, so owner tools keep
                // working after this Google token expires (no extra sign-in is shown).
                if (isOwnerEmail(email)) ensureCloudSession({ interactive: false }).catch(() => undefined);
            });
        } else {
            setUserEmail(null);
        }
    }, [isConnected]);

    // [Modified] Explicit Connect Function
    const connectToCloud = useCallback(async () => {
        try {
            await googleDriveService.signIn();
            setIsConnected(true);
            // Only enable auto-connect preference AFTER successful sign-in
            setIsAutoConnectEnabled(true);
            // [Fix] Sync state using shared helper
            setAutoConnectPreference(true);

            showToast({ message: tCloud('cloud_toast_connect_success'), type: 'success' });
            return true;
        } catch (e: any) {
            console.error("Manual connection failed:", e);

            setIsAutoConnectEnabled(false);
            setAutoConnectPreference(false);
            setIsConnected(false);

            if (e.error === 'popup_closed_by_user') {
                showToast({ message: tCloud('cloud_toast_cancel_login'), type: 'info' });
            } else {
                showToast({ message: tCloud('cloud_toast_connect_failed'), type: 'error' });
            }
            return false;
        }
    }, [showToast, tCloud]);

    // [Modified] Explicit Disconnect Function
    const disconnectFromCloud = useCallback(async () => {
        setIsAutoConnectEnabled(false);
        setAutoConnectPreference(false);
        await googleDriveService.signOut();
        // Disconnecting Google also signs this device out of the scoreboard Worker.
        clearCloudSession();
        setIsConnected(false);
        showToast({ message: tCloud('cloud_toast_disconnect_success'), type: 'info' });
    }, [showToast, tCloud]);

    const ensureConnection = async () => {
        // [Fix] Read directly from storage to avoid stale state in multiple hook instances
        const enabled = getAutoConnectPreference();
        if (!enabled) {
            throw new Error(tCloud('cloud_err_not_enabled'));
        }
        if (!googleDriveService.isAuthorized) {
            await googleDriveService.signIn();
            setIsConnected(true);
        }
    };

    const handleError = (error: any, actionKey: string) => {
        console.error(`${tCloud(actionKey as any)} Error:`, error);
        const errMsg = error.message || '';
        if (error.error === 'popup_closed_by_user') {
            showToast({ message: tCloud('cloud_toast_cancel_login'), type: 'info' });
        } else if (errMsg.includes('API has not been used') || errMsg.includes('is disabled')) {
            showToast({ message: tCloud('cloud_toast_api_disabled'), type: 'error' });
        } else if (error.status === 403 || error.status === 401) {
            setIsConnected(false);
            showToast({ message: tCloud('cloud_toast_auth_failed'), type: 'error' });
        } else {
            showToast({
                message: tCloud('cloud_toast_action_failed', {
                    action: tCloud(actionKey as any),
                    errMsg: errMsg || tCloud('sync_status_failed') // fallback to 'Failed'
                }),
                type: 'error'
            });
        }
    };

    const handleBackup = useCallback(async (template: GameTemplate): Promise<GameTemplate | null> => {
        // [Fix] Check preference directly
        if (!getAutoConnectPreference()) return null;

        setIsSyncing(true);
        try {
            await ensureConnection();
            showToast({ message: tCloud('cloud_toast_backing_up'), type: 'info' });
            const updatedTemplate = await googleDriveService.backupTemplate(template);
            if (!updatedTemplate) return null;
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_backup_success'), type: 'success' });
            return updatedTemplate;
        } catch (error: any) {
            handleError(error, "cloud_action_backup");
            return null;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const fetchFileList = useCallback(async (mode: 'active' | 'trash' = 'active', source: 'templates' | 'sessions' | 'history' = 'templates'): Promise<CloudFile[]> => {
        try {
            await ensureConnection();
            const files = await googleDriveService.listFiles(mode, source);
            setIsConnected(true);
            return files;
        } catch (error: any) {
            if (error.error !== 'popup_closed_by_user') {
                handleError(error, "cloud_action_fetch");
            }
            throw error;
        }
    }, [showToast, tCloud]);

    const restoreBackup = useCallback(async (fileId: string): Promise<GameTemplate> => {
        setIsSyncing(true);
        try {
            await ensureConnection();
            showToast({ message: tCloud('cloud_toast_restoring'), type: 'info' });
            // [Updated] Use new Smart Hydration method
            const template = await googleDriveService.restoreTemplate(fileId);
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_restore_success'), type: 'success' });
            return template;
        } catch (error: any) {
            handleError(error, "cloud_action_restore");
            throw error;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const restoreSessionBackup = useCallback(async (fileId: string): Promise<GameSession> => {
        setIsSyncing(true);
        try {
            await ensureConnection();
            showToast({ message: tCloud('cloud_toast_downloading'), type: 'info' });
            const session = await googleDriveService.getFileContent(fileId, 'session.json');
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_download_success'), type: 'success' });
            return session;
        } catch (error: any) {
            handleError(error, "cloud_action_download");
            throw error;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const restoreHistoryBackup = useCallback(async (fileId: string): Promise<HistoryRecord> => {
        setIsSyncing(true);
        try {
            await ensureConnection();
            showToast({ message: tCloud('cloud_toast_downloading_history'), type: 'info' });
            const record = await googleDriveService.getFileContent(fileId, 'session.json');
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_download_success'), type: 'success' });
            return record;
        } catch (error: any) {
            handleError(error, "cloud_action_download");
            throw error;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const restoreFromTrash = useCallback(async (folderId: string, type: CloudResourceType): Promise<boolean> => {
        setIsSyncing(true);
        try {
            await ensureConnection();
            await googleDriveService.restoreFolder(folderId, type);
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_restore_folder_success'), type: 'success' });
            return true;
        } catch (error: any) {
            handleError(error, "cloud_action_restore");
            return false;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    // [UPDATED] Return Blob instead of string
    const downloadCloudImage = useCallback(async (fileId: string, signal?: AbortSignal): Promise<Blob | null> => {
        if (signal?.aborted) return null;
        setIsSyncing(true);
        try {
            await ensureConnection();
            if (signal?.aborted) return null;
            showToast({ message: tCloud('cloud_toast_downloading_image'), type: 'info' });
            const blob = await googleDriveService.downloadImage(fileId, signal);
            if (signal?.aborted) return null;
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_image_success'), type: 'success' });
            return blob;
        } catch (error: any) {
            if (!signal?.aborted) handleError(error, "cloud_action_download_image");
            return null;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const deleteCloudFile = useCallback(async (fileId: string): Promise<boolean> => {
        setIsSyncing(true);
        try {
            await ensureConnection();
            showToast({ message: tCloud('cloud_toast_deleting'), type: 'info' });
            await googleDriveService.deleteFile(fileId);
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_delete_success'), type: 'success' });
            return true;
        } catch (error: any) {
            handleError(error, "cloud_action_delete");
            return false;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const emptyTrash = useCallback(async (type?: CloudResourceType): Promise<boolean> => {
        setIsSyncing(true);
        try {
            await ensureConnection();
            showToast({
                message: type ? tCloud('cloud_toast_emptying_trash_category') : tCloud('cloud_toast_emptying_trash_all'),
                type: 'info'
            });
            await googleDriveService.emptyTrash(type);
            setIsConnected(true);
            showToast({ message: tCloud('cloud_toast_trash_empty_success'), type: 'success' });
            return true;
        } catch (error: any) {
            handleError(error, "cloud_action_empty");
            return false;
        } finally {
            setIsSyncing(false);
        }
    }, [showToast, tCloud]);

    const silentSystemBackup = useCallback(async (data: any): Promise<void> => {
        if (!getAutoConnectPreference()) return;
        if (!googleDriveService.isAuthorized) return;
        try {
            // [Note] 自動背景備份目前不執行合併邏輯，僅在上傳單一設定檔時使用。
            // 真正的完整系統備份與合併現在由 performFullBackup 負責。
            const { data: rawData, ...settingsOnly } = data; // Only save preferences
            await googleDriveService.saveSystemData('settings_backup.json', settingsOnly);
        } catch (e) {
            console.warn("Silent settings backup failed:", e);
        }
    }, []);

    // [Full Backup] Smart Skip Logic: Cloud.ts >= Local.ts -> Skip
    const performFullBackup = useCallback(async (
        onGetLocalData: () => Promise<any>,
        onProgress: (count: number, total: number) => void,
        onError: (failedItems: string[]) => void,
        onItemSuccess?: (type: 'template' | 'history' | 'session', item: any) => void
    ): Promise<{ success: number, skipped: number, failed: number }> => {
        setIsSyncing(true);
        let successCount = 0;
        let skippedCount = 0;
        const failedItems: string[] = [];
        let missingSnapshots = 0;

        try {
            await ensureConnection();
            await googleDriveService.ensureAppStructure();

            // Fetch local data directly inside the sync routine
            const localData = await onGetLocalData();
            const templates: GameTemplate[] = localData.data.templates || [];
            const history: HistoryRecord[] = localData.data.history || [];
            const sessions: GameSession[] = localData.data.sessions || [];
            const overrides: GameTemplate[] = localData.data.overrides || [];

            const { templates: cloudTemplates, history: cloudHistory, active: cloudActive } =
                await googleDriveService.listBackupFolders();

            const createMap = (files: CloudFile[]) => {
                const map = new Map<string, CloudFile>();
                files.forEach(f => {
                    const uuid = extractCloudLocalId(f.name, true);
                    if (uuid !== null) map.set(uuid, f);
                });
                return map;
            };

            const templateMap = createMap(cloudTemplates);
            const historyMap = createMap(cloudHistory);
            const activeMap = createMap(cloudActive);

            const allTemplates = [...templates, ...overrides];

            const total = allTemplates.length + history.length + sessions.length + 1; // +1 for settings
            let processed = 0;
            let lastReportTime = 0; // [Optimization] Throttle UI updates

            // Initial Update
            onProgress(0, total);

            // [Optimization] Concurrency Pool Runner
            // Allows us to process multiple items in parallel but limited by concurrency.
            // Skipped items resolve immediately, freeing up a slot for the next item.
            const runWithConcurrency = async <T>(
                items: T[],
                concurrency: number,
                fn: (item: T) => Promise<void>
            ) => {
                const executing = new Set<Promise<void>>();
                for (const item of items) {
                    const p = fn(item).then(() => { executing.delete(p); });
                    executing.add(p);
                    if (executing.size >= concurrency) {
                        await Promise.race(executing);
                    }
                }
                await Promise.all(executing);
            };

            const processItem = async (task: () => Promise<void | false>, name: string, isSkipped: boolean = false) => {
                try {
                    // false means a queued record was retired, not a successful write.
                    if (isSkipped || (await task()) === false) {
                        isSkipped = true;
                        skippedCount++;
                    } else {
                        successCount++;
                    }
                } catch (e) {
                    console.error(`Backup failed for ${name}:`, e);
                    if (e instanceof HistorySnapshotUnavailableError) missingSnapshots++;
                    failedItems.push(name);
                } finally {
                    processed++;

                    // [Optimization] Throttle progress updates to avoid freezing the UI when skipping many files
                    const now = Date.now();
                    // Update if:
                    // 1. Not skipped (Action happened, keep user informed)
                    // 2. OR > 200ms passed since last update (Throttle skips)
                    // 3. OR it's the last item (Ensure 100%)
                    if (!isSkipped || now - lastReportTime > 200 || processed === total) {
                        onProgress(processed, total);
                        lastReportTime = now;
                    }
                }
            };

            const CHUNK_SIZE = 3; // Max active uploads

            // 2a. Process Templates (Concurrency Pool)
            await runWithConcurrency(allTemplates, CHUNK_SIZE, async (t) => {
                // [Fix] Automatically skip disposable (simple) templates to avoid cluttering cloud
                if (isDisposableTemplate(t)) {
                    return processItem(async () => { }, t.name, true);
                }

                const cloudInfo = templateMap.get(t.id);

                // Skip Logic: If cloud exists AND cloud ts >= local ts
                let isUpToDate = false;
                if (cloudInfo && t.updatedAt) {
                    const cloudTime = getCloudUpdatedAt(cloudInfo);
                    if (cloudTime >= t.updatedAt) {
                        isUpToDate = true;
                    }
                    console.log(`[Backup Debug] Template ${t.name} - Local: ${t.updatedAt}, Cloud: ${cloudTime}, isUpToDate: ${isUpToDate}`);
                }

                if (isUpToDate) {
                    if (t.updatedAt) {
                        await db.templates.update(t.id, { lastSyncedAt: t.updatedAt });
                    }
                    return processItem(async () => { }, t.name, true);
                }

                return processItem(async () => {
                    const updatedT = await googleDriveService.backupTemplate(t, null, cloudInfo?.id, cloudInfo?.name);
                    if (!updatedT) return false;
                    // [Fix] Update lastSyncedAt locally to hide the pending upload icon
                    await db.templates.update(t.id, { lastSyncedAt: Date.now() });
                    if (onItemSuccess) onItemSuccess('template', updatedT);
                }, t.name, false);
            });

            // 2b. Process History (Concurrency Pool)
            await runWithConcurrency(history, CHUNK_SIZE, async (h) => {
                const cloudInfo = historyMap.get(h.id);

                // [Change] Use updatedAt for history comparison
                let isUpToDate = false;
                const localTime = h.updatedAt || h.endTime;
                if (cloudInfo && localTime) {
                    const cloudTime = getCloudUpdatedAt(cloudInfo);
                    if (cloudTime >= localTime) {
                        isUpToDate = true;
                    }
                    console.log(`[Backup Debug] History ${h.gameName} - Local: ${localTime}, Cloud: ${cloudTime}, isUpToDate: ${isUpToDate}`);
                }

                return processItem(async () => {
                    const backup = await googleDriveService.backupHistoryRecord(h, cloudInfo?.id, cloudInfo?.name);
                    if (!backup) return false;
                    const { updatedRecord } = backup;
                    
                    // [Update] Consolidate metadata updates
                    const updateData: any = {};
                    if (updatedRecord.photoCloudIds && Object.keys(updatedRecord.photoCloudIds).length > 0) {
                        updateData.photoCloudIds = updatedRecord.photoCloudIds;
                    }

                    // Always update updatedAt if it changed or to ensure sync status is marked
                    // For History, we don't have lastSyncedAt, but we can update updatedAt to cloud ts
                    if (Object.keys(updateData).length > 0) {
                        await db.history.update(h.id, updateData);
                    }

                    // An old Active listing may now refer to the retained History folder.
                    const staleActiveFile = activeMap.get(h.id);
                    if (staleActiveFile) {
                        await googleDriveService.cleanupStaleActiveSessionFolder(staleActiveFile.id, backup.folderId)
                            .catch(err => console.warn("Failed to cleanup stale active session", err));
                    }
                }, `${h.gameName} (${new Date(h.endTime).toLocaleDateString()})`, isUpToDate);
            });

            // 2c. Process Active Sessions (Concurrency Pool)
            await runWithConcurrency(sessions, CHUNK_SIZE, async (s) => {
                const cloudInfo = activeMap.get(s.id);
                const templateName = allTemplates.find(t => t.id === s.templateId)?.name || tCloud('cloud_unknown_game');

                // [Comparison Logic Added] Check lastUpdatedAt
                let isUpToDate = false;
                const localTime = s.lastUpdatedAt || s.startTime;
                if (cloudInfo && localTime) {
                    const cloudTime = getCloudUpdatedAt(cloudInfo);
                    if (cloudTime >= localTime) {
                        isUpToDate = true;
                    }
                    console.log(`[Backup Debug] Session ${templateName} - Local: ${localTime}, Cloud: ${cloudTime}, isUpToDate: ${isUpToDate}`);
                }

                return processItem(async () => {
                    const backup = await googleDriveService.backupActiveSession(s, templateName, cloudInfo?.id, cloudInfo?.name);
                    if (!backup) return false;
                    const { updatedSession } = backup;
                    
                    const updateData: any = {};
                    if (updatedSession.photoCloudIds && Object.keys(updatedSession.photoCloudIds).length > 0) {
                        updateData.photoCloudIds = updatedSession.photoCloudIds;
                    }
                    
                    if (Object.keys(updateData).length > 0) {
                        await db.sessions.update(s.id, updateData);
                    }
                }, tCloud('cloud_active_session_prefix', { id: s.id.slice(0, 8) }), isUpToDate);
            });

            // 2d. Process System Settings (Merge & Upload via Service)
            try {
                const uploaded = await systemSyncService.mergeAndBackupSystemSettings(localData);
                if (uploaded === false) skippedCount++;
                else successCount++;
            } catch (e) {
                console.warn("Settings backup failed", e);
                failedItems.push(tCloud('cloud_system_settings'));
            } finally {
                processed++;
                // Always update for the last item (Settings)
                onProgress(processed, total);
            }

            if (failedItems.length > 0) {
                onError(failedItems);
            }
            if (missingSnapshots > 0) {
                showToast({ message: tCloud('cloud_toast_history_snapshot_missing', { count: missingSnapshots }), type: 'warning' });
            }

        } catch (e: any) {
            handleError(e, "cloud_action_full_backup_init");
        } finally {
            setIsSyncing(false);
        }
        return { success: successCount, skipped: skippedCount, failed: failedItems.length };
    }, [showToast, tCloud]);

    // [Full Restore] Smart Skip Logic: Local.ts >= Cloud.ts -> Skip
    const performFullRestore = useCallback(async (
        // [Update] Added sessions map to input signature
        localMeta: { templates: Map<string, number>, history: Map<string, number>, sessions: Map<string, number> },
        onProgress: (count: number, total: number) => void,
        onError: (failedItems: string[]) => void,
        onItemRestored: (type: 'template' | 'history' | 'session', item: any) => Promise<void>,
        onSettingsRestored?: (settings: any) => void
    ): Promise<{ success: number, skipped: number, failed: number }> => {
        return runGoogleDriveRestore({
            localMeta, onProgress, onError, onItemRestored, onSettingsRestored,
            ensureConnection, handleError, setIsSyncing
        });
    }, [showToast, tCloud]);

    return {
        handleBackup,
        fetchFileList,
        restoreBackup,
        restoreSessionBackup,
        restoreHistoryBackup,
        restoreFromTrash,
        downloadCloudImage,
        deleteCloudFile,
        emptyTrash,
        connectToCloud,      // Exposed
        disconnectFromCloud, // Exposed
        isSyncing,
        isConnected,
        userEmail,           // Exposed userEmail
        isAutoConnectEnabled,
        silentSystemBackup,
        performFullBackup,
        performFullRestore, // [New]
        isMockMode: false
    };
};
