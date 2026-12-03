
import { GameTemplate, GameSession, HistoryRecord } from '../types';
import { googleAuth } from './cloud/googleAuth';
import { googleDriveClient } from './cloud/googleDriveClient';
import { CloudFile, CloudResourceType } from './cloud/types';
import { imageService } from './imageService';
import { backupSessionPhotos, restoreSessionPhotos } from './cloud/googleDrivePhotos';
import { DATA_LIMITS } from '../dataLimits';
import { db } from '../db';
import { getHistoryRecord, HistorySnapshotUnavailableError } from './historySnapshots';
import { latestBackupRecord, queueRecordBackup } from './cloud/recordBackupQueue';
import { readBackupFolderFiles, type BackupFolderFiles } from './cloud/backupFolderFiles';
import { resolveDriveAppFolders, listDriveFoldersInParents } from './cloud/driveFolderQueries';

export type { CloudFile, CloudResourceType };

// [Config] LocalStorage Key
const AUTO_CONNECT_KEY = 'google_drive_auto_connect';

// [Standardized Helpers]
// Central source of truth for cloud sync preference.

export const getAutoConnectPreference = (): boolean => {
    return localStorage.getItem(AUTO_CONNECT_KEY) === 'true';
};

export const setAutoConnectPreference = (enabled: boolean): void => {
    localStorage.setItem(AUTO_CONNECT_KEY, String(enabled));
};

class GoogleDriveService {

    // Folder ID Cache
    private appRootId: string | null = null;
    private structureTask: Promise<void> | null = null;
    private connectionRevision = 0;
    private trashIds: Record<CloudResourceType, string | null> = {
        template: null,
        active: null,
        history: null
    };

    public systemFolderId: string | null = null;
    public activeFolderId: string | null = null;
    public historyFolderId: string | null = null;
    public templatesFolderId: string | null = null;

    public get isAuthorized(): boolean {
        return googleAuth.isAuthorized;
    }

    public async signIn(options: { prompt?: string } = {}): Promise<string> {
        return googleAuth.signIn(options);
    }

    public async signOut(): Promise<void> {
        // Clear Cache
        this.connectionRevision++;
        this.structureTask = null;
        this.appRootId = null;
        this.trashIds = { template: null, active: null, history: null };
        this.systemFolderId = null;
        this.activeFolderId = null;
        this.historyFolderId = null;
        this.templatesFolderId = null;
        await googleAuth.signOut();
    }

    // --- Folder Management ---

    private assertConnection(revision: number): void {
        if (revision !== this.connectionRevision) throw new Error('Drive connection changed');
    }

    private async getAppRoot(): Promise<string> {
        if (this.appRootId) return this.appRootId;
        const revision = this.connectionRevision;
        let root = await googleDriveClient.findFile('BoardGameScorePad', 'root', 'application/vnd.google-apps.folder');
        this.assertConnection(revision);
        if (!root) root = await googleDriveClient.createFolder('BoardGameScorePad');
        this.assertConnection(revision);
        this.appRootId = root.id;
        return root.id;
    }

    private async getTrashFolder(type: CloudResourceType): Promise<string> {
        if (this.trashIds[type]) return this.trashIds[type]!;
        const revision = this.connectionRevision;

        const rootId = await this.getAppRoot();

        let folderName = '_Trash';
        if (type === 'template') folderName = '_Trash_Templates';
        if (type === 'active') folderName = '_Trash_Active';
        if (type === 'history') folderName = '_Trash_History';

        let trash = await googleDriveClient.findFile(folderName, rootId, 'application/vnd.google-apps.folder');
        this.assertConnection(revision);
        if (!trash) trash = await googleDriveClient.createFolder(folderName, rootId);
        this.assertConnection(revision);
        this.trashIds[type] = trash.id;
        return trash.id;
    }

