
import React, { useState } from 'react';
import { ArrowLeft, Share2, Edit2, Lock, Unlock, DownloadCloud } from 'lucide-react';
import ShareMenu from '../modals/ShareMenu';
import { useSessionTranslation } from '../../../i18n/session';
import { MultiplayerConnectionStatus } from '../../../features/multiplayer/multiplayerSessionManager';
import type { BoardSyncStatus } from '../../../features/multiplayer/multiplayerRoomController';
import MultiplayerConnectionButton from './MultiplayerConnectionButton';

interface SessionHeaderProps {
  templateName: string;
  isEditingTitle: boolean;
  showShareMenu: boolean;
  screenshotActive: boolean;
  isEditMode: boolean; // New prop
  hasVisuals?: boolean; // New prop: Check if template has coordinate data
  hasCloudImage?: boolean; // New prop: Check if template has a cloud image ID
  onEditTitleToggle: (editing: boolean) => void;
  /** `beforeAction`: a header button ends editing; its promise settles once the title's history entry is gone. */
  onTitleSubmit: (newTitle: string, options?: { beforeAction?: boolean }) => void | Promise<void>;
  onTitleDraftChange?: (draft: string) => void;
  onExit: () => void;
  onShareMenuToggle: (show: boolean) => void;
  onScreenshotRequest: (mode: 'full' | 'simple') => void;
  onToggleEditMode: () => void; // New callback
  onUploadImage?: () => void; // New callback
  onCloudDownload?: () => void; // New callback
  onOpenGallery?: () => void; // New callback for gallery
  onScorePhoto?: () => void;
  onTakePhoto?: () => void; // New callback for camera shortcut
  photoCount?: number;
  isCloudConnected?: boolean;
  shareMenuZIndex?: number; // [NEW] Dynamic zIndex from stack
  canEditTemplate?: boolean;
  canUseMediaTools?: boolean;
  onCycleMultiplayerPreview?: () => void;
  multiplayerPreviewLabel?: string;
  multiplayerPreviewPlayerNumber?: number | null;
  onOpenMultiplayerRoom?: () => void;
  multiplayerConnectionCount?: number;
  multiplayerRoutes?: import('../../../features/multiplayer/relay/roomAccess').RoomRoutes;
  multiplayerBoardSyncStatus?: BoardSyncStatus;
  onOpenMultiplayerParticipantRoom?: () => void;
  multiplayerConnectionStatus?: MultiplayerConnectionStatus;
}

