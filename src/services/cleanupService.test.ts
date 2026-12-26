import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanupService } from './cleanupService';
import { db } from '../db';
import { imageService } from './imageService';
import { googleDriveService } from './googleDrive';

// Mock DB
vi.mock('../db', () => ({
    db: {
        sessions: {
            schema: { primKey: { keyPath: 'id' } },
            where: vi.fn(() => ({
                equals: vi.fn(() => ({
                    toArray: vi.fn(async () => [
                        { id: 's1', cloudFolderId: 'c1' },
                        { id: 's2' }
                    ])
                }))
            })),
            bulkDelete: vi.fn()
        },
        templates: {
            get: vi.fn(async () => undefined),
            delete: vi.fn(),
        },
        templatePrefs: { delete: vi.fn() },
        templateShareCache: { delete: vi.fn() },
        multiplayerRooms: {
            schema: { primKey: { keyPath: 'roomId' } },
            where: vi.fn(() => ({ equals: vi.fn(() => ({
                toArray: vi.fn(async () => [{ roomId: 'room-1', templateId: 'tpl_123' }]),
            })) })),
            bulkDelete: vi.fn(),
        },
        history: { delete: vi.fn() }, // [NEW] Add history mock to verify it's NOT called
        templateRegistry: {
            templates: null,
            templatePrefs: null,
            templateShareCache: null,
            multiplayerRooms: 'templateId',
            sessions: 'templateId',
        }
    }
}));

// Mock Services
vi.mock('./imageService', () => ({
    imageService: {
        deleteImagesByRelatedId: vi.fn()
    }
}));

vi.mock('./googleDrive', () => ({
    googleDriveService: {
        softDeleteFolder: vi.fn(async () => undefined)
    },
    getAutoConnectPreference: vi.fn(() => true)
}));

describe('cleanupService.fullTemplateCleanup', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('orchestrates cleanup across sessions, tables, images, and cloud', async () => {
        const templateId = 'tpl_123';

        await cleanupService.fullTemplateCleanup(templateId);

        // 1. Verify Sessions
        expect(db.sessions.where).toHaveBeenCalledWith('templateId');
        expect(imageService.deleteImagesByRelatedId).toHaveBeenCalledWith('s1');
        expect(imageService.deleteImagesByRelatedId).toHaveBeenCalledWith('s2');
        expect(googleDriveService.softDeleteFolder).toHaveBeenCalledWith('c1', 'active');
        expect(db.sessions.bulkDelete).toHaveBeenCalledWith(['s1', 's2']);
        expect(db.multiplayerRooms.bulkDelete).toHaveBeenCalledWith(['room-1']);

        // 2. Verify Template Tables
        expect(db.templates.delete).toHaveBeenCalledWith(templateId);
        expect(db.templatePrefs.delete).toHaveBeenCalledWith(templateId);
        expect(db.templateShareCache.delete).toHaveBeenCalledWith(templateId);

        // 3. Verify Template Images
        expect(imageService.deleteImagesByRelatedId).toHaveBeenCalledWith(templateId);

        // 4. Verify Cloud Template Folder
        expect(googleDriveService.softDeleteFolder).toHaveBeenCalledWith(templateId, 'template');

        // 5. [Safety Check] Ensure History table is NEVER touched
        expect(db.history.delete).not.toHaveBeenCalled();

        // 6. [Safety Check] Ensure it only deleted the 2 related sessions found
        expect(db.sessions.bulkDelete).toHaveBeenCalledWith(['s1', 's2']);
        expect(db.sessions.bulkDelete).not.toHaveBeenCalledWith(expect.arrayContaining(['unrelated_s']));
    });
});

describe('cleanupService.cleanupDisposableTemplate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('keeps a pinned simple template', async () => {
        const template = {
            id: 'tpl_pinned_simple',
            name: 'Pinned Simple Game',
            columns: [],
            createdAt: 1,
        };
        vi.mocked(db.templates.get).mockResolvedValue(template as any);

        await cleanupService.cleanupDisposableTemplate(template.id, [template.id]);

        expect(db.templates.delete).not.toHaveBeenCalled();
    });

    it.each([
        ['custom colors', { supportedColors: ['#238564'] }],
        ['a local image', { imageId: 'local-photo' }],
        ['a cloud image', { cloudImageId: 'drive-photo' }],
        ['an image awaiting download', { hasImage: true }],
    ] as const)('preserves an unpinned board with no scoring rows but %s', async (_, customization) => {
        const template = {
            id: 'custom', name: 'Orchard', bggId: '123', createdAt: 1, columns: [], ...customization,
        };
        vi.mocked(db.templates.get).mockResolvedValue(template);

        await cleanupService.cleanupDisposableTemplate(template.id, []);

        expect(db.templates.delete).not.toHaveBeenCalled();
        expect(db.templatePrefs.delete).not.toHaveBeenCalled();
        expect(googleDriveService.softDeleteFolder).not.toHaveBeenCalled();
    });

    it.each([undefined, '123'])('removes an unpinned simple template with BGG ID %s', async (bggId) => {
        const template = {
            id: 'tpl_unpinned_simple',
            name: 'Unpinned Simple Game',
            bggId,
            columns: [],
            createdAt: 1,
        };
        vi.mocked(db.templates.get).mockResolvedValue(template as any);

        await cleanupService.cleanupDisposableTemplate(template.id, []);

        expect(db.templates.delete).toHaveBeenCalledWith(template.id);
    });
});