    public async ensureAppStructure(): Promise<void> {
        if (this.systemFolderId && this.activeFolderId && this.historyFolderId && this.templatesFolderId) return;
        if (this.structureTask) return this.structureTask;
        const revision = this.connectionRevision;
        const task = (async () => {
            if (!this.isAuthorized) await this.signIn();
            this.assertConnection(revision);
            const rootId = await this.getAppRoot();
            const folders = await resolveDriveAppFolders(rootId, () => this.assertConnection(revision));
            this.assertConnection(revision);
            this.systemFolderId = folders._System;
            this.activeFolderId = folders._Active;
            this.historyFolderId = folders._History;
            this.templatesFolderId = folders._Templates;
        })();
        this.structureTask = task;
        try {
            await task;
        } finally {
            if (this.structureTask === task) this.structureTask = null;
        }
    }

    // --- App Business Logic ---

    public async listFiles(mode: 'active' | 'trash' = 'active', source: 'templates' | 'sessions' | 'history' = 'templates'): Promise<CloudFile[]> {
        if (!this.isAuthorized) await this.signIn();
        await this.ensureAppStructure();

        let targetType: CloudResourceType = 'template';
        if (source === 'sessions') targetType = 'active';
        if (source === 'history') targetType = 'history';

        let parentId;
        if (mode === 'trash') {
            parentId = await this.getTrashFolder(targetType);
        } else {
            if (targetType === 'active') parentId = this.activeFolderId;
            else if (targetType === 'history') parentId = this.historyFolderId;
            else parentId = this.templatesFolderId || await this.getAppRoot();
        }

        if (!parentId) return [];

        let query = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
        if (mode === 'active' && targetType === 'template') {
            query += ` and name != '_Trash_Templates' and name != '_Trash_Active' and name != '_Trash_History' and name != '_Trash' and name != '_System' and name != '_Active' and name != '_History' and name != '_Templates'`;
        }

        return googleDriveClient.fetchAllItems(query, 'files(id, name, createdTime, appProperties)');
    }

    public async listFoldersInParent(parentId: string): Promise<CloudFile[]> {
        const query = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
        return googleDriveClient.fetchAllItems(query, 'files(id, name, createdTime, appProperties)');
    }

    public async listBackupFolders(): Promise<{ templates: CloudFile[], history: CloudFile[], active: CloudFile[] }> {
        await this.ensureAppStructure();
        const { templatesFolderId, historyFolderId, activeFolderId } = this;
        if (!templatesFolderId || !historyFolderId || !activeFolderId) throw new Error('Directories not initialized');
        const groups = await listDriveFoldersInParents([templatesFolderId, historyFolderId, activeFolderId]);
        return {
            templates: groups.get(templatesFolderId)!,
            history: groups.get(historyFolderId)!,
            active: groups.get(activeFolderId)!,
        };
    }

    /**
     * Smart Restore for Game Template
     */
    public async restoreTemplate(folderId: string): Promise<GameTemplate> {
        if (!this.isAuthorized) await this.signIn();

        const template = await this.getFileContent(folderId, 'data.json');

        if (template.imageId) {
            const localImage = await imageService.getImage(template.imageId);

            if (localImage) {
                template.hasImage = true;
            } else {
                const imageFileId = template.cloudImageId;
                if (imageFileId) {
                    try {
                        const blob = await googleDriveClient.downloadBlob(imageFileId);
                        await imageService.saveImage(blob, template.id, 'template', template.imageId);
                        template.hasImage = true;
                    } catch (e) {
                        console.warn(`[Smart Hydration] Failed to download image ${imageFileId}`, e);
                    }
                }
            }
        }
        return template;
    }

    public async backupTemplate(template: GameTemplate, _unused?: any, knownFolderId?: string, existingFolderName?: string): Promise<GameTemplate | null> {
        return queueRecordBackup(`template:${template.id}`, async () => {
            const readLatest = async () => await db.templates.get(template.id) || await db.builtins.get(template.id);
            const latest = await latestBackupRecord(template, readLatest, value => value.updatedAt ?? value.createdAt);
            if (!latest) return null;
            return this.backupTemplateNow(latest, knownFolderId, existingFolderName, readLatest);
        });
    }

