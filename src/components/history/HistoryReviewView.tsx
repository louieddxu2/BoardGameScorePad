
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { HistoryRecord, GameSession, SavedListItem, GameTemplate } from '../../types';
import { ArrowLeft, Share2, Settings } from 'lucide-react';
import { useToast } from '../../hooks/useToast';
import ScoreGrid from '../session/parts/ScoreGrid';
import TotalsBar from '../session/parts/TotalsBar';
import ScreenshotModal from '../session/modals/ScreenshotModal';
import ScoreDisplayModal from '../session/modals/ScoreDisplayModal';
import HistorySettingsModal from './modals/HistorySettingsModal';
import { useGoogleDrive } from '../../hooks/useGoogleDrive';
import { backupHistoryRecordToCloud } from '../../hooks/sessionCloudBackup';
import { ScreenshotLayout } from '../session/hooks/useSessionState';
import { db } from '../../db';
import { putHistoryRecord } from '../../services/historySnapshots';
import { useAppData } from '../../hooks/useAppData';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';
import ShareMenu from '../session/modals/ShareMenu';
import PhotoGalleryModal from '../session/modals/PhotoGalleryModal';
import CameraView from '../scanner/CameraView';
import { getRecordScoringRule, getRecordTemplate } from '../../utils/historyUtils';
import { getEnabledModeNames, resolveScoreboardModes } from '../../utils/scoreboardModes';
import { getModeColumnLabels, usePlayedWithLabel, useScoreboardModesTranslation } from '../../i18n/scoreboard_modes';
import { usePhotoManager } from '../../hooks/usePhotoManager';
import { useToolboxBoundaryGesture } from '../../hooks/useToolboxBoundaryGesture';
import SmartSpacer from '../session/parts/SmartSpacer';
import HistoryPhotoStrip from './HistoryPhotoStrip';
import { useKeyboardStatus, useLatchedViewportOffset } from '../../hooks/useVisualViewportOffset';
import { getSessionPanelDockOffset } from '../../utils/sessionViewport';

import { useHistoryTranslation } from '../../i18n/history';

interface HistoryReviewViewProps {
    record: HistoryRecord;
    onExit: () => void;
    zoomLevel: number;
}