const SessionHeader: React.FC<SessionHeaderProps> = ({
  templateName,
  isEditingTitle,
  showShareMenu,
  screenshotActive,
  isEditMode,
  hasVisuals,
  hasCloudImage,
  onEditTitleToggle,
  onTitleSubmit,
  onTitleDraftChange,
  onExit,
  onShareMenuToggle,
  onScreenshotRequest,
  onToggleEditMode,
  onUploadImage,
  onCloudDownload,
  onOpenGallery,
  onScorePhoto,
  onTakePhoto,
  photoCount,
  isCloudConnected,
  shareMenuZIndex = 40, // Default for backward compatibility/static
  canEditTemplate = true,
  canUseMediaTools = true,
  onCycleMultiplayerPreview,
  multiplayerPreviewLabel,
  multiplayerPreviewPlayerNumber,
  onOpenMultiplayerRoom,
  multiplayerConnectionCount,
  multiplayerRoutes,
  multiplayerBoardSyncStatus,
  onOpenMultiplayerParticipantRoom,
  multiplayerConnectionStatus,
}) => {
  const { t } = useSessionTranslation();
  const [tempTitle, setTempTitle] = useState('');

  const handleTitleClick = () => {
    // Only allow title editing if in Edit Mode
    if (!isEditMode || !canEditTemplate) return;
    setTempTitle(templateName);
    onTitleDraftChange?.(templateName);
    onEditTitleToggle(true);
  };

  const handleTitleChange = (value: string) => {
    setTempTitle(value);
    onTitleDraftChange?.(value);
  };

  const handleTitleBlur = () => {
    onTitleSubmit(tempTitle);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      (e.target as HTMLInputElement).blur();
    }
  };

  const onMultiplayerClick = onOpenMultiplayerRoom ?? onOpenMultiplayerParticipantRoom ?? onCycleMultiplayerPreview;

  // Helper to prevent input blur when clicking buttons
  const preventBlur = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  // preventBlur keeps score inputs focused, so a header button ends title editing itself:
  // commit the typed title first, then run the button's action.
  const afterTitleCommit = (action: () => void) => () => {
    if (!isEditingTitle) {
      action();
      return;
    }
    void Promise.resolve(onTitleSubmit(tempTitle, { beforeAction: true })).then(action);
  };

  return (
    <div className="safe-area-top-compact flex-none modal-bg-elevated px-2 pb-2 flex items-center justify-between border-b border-surface-border z-20 transition-colors">
      <div className="flex items-center gap-2 flex-1 min-w-0 mr-2">
        <button
          onMouseDown={preventBlur}
          onClick={() => {
            // [Crash Fix]
            // 若正在編輯標題，點擊返回視為「確認並結束編輯」。
            // 我們不在此處呼叫 onExit()，避免同時觸發「狀態更新」與「元件卸載」導致程式崩潰。
            // 使用者看到標題儲存成功後，再按一次返回鍵即可正常退出。
            if (isEditingTitle) {
              void onTitleSubmit(tempTitle, { beforeAction: true });
              return;
            }

            // 若不在編輯狀態，則執行正常的退出流程
            onExit();
          }}
          className="p-2 hover:bg-surface-hover rounded-lg text-txt-muted hover:text-txt-primary shrink-0 transition-colors"
        >
          <ArrowLeft size={20} />
        </button>
        {isEditingTitle ? (
          <input
            autoFocus
            type="text"
            value={tempTitle}
            onChange={(e) => handleTitleChange(e.target.value)}
            onBlur={handleTitleBlur}
            onKeyDown={handleKeyDown}
            onFocus={(e) => e.target.select()}
            className="bg-app-bg text-txt-primary font-bold text-lg px-2 py-1 rounded border border-brand-primary w-full outline-none"
          />
        ) : (
          <div
            onClick={handleTitleClick}
            className={`font-bold text-lg min-w-0 flex items-center gap-2 px-2 py-1 rounded transition-colors group ${isEditMode && canEditTemplate ? 'cursor-pointer hover:bg-surface-hover' : 'text-txt-primary'}`}
          >
            <span className="truncate">{templateName}</span>
            {isEditMode && canEditTemplate && <Edit2 size={14} className="text-txt-muted opacity-0 group-hover:opacity-100 transition-opacity" />}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1 relative shrink-0">
        {onMultiplayerClick && (
          <MultiplayerConnectionButton
            onMouseDown={preventBlur}
            onClick={afterTitleCommit(onMultiplayerClick)}
            role={onOpenMultiplayerRoom && multiplayerConnectionCount !== undefined ? 'host' : onOpenMultiplayerParticipantRoom ? 'player' : undefined}
            status={multiplayerConnectionStatus}
            connectionCount={multiplayerConnectionCount}
            routes={multiplayerRoutes}
            boardSyncStatus={multiplayerBoardSyncStatus}
            idleLabel={onOpenMultiplayerRoom ? t('multiplayer_open_room') : multiplayerPreviewLabel}
            previewPlayerNumber={multiplayerPreviewPlayerNumber}
          />
        )}
        {/* Cloud Download Shortcut */}
        {canUseMediaTools && hasCloudImage && onCloudDownload && (
          <button
            onMouseDown={preventBlur}
            onClick={afterTitleCommit(onCloudDownload)}
            className="p-2 rounded-lg transition-colors border border-status-info/30 bg-status-info/10 text-status-info animate-pulse hover:bg-status-info/20"
            title={t('session_download_bg')}
          >
            <DownloadCloud size={20} />
          </button>
        )}

        {canEditTemplate && <button
          onMouseDown={preventBlur}
          onClick={afterTitleCommit(onToggleEditMode)}
          className={`p-2 rounded-lg transition-colors border ${isEditMode ? 'bg-brand-secondary border-brand-secondary text-txt-on-color shadow-ui-soft' : 'modal-bg-elevated border-surface-border text-txt-muted hover:text-txt-primary'}`}
          title={isEditMode ? t('session_lock_edit') : t('session_unlock_edit')}
        >
          {isEditMode ? <Unlock size={20} /> : <Lock size={20} />}
        </button>}

        {canUseMediaTools && <div className="w-px h-6 bg-surface-border mx-1"></div>}
        {canUseMediaTools && <button
          onMouseDown={preventBlur}
          onClick={afterTitleCommit(() => onShareMenuToggle(!showShareMenu))}
          aria-label={t('share_title')}
          className="p-2 hover:bg-surface-hover hover:text-brand-secondary rounded-lg text-txt-muted transition-colors"
        >
          <Share2 size={20} />
        </button>}

        {canUseMediaTools && showShareMenu && (
          <ShareMenu
            isOpen={showShareMenu}
            onClose={() => onShareMenuToggle(false)}
            isCopying={screenshotActive}
            onScreenshotRequest={onScreenshotRequest}
            hasVisuals={hasVisuals}
            onUploadImage={onUploadImage}
            onOpenGallery={onOpenGallery}
            onScorePhoto={onScorePhoto}
            onTakePhoto={onTakePhoto}
            photoCount={photoCount}
            zIndex={shareMenuZIndex} // [NEW]
          />
        )}
        {canUseMediaTools && showShareMenu && (
          <div 
            className="fixed inset-0" 
            style={{ zIndex: shareMenuZIndex - 1 }} 
            onClick={() => onShareMenuToggle(false)}
          ></div>
        )}
      </div>
    </div>
  );
};

export default SessionHeader;