    private async backupTemplateNow(
        template: GameTemplate, knownFolderId: string | undefined, existingFolderName: string | undefined,
        readLatest: () => Promise<GameTemplate | undefined>,
    ): Promise<GameTemplate | null> {
        if (!this.isAuthorized) await this.signIn();
        await this.ensureAppStructure();
        const parentId = this.templatesFolderId || await this.getAppRoot();

        const targetFolderName = `${template.name.trim()}_${template.id}`;
        let gameFolderId = knownFolderId;

        if (!gameFolderId) {
            let gameFolder = await googleDriveClient.findFile(targetFolderName, parentId, 'application/vnd.google-apps.folder');
            if (!gameFolder) {
                gameFolder = await googleDriveClient.createFolder(targetFolderName, parentId);
            }
            gameFolderId = gameFolder.id;
        }

        let folderFiles: BackupFolderFiles | undefined;
        try {
            folderFiles = await readBackupFolderFiles(gameFolderId);
        } catch (e) {
            console.warn('Failed to list template backup files', e);
        }
        const imageFiles = (folderFiles?.files || []).filter(file => file.mimeType?.startsWith('image/'));
        let uploadedImageId = template.cloudImageId;
        let canCleanupImages = folderFiles !== undefined;

        // Resolve/upload the replacement first; old images remain until JSON and metadata commit.
        if (template.imageId) {
            try {
                const currentFilename = `${template.imageId}.jpg`;
                let alreadyExists = false;
                for (const file of imageFiles) {
                    if (file.name === currentFilename) {
                        alreadyExists = true;
                        uploadedImageId = file.id;
                    }
                }
                if (!alreadyExists) {
                    const localImg = await imageService.getImage(template.imageId);
                    if (localImg && localImg.blob) {
                        const mimeType = localImg.mimeType || 'image/jpeg';
                        const uploadedFile = await googleDriveClient.uploadFileToFolder(
                            gameFolderId, currentFilename, mimeType, localImg.blob,
                            folderFiles?.idFor(currentFilename, mimeType),
                        );
                        if (!uploadedFile.id) throw new Error('Template image upload returned no file ID');
                        uploadedImageId = uploadedFile.id;
                    } else {
                        canCleanupImages = false;
                    }
                }
            } catch (e) {
                canCleanupImages = false;
                console.warn("Failed to manage template background image", e);
            }
        } else if (folderFiles) {
            uploadedImageId = undefined;
        }

        const updatedTemplate = { ...template, cloudImageId: uploadedImageId };
        const jsonContent = JSON.stringify(updatedTemplate, null, 2);
        if (!await readLatest()) return null;
        await googleDriveClient.uploadFileToFolder(
            gameFolderId, 'data.json', 'application/json', jsonContent,
            folderFiles?.idFor('data.json', 'application/json'),
        );
        await googleDriveClient.updateFileMetadata(gameFolderId, {
            ...(existingFolderName && existingFolderName !== targetFolderName ? { name: targetFolderName } : {}),
            appProperties: {
                ...(template.updatedAt ? { originalUpdatedAt: String(template.updatedAt) } : {}),
                localUuid: template.id,
            },
        });
        if (canCleanupImages) {
            try {
                for (const file of imageFiles) {
                    if (file.id !== uploadedImageId) await googleDriveClient.trashFile(file.id);
                }
            } catch (e) {
                console.warn('Failed to cleanup old template images', e);
            }
        }

        return updatedTemplate;
    }