const HistoryReviewView: React.FC<HistoryReviewViewProps> = ({ record: initialRecord, onExit, zoomLevel }) => {
    const [record, setRecord] = useState<HistoryRecord>(initialRecord);
    const { savedLocations, updateSavedLocation, saveTemplate } = useAppData(); // Renamed properties
    const { t } = useHistoryTranslation();
    const playedWith = usePlayedWithLabel();
    const tModes = useScoreboardModesTranslation();

    // Track if data has been modified to trigger cloud sync on exit
    const isDirtyRef = useRef(false);

    useEffect(() => {
        setRecord(initialRecord);
        isDirtyRef.current = false; // Reset dirty state on new record load
    }, [initialRecord]);

    const fakeSession: GameSession = useMemo(() => ({
        id: 'history-review',
        name: record.gameName,
        bggId: record.bggId,
        templateId: record.templateId,
        startTime: record.startTime,
        players: record.players,
        ...(record.enabledModeIds?.length ? { enabledModeIds: record.enabledModeIds } : {}),
        status: 'completed',
        scoringRule: getRecordScoringRule(record),
        note: record.note || ''
    }), [record]);

    // Use helper to safely get template (handles missing/empty snapshot via virtual template)
    const template = useMemo(() => getRecordTemplate(record), [record]);
    const modeResult = useMemo(() => record.snapshotTemplate?.scoreboardModes
        ? resolveScoreboardModes(record.snapshotTemplate, record.enabledModeIds) : undefined,
    [record.snapshotTemplate, record.enabledModeIds]);

    const { downloadCloudImage, isAutoConnectEnabled, isConnected } = useGoogleDrive();
    const [baseImage, setBaseImage] = useState<string | null>(null);

    // Modal States
    const [showScreenshotModal, setShowScreenshotModal] = useState(false);
    const [showScoreDisplay, setShowScoreDisplay] = useState(false);
    const [showSettingsModal, setShowSettingsModal] = useState(false);
    const [showShareMenu, setShowShareMenu] = useState(false);
    const [showPhotoGallery, setShowPhotoGallery] = useState(false);
    const [directPhotoId, setDirectPhotoId] = useState<string | null>(null);
    const [isToolboxInputFocused, setIsToolboxInputFocused] = useState(false);
    const [screenshotLayout, setScreenshotLayout] = useState<ScreenshotLayout | null>(null);
    
    // [Logic] Determine if the list is "Short" (auto-open toolbox)
    const isShortList = useMemo(() => {
        return !baseImage && template.columns.length < 5;
    }, [baseImage, template.columns.length]);

    const [isToolboxOpen, setIsToolboxOpen] = useState(false);
    const isToolboxVisible = isShortList || isToolboxOpen;
    const toolboxRef = useRef<HTMLDivElement>(null);
    const { showToast } = useToast();
    const { offset: keyboardOffset, isKeyboardOpen } = useKeyboardStatus();
    const stableKeyboardOffset = useLatchedViewportOffset(keyboardOffset, isToolboxInputFocused);

    // === 照片管理（與計分板共用 usePhotoManager） ===
    const photos = usePhotoManager({
        contextId: record.id,
        ownerType: 'history',
        currentPhotoIds: record.photos || [],
        onPhotosAdded: async (ids) => {
            const updated = { ...record, photos: ids, updatedAt: Date.now() };
            await db.history.update(record.id, { photos: ids, updatedAt: updated.updatedAt });
            setRecord(updated);
            isDirtyRef.current = true;
            setShowShareMenu(false);
            setDirectPhotoId(null);
            setShowPhotoGallery(true);
        },
        onPhotoDeleted: async (ids) => {
            const updated = { ...record, photos: ids, updatedAt: Date.now() };
            await db.history.update(record.id, { photos: ids, updatedAt: updated.updatedAt });
            setRecord(updated);
            isDirtyRef.current = true;
            showToast({ message: t('history_photo_delete_success'), type: 'info' });
        },
        onPhotoRotated: image => {
            setRecord({ ...record, photoContentIds: { ...record.photoContentIds, [image.id]: image.contentId! }, updatedAt: Date.now() });
            isDirtyRef.current = true;
        },
        onError: (type) => {
            if (type === 'save' || type === 'compress') {
                showToast({ message: t('history_photo_save_failed'), type: 'error' });
            } else {
                showToast({ message: t('history_update_failed'), type: 'error' });
            }
        }
    });

    const handleUpdateNote = async (updatedSession: GameSession) => {
        const updated = { ...record, note: updatedSession.note || '', updatedAt: Date.now() };
        await db.history.update(record.id, { note: updated.note, updatedAt: updated.updatedAt });
        setRecord(updated);
        isDirtyRef.current = true;
    };

    // --- Exit Logic with Cloud Sync ---
    const handleExitAndSync = () => {
        // Logic mirrored from useSessionManager.ts exitSession
        // [Fix] Use setTimeout to force this logic to the next tick, ensuring UI navigation happens immediately without blocking.
        if (isDirtyRef.current && isAutoConnectEnabled && isConnected) {
            setTimeout(() => {
                const backgroundBackup = async () => {
                    try {
                        if (await backupHistoryRecordToCloud(record)) {
                            console.log("History auto-backup successful (background)");
                        }
                    } catch (e) {
                        console.error("Failed to initiate history backup", e);
                    }
                };
                backgroundBackup();
            }, 0);
        }
        onExit();
    };

    // [Standardized Navigation]
    // 1. History Root Entry: Handles the final exit and cloud sync trigger.
    // This decouples navigation state from cloud logic as requested.
    useModalBackHandler(true, handleExitAndSync, 'history-root');

    const closeToolboxState = useCallback(() => {
        const activeElement = document.activeElement;
        if (activeElement instanceof HTMLElement && toolboxRef.current?.contains(activeElement)) {
            activeElement.blur();
        }
        setIsToolboxOpen(false);
        setIsToolboxInputFocused(false);
    }, []);
    const { triggerClose: closeToolboxHistory } = useModalBackHandler(
        isToolboxOpen && !isShortList,
        closeToolboxState,
        'history-toolbox',
        { immediate: true },
    );
    const pendingToolboxHistoryRef = useRef<Promise<void> | null>(null);

    const handleOpenToolbox = useCallback(async () => {
        if (pendingToolboxHistoryRef.current) await pendingToolboxHistoryRef.current;
        setIsToolboxOpen(true);
    }, []);

    const handleCloseToolbox = useCallback(() => {
        if (!isShortList) {
            const pending = closeToolboxHistory();
            pendingToolboxHistoryRef.current = pending;
            void pending.then(() => {
                if (pendingToolboxHistoryRef.current === pending) pendingToolboxHistoryRef.current = null;
            });
        }
        closeToolboxState();
    }, [closeToolboxHistory, closeToolboxState, isShortList]);

    const handleToggleToolbox = useCallback(() => {
        if (isToolboxOpen) handleCloseToolbox();
        else void handleOpenToolbox();
    }, [handleCloseToolbox, handleOpenToolbox, isToolboxOpen]);

    // Keep the history share popover in the same browser-back stack used by
    // the active score sheet, so Back closes the popover before leaving.
    const { zIndex: shareMenuZIndex } = useModalBackHandler(
        showShareMenu,
        () => setShowShareMenu(false),
        'history-share-menu'
    );

    // Load cloud image
    useEffect(() => {
        let active = true;
        let objectUrl: string | null = null;

        const loadBackground = async () => {
            if (template.cloudImageId) {
                const imgBlob = await downloadCloudImage(template.cloudImageId);
                if (active && imgBlob) {
                    objectUrl = URL.createObjectURL(imgBlob);
                    setBaseImage(objectUrl);
                }
            }
        };
        loadBackground();

        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [template.cloudImageId, downloadCloudImage]);

    const tableContainerRef = useRef<HTMLDivElement>(null);
    const totalBarScrollRef = useRef<HTMLDivElement>(null);
    const gridContentRef = useRef<HTMLDivElement>(null);
    const totalContentRef = useRef<HTMLDivElement>(null);

    const canAutoOpenToolbox = !!baseImage || template.columns.length >= 5;
    const isInputInterfaceOpen =
        showScreenshotModal ||
        showScoreDisplay ||
        showSettingsModal ||
        showShareMenu ||
        showPhotoGallery ||
        photos.isCameraOpen ||
        isToolboxInputFocused;

    useToolboxBoundaryGesture({
        scrollContainerRef: tableContainerRef,
        isToolboxOpen: isToolboxVisible,
        canAutoOpenToolbox,
        isInputInterfaceOpen,
        onAutoOpen: handleOpenToolbox,
        onAutoClose: handleCloseToolbox,
    });

    useEffect(() => {
        const grid = tableContainerRef.current;
        const bar = totalBarScrollRef.current;
        if (!grid || !bar) return;
        const handleScroll = () => {
            if (bar.scrollLeft !== grid.scrollLeft) {
                bar.scrollLeft = grid.scrollLeft;
            }
        };
        grid.addEventListener('scroll', handleScroll, { passive: true });
        return () => {
            grid.removeEventListener('scroll', handleScroll);
        };
    }, []);

    useEffect(() => {
        const gridContent = gridContentRef.current;
        const totalContent = totalContentRef.current;
        if (!gridContent || !totalContent) return;
        const observer = new ResizeObserver((entries) => {
            window.requestAnimationFrame(() => {
                for (const entry of entries) {
                    if (entry.target === gridContent) {
                        const gridWidth = gridContent.offsetWidth;
                        const stickyHeader = document.querySelector('#live-player-header-row > div:first-child') as HTMLElement;
                        const headerOffset = stickyHeader ? stickyHeader.offsetWidth : 70;
                        const newTotalWidth = `${Math.max(0, gridWidth - headerOffset)}px`;
                        if (totalContent.style.width !== newTotalWidth) {
                            totalContent.style.width = newTotalWidth;
                        }
                    }
                }
            });
        });
        observer.observe(gridContent);
        return () => observer.disconnect();
    }, []);

    // [Update] Calculate winners for display
    // Need to map potentially UUID winnerIds back to current session player IDs (which might be slot_X)
    const winners = useMemo(() => {
        const storedWinnerIds = record.winnerIds || [];
        return record.players
            .filter(p => (p.linkedPlayerId && storedWinnerIds.includes(p.linkedPlayerId)) || storedWinnerIds.includes(p.id))
            .map(p => p.id);
    }, [record.winnerIds, record.players]);

    // Prepare Overlay Data for Photo Gallery
    const overlayData = useMemo(() => ({
        gameName: record.gameName,
        date: record.startTime,
        endTime: record.endTime, // Pass endTime for accurate history timestamp
        players: record.players,
        columns: record.snapshotTemplate ? template.columns : undefined,
        winners: winners,
        scoringRule: getRecordScoringRule(record),
        expansions: getEnabledModeNames(record.snapshotTemplate, record.enabledModeIds),
    }), [record.gameName, record.startTime, record.endTime, record.players, winners, record.scoringRule, record.snapshotTemplate, record.enabledModeIds, template.columns]);

    const handleScreenshotRequest = (mode: 'full' | 'simple') => {
        setShowShareMenu(false);

        const playerHeaderRowEl = document.querySelector('#live-player-header-row') as HTMLElement;
        const itemHeaderEl = playerHeaderRowEl?.querySelector('div:first-child') as HTMLElement;
        const playerHeaderEls = playerHeaderRowEl?.querySelectorAll('[data-player-header-id]');

        if (!playerHeaderRowEl || !itemHeaderEl || !playerHeaderEls || playerHeaderEls.length === 0) {
            showToast({ message: t('history_measure_failed'), type: 'warning' });
            setScreenshotLayout(null);
            setShowScreenshotModal(true);
            return;
        }

        const measuredLayout: ScreenshotLayout = {
            itemWidth: itemHeaderEl.offsetWidth,
            playerWidths: {},
            playerHeaderHeight: playerHeaderRowEl.offsetHeight,
            rowHeights: {},
        };

        playerHeaderEls.forEach(el => {
            const playerId = el.getAttribute('data-player-header-id');
            if (playerId) {
                measuredLayout.playerWidths[playerId] = (el as HTMLElement).offsetWidth;
            }
        });

        template.columns.forEach(col => {
            const rowEl = document.getElementById(`row-${col.id}`) as HTMLElement;
            if (rowEl) {
                measuredLayout.rowHeights[col.id] = rowEl.offsetHeight;
            }
        });

        setScreenshotLayout(measuredLayout);
        setShowScreenshotModal(true);
    };

    const handleUpdateRecord = async (updatedRecord: HistoryRecord) => {
        try {
            if (updatedRecord.id) {
                // [New] Update the updatedAt timestamp
                const recordToSave = { ...updatedRecord, updatedAt: Date.now() };
                await putHistoryRecord(recordToSave);
                setRecord(recordToSave);
                isDirtyRef.current = true; // Mark as dirty

                if (recordToSave.location) {
                    // [Modified] Pass the generated locationId to ensure syncing
                    updateSavedLocation(recordToSave.location, recordToSave.locationId);
                }
                showToast({ message: t('history_update_success'), type: 'success' });
            }
        } catch (e) {
            console.error("Failed to update record", e);
            showToast({ message: t('history_update_failed'), type: 'error' });
        }
    };

    const handleRestoreTemplate = async (template: GameTemplate) => {
        try {
            await saveTemplate(template);
            showToast({ message: t('history_restore_success').replace('{name}', template.name), type: 'success' });
        } catch (e) {
            console.error("Failed to restore template", e);
            showToast({ message: t('history_restore_failed'), type: 'error' });
            throw e;
        }
    };

    const handleOpenGallery = () => {
        setShowShareMenu(false);
        setDirectPhotoId(null);
        setShowPhotoGallery(true);
    };

    const handleOpenPhoto = (photoId: string) => {
        setDirectPhotoId(photoId);
        setShowPhotoGallery(true);
    };

    const handleClosePhotoGallery = () => {
        setShowPhotoGallery(false);
        setDirectPhotoId(null);
    };

    const panelDockOffset = getSessionPanelDockOffset(
        stableKeyboardOffset,
        isKeyboardOpen && isToolboxInputFocused,
    );
    const occupiedBottom = isToolboxVisible
        ? `calc(40vh + ${panelDockOffset})`
        : panelDockOffset;

    const columnModeLabels = modeResult && getModeColumnLabels(modeResult, template.scoreboardModes?.options ?? [], tModes);

    return (
        <div className="flex flex-col h-full bg-app-bg text-txt-primary overflow-hidden relative animate-in fade-in duration-300">

            <input ref={photos.photoInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={photos.handlePhotoSelect} />
            <input ref={photos.galleryInputRef} type="file" accept="image/*" className="hidden" onChange={photos.handlePhotoSelect} />

            {/* CameraView (shared with Session) */}
            {photos.isCameraOpen && (
                <CameraView
                    onCapture={photos.handleCameraBatchCapture}
                    onClose={() => photos.closeCamera()}
                />
            )}

            {/* --- Header --- */}
            <div className="safe-area-top-compact flex-none bg-app-bg px-2 pb-2 flex items-center justify-between border-b border-surface-border shadow-md z-20">
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => window.history.back()}
                        className="p-2 hover:bg-surface-hover rounded-lg text-txt-secondary shrink-0"
                    >
                        <ArrowLeft size={20} />
                    </button>
                    <div className="px-2 py-1 min-w-0 max-w-[200px]">
                        <div className="font-bold text-lg text-txt-title truncate">
                            {record.gameName} <span className="text-xs text-txt-muted font-normal ml-2 hidden sm:inline">{t('history_review_subtitle')}</span>
                        </div>
                        {overlayData.expansions.length > 0 && <div data-history-expansions="true" className="text-xs text-txt-muted truncate">{playedWith(overlayData.expansions)}</div>}
                    </div>
                </div>

                <div className="flex items-center gap-1 relative">
                    <button
                        onClick={() => setShowSettingsModal(true)}
                        className="p-2 hover:bg-surface-hover hover:text-brand-secondary rounded-lg text-txt-secondary"
                        title={t('history_edit_info')}
                    >
                        <Settings size={20} />
                    </button>
                    <button
                        onClick={() => setShowShareMenu(!showShareMenu)}
                        className="p-2 hover:bg-surface-hover hover:text-brand-secondary rounded-lg text-txt-secondary"
                        title={t('history_share_photo')}
                    >
                        <Share2 size={20} />
                    </button>

                    <ShareMenu
                        isOpen={showShareMenu}
                        onClose={() => setShowShareMenu(false)}
                        isCopying={false}
                        onScreenshotRequest={handleScreenshotRequest}
                        hasVisuals={!!template.globalVisuals}
                        onUploadImage={undefined}
                        onOpenGallery={handleOpenGallery}
                        onTakePhoto={photos.openCamera}
                        photoCount={record.photos?.length || 0}
                        zIndex={shareMenuZIndex}
                    />
                </div>
            </div>

            {/* --- Grid Body --- */}
            <div className="flex-1 overflow-hidden relative flex flex-col">
                <ScoreGrid
                    session={fakeSession}
                    template={template}
                    editingCell={null}
                    editingPlayerId={null}
                    onCellClick={() => { }}
                    onPlayerHeaderClick={() => { }}
                    onColumnHeaderClick={() => { }}
                    onUpdateTemplate={() => { }}
                    onAddColumn={() => { }} // No-op for review mode
                    scrollContainerRef={tableContainerRef}
                    contentRef={gridContentRef}
                    baseImage={baseImage || undefined}
                    isEditMode={false}
                    zoomLevel={zoomLevel}
                    previewValue={0}
                    onToggleToolbox={handleToggleToolbox}
                    isToolboxOpen={isToolboxVisible}
                    panelDockOffset={panelDockOffset}
                    columnModeLabels={columnModeLabels}
                />
            </div>

            {/* --- Totals Footer --- */}
            <TotalsBar
                players={fakeSession.players}
                winners={winners}
                isPanelOpen={false}
                panelHeight={occupiedBottom}
                scrollRef={totalBarScrollRef}
                contentRef={totalContentRef}
                template={template}
                baseImage={baseImage || undefined}
                zoomLevel={zoomLevel}
                scoringRule={fakeSession.scoringRule}
            />

            {/* --- Modals --- */}
            <ScreenshotModal
                isOpen={showScreenshotModal}
                onClose={() => setShowScreenshotModal(false)}
                initialMode="full"
                session={fakeSession}
                template={template}
                zoomLevel={zoomLevel}
                layout={screenshotLayout}
                baseImage={baseImage || undefined}
                customWinners={winners}
                columnModeLabels={columnModeLabels}
            />
            <ScoreDisplayModal
                isOpen={showScoreDisplay}
                onClose={() => setShowScoreDisplay(false)}
                gameName={record.gameName}
                players={record.players}
                columns={template.columns}
                scoringRule={fakeSession.scoringRule}
                recordedWinnerIds={winners}
            />

            {/* History Toolbox Drawer - No backdrop, matches Session InputPanel feel */}
            <div
                ref={toolboxRef}
                data-history-toolbox="true"
                className={`absolute left-0 right-0 z-40 bg-modal-bg backdrop-blur-sm border-t border-surface-border shadow-[0_-8px_30px_rgb(var(--c-black)_/_0.2)] transition-all duration-300 ease-in-out flex flex-col overflow-hidden ${isToolboxVisible ? 'translate-y-0' : 'translate-y-full'}`}
                style={{ height: '40vh', bottom: panelDockOffset }}
            >
                <div className="flex-1 min-h-0 bg-modal-bg relative">
                    <SmartSpacer
                        mode="history"
                        session={fakeSession}
                        template={template}
                        onTakePhoto={photos.openCamera}
                        onScreenshot={() => handleScreenshotRequest('full')}
                        onShowScores={() => setShowScoreDisplay(true)}
                        onUpdateSession={handleUpdateNote}
                        onMemoFocusChange={setIsToolboxInputFocused}
                        topContent={
                            <HistoryPhotoStrip
                                photoIds={record.photos || []}
                                photoContentIds={record.photoContentIds}
                                onPhotoClick={handleOpenPhoto}
                            />
                        }
                    />
                </div>
            </div>

            <PhotoGalleryModal
                isOpen={showPhotoGallery}
                onClose={handleClosePhotoGallery}
                photoIds={record.photos || []}
                photoContentIds={record.photoContentIds}
                onUploadPhoto={photos.openPhotoLibrary}
                onTakePhoto={photos.openCamera}
                onDeletePhoto={photos.handleDeletePhoto}
                onRotatePhoto={photos.handleRotatePhoto}
                overlayData={overlayData} // Pass context
                initialPhotoId={directPhotoId}
                entryMode={directPhotoId ? 'direct-lightbox' : 'gallery'}
            />

            <HistorySettingsModal
                isOpen={showSettingsModal}
                onClose={() => setShowSettingsModal(false)}
                record={record}
                onSave={handleUpdateRecord}
                locationHistory={savedLocations}
                onRestoreTemplate={handleRestoreTemplate}
            />
        </div>
    );
};

export default HistoryReviewView;