    public async backupHistoryRecord(record: HistoryRecord, knownFolderId?: string, existingFolderName?: string): Promise<{ folderId: string, updatedRecord: HistoryRecord } | null> {
        return queueRecordBackup(record.id, async () => {
            const readLatest = () => getHistoryRecord(record.id);
            const latest = await latestBackupRecord(record, readLatest, value => value.updatedAt ?? value.endTime);
            if (!latest) return null;
            // A play without its scoreboard must not replace a complete cloud copy.
            if (latest.snapshotUnavailable) throw new HistorySnapshotUnavailableError(latest.id);
            record = latest;
            if (!this.isAuthorized) await this.signIn();
            await this.ensureAppStructure();
            if (!this.historyFolderId) throw new Error("History folder not found");

            const targetFolderName = `${record.gameName.trim()}_${record.id}`;
            let folderId = knownFolderId;

            if (!folderId) {
                let folder = await googleDriveClient.findFile(targetFolderName, this.historyFolderId, 'application/vnd.google-apps.folder');
                if (!folder) {
                    folder = await googleDriveClient.createFolder(targetFolderName, this.historyFolderId);
                }
                folderId = folder.id;
            }
            const targetFolderId = folderId;
            let recordToSave = record;
            const cloudIds = await backupSessionPhotos(targetFolderId, record.photos, record.photoCloudIds, record.photoContentIds, async (cloudIds, jsonFileId) => {
                if (!await db.history.get(record.id)) return false;
                recordToSave = { ...record, photoCloudIds: cloudIds };
                await googleDriveClient.uploadFileToFolder(targetFolderId, 'session.json', 'application/json', JSON.stringify(recordToSave, null, 2), jsonFileId);
                await googleDriveClient.updateFileMetadata(targetFolderId, {
                    ...(existingFolderName && existingFolderName !== targetFolderName ? { name: targetFolderName } : {}),
                    appProperties: { originalUpdatedAt: String(record.updatedAt ?? record.endTime), localUuid: record.id }
                });
            });

            if (!cloudIds) return null;
            return { folderId: targetFolderId, updatedRecord: recordToSave };
        });
    }

    public async backupActiveSession(session: GameSession, templateName: string, knownFolderId?: string, existingFolderName?: string): Promise<{ folderId: string, updatedSession: GameSession } | null> {
        return queueRecordBackup(session.id, async () => {
            const readLatest = async () => {
                const stored = await db.sessions.get(session.id);
                return stored?.status === 'active' ? stored : undefined;
            };
            const latest = await latestBackupRecord(session, readLatest, value => value.lastUpdatedAt ?? value.startTime);
            if (!latest) return null;
            session = latest;
            if (!this.isAuthorized) await this.signIn();
            await this.ensureAppStructure();
            if (!this.activeFolderId) throw new Error("Active folder not found");

            const targetFolderName = `${templateName.trim()}_${session.id}`;
            let folderId = knownFolderId;

            if (!folderId) {
                let folder = await googleDriveClient.findFile(targetFolderName, this.activeFolderId, 'application/vnd.google-apps.folder');
                if (!folder) {
                    folder = await googleDriveClient.createFolder(targetFolderName, this.activeFolderId);
                }
                folderId = folder.id;
            }
            const targetFolderId = folderId;
            let sessionToSave = session;
            const cloudIds = await backupSessionPhotos(targetFolderId, session.photos, session.photoCloudIds, session.photoContentIds, async (cloudIds, jsonFileId) => {
                if (!await readLatest()) return false;
                sessionToSave = { ...session, photoCloudIds: cloudIds };
                await googleDriveClient.uploadFileToFolder(targetFolderId, 'session.json', 'application/json', JSON.stringify(sessionToSave, null, 2), jsonFileId);
                await googleDriveClient.updateFileMetadata(targetFolderId, {
                    ...(existingFolderName && existingFolderName !== targetFolderName ? { name: targetFolderName } : {}),
                    appProperties: { originalUpdatedAt: String(session.lastUpdatedAt ?? session.startTime), localUuid: session.id }
                });
            });

            if (!cloudIds) return null;
            return { folderId: targetFolderId, updatedSession: sessionToSave };
        });
    }

    // --- Utility Methods ---

    public async saveSystemData(filename: string, data: any, knownFileId?: string | null): Promise<void> {
        await this.ensureAppStructure();
        if (!this.systemFolderId) throw new Error("System folder not found");
        const jsonContent = JSON.stringify(data, null, 2);
        // A settings union belongs to the file that was read, not a newly replaced file.
        await googleDriveClient.uploadFileToFolder(this.systemFolderId, filename, 'application/json', jsonContent, knownFileId, false);
    }

    public async createActiveSessionFolder(sessionName: string, sessionId: string): Promise<string> {
        await this.ensureAppStructure();
        if (!this.activeFolderId) throw new Error("Active folder not found");
        const folderName = `${sessionName.trim()}_${sessionId}`;
        let folder = await googleDriveClient.findFile(folderName, this.activeFolderId, 'application/vnd.google-apps.folder');
        if (!folder) folder = await googleDriveClient.createFolder(folderName, this.activeFolderId);
        return folder.id;
    }

    public async uploadFileToFolder(folderId: string, name: string, mimeType: string, body: string): Promise<void> {
        await googleDriveClient.uploadFileToFolder(folderId, name, mimeType, body);
    }

    public async moveSessionToHistory(sessionFolderId: string): Promise<void> {
        await this.ensureAppStructure();
        if (!this.activeFolderId || !this.historyFolderId) throw new Error("Directories not initialized");
        await googleDriveClient.moveFile(sessionFolderId, this.activeFolderId, this.historyFolderId);
    }

    /** Cleanup uses physical IDs and a live parent check, never a cached category. */
    public async cleanupStaleActiveSessionFolder(folderId: string, retainedHistoryFolderId: string): Promise<void> {
        if (folderId === retainedHistoryFolderId || !this.isAuthorized) return;
        await this.ensureAppStructure();
        const activeFolderId = this.activeFolderId;
        if (!activeFolderId) return;

        const folder = await googleDriveClient.getFile(folderId, 'id, parents, trashed');
        if (folder.trashed || !folder.parents?.includes(activeFolderId)) return;

        const trashId = await this.getTrashFolder('active');
        // Do not auto-resolve/remove a newly acquired History parent during a move.
        await googleDriveClient.moveFile(folderId, activeFolderId, trashId);
        this.cleanupTrashLimit(trashId);
    }

    public async softDeleteFolder(folderId: string, type: CloudResourceType): Promise<void> {
        if (!this.isAuthorized) return;
        await this.ensureAppStructure();

        let resolvedFolderId = folderId;

        // [Robust Resolution] Resolve the cloud folder ID via tag, then name fallback
        const parentIdMap: Record<CloudResourceType, string | null> = {
            template: this.templatesFolderId,
            active: this.activeFolderId,
            history: this.historyFolderId,
        };
        const parentId = parentIdMap[type];

        if (parentId) {
            // 1. Tag-based search (preferred)
            const foundByTag = await googleDriveClient.findFileByProperty('localUuid', folderId, parentId);
            if (foundByTag) {
                resolvedFolderId = foundByTag.id;
            } else {
                // 2. Name convention fallback (backward compatibility)
                const query = `'${parentId}' in parents and name contains '_${folderId}' and trashed = false`;
                const foundByName = await googleDriveClient.fetchAllItems(query, 'files(id)');
                if (foundByName && foundByName.length > 0) {
                    resolvedFolderId = foundByName[0].id;
                }
            }
        }

        const trashId = await this.getTrashFolder(type);
        
        // Use atomic move (no sourceParentId needed)
        await googleDriveClient.moveFile(resolvedFolderId, undefined, trashId);
        this.cleanupTrashLimit(trashId);
    }

    public async restoreFolder(folderId: string, type: CloudResourceType): Promise<void> {
        if (!this.isAuthorized) await this.signIn();
        await this.ensureAppStructure();

        let targetParentId;
        if (type === 'active') targetParentId = this.activeFolderId;
        else if (type === 'history') targetParentId = this.historyFolderId;
        else targetParentId = this.templatesFolderId || await this.getAppRoot();

        if (targetParentId) {
            // Use atomic move (no sourceParentId needed)
            await googleDriveClient.moveFile(folderId, undefined, targetParentId);
        }
    }

    public async deleteFile(fileId: string): Promise<boolean> {
        await googleDriveClient.deleteFile(fileId);
        return true;
    }

    public async emptyTrash(type?: CloudResourceType): Promise<void> {
        if (!this.isAuthorized) await this.signIn();

        let idsToCheck: string[] = [];

        if (type) {
            const trashId = await this.getTrashFolder(type);
            idsToCheck.push(trashId);
        } else {
            // Default: Check all if not specified (backward compatibility)
            const trashTempId = await this.getTrashFolder('template');
            const trashActiveId = await this.getTrashFolder('active');
            const trashHistoryId = await this.getTrashFolder('history');
            idsToCheck = Array.from(new Set([trashTempId, trashActiveId, trashHistoryId]));
        }

        const promises = idsToCheck.map(async (trashId) => {
            const query = `'${trashId}' in parents and trashed = false`;
            const files = await googleDriveClient.fetchAllItems(query, 'files(id)');
            return Promise.all(files.map((f: any) => googleDriveClient.deleteFile(f.id)));
        });

        await Promise.all(promises);
    }

    private async cleanupTrashLimit(trashFolderId: string) {
        try {
            const query = `'${trashFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
            const files = await googleDriveClient.fetchAllItems(query, 'files(id, createdTime)');
            files.sort((a: any, b: any) => new Date(b.createdTime).getTime() - new Date(a.createdTime).getTime());

            if (files.length > DATA_LIMITS.CLOUD.TRASH_RETENTION_COUNT) {
                const toDelete = files.slice(DATA_LIMITS.CLOUD.TRASH_RETENTION_COUNT);
                const promises = toDelete.map((f: any) => googleDriveClient.deleteFile(f.id));
                await Promise.all(promises);
            }
        } catch (e) {
            console.warn("Trash cleanup failed", e);
        }
    }

    public async getFileContent(folderId: string, filename: string = 'data.json'): Promise<any> {
        if (!this.isAuthorized) await this.signIn();
        const file = await googleDriveClient.findFile(filename, folderId, 'application/json');
        if (!file) throw new Error(`Not found in backup: ${filename}`);

        const data = await googleDriveClient.downloadFile(file.id);

        // --- Enhanced Restore Logic for Session/History Photos ---
        // We check for `photos` array AND `photoCloudIds` in the JSON and restore them if needed
        if (data.id && (filename === 'session.json')) {
            await restoreSessionPhotos(data.photos, data.photoCloudIds, data.id, data.photoContentIds);
        }

        if (filename === 'data.json') {
            if (!data.cloudImageId) {
                if (data.imageId) {
                    const uuidFile = await googleDriveClient.findFile(`${data.imageId}.jpg`, folderId);
                    if (uuidFile) {
                        data.cloudImageId = uuidFile.id;
                    }
                }
                if (!data.cloudImageId) {
                    const bgFile = await googleDriveClient.findFile('background.jpg', folderId);
                    if (bgFile) {
                        data.cloudImageId = bgFile.id;
                    }
                }
            }
        }
        return data;
    }

    public async downloadImage(fileId: string, signal?: AbortSignal): Promise<Blob> {
        if (!this.isAuthorized) await this.signIn();
        return await googleDriveClient.downloadBlob(fileId, signal);
    }
}

export const googleDriveService = new GoogleDriveService();
