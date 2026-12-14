
import React from 'react';
import { Image, Upload, Images, Camera, ScanLine } from 'lucide-react';
import { useSessionTranslation } from '../../../i18n/session';
import { usePhotoTranslation } from '../../../i18n/photoScoring';

function LocalPhotoScoreButton({ onClick }: { onClick: () => void }) {
  const photo = usePhotoTranslation();
  return (
    <button type="button" onClick={onClick}
      className="flex items-center gap-3 px-3 py-3 hover:bg-surface-hover rounded-lg text-sm text-txt-title transition-colors text-left">
      <ScanLine size={16} className="text-brand-primary" />
      {photo('title')}
    </button>
  );
}

interface ShareMenuProps {
  isCopying: boolean;
  onScreenshotRequest: (mode: 'full' | 'simple') => void;
  hasVisuals?: boolean;
  onUploadImage?: () => void;
  onOpenGallery?: () => void;
  onScorePhoto?: () => void;
  onTakePhoto?: () => void; // New prop
  photoCount?: number;
  zIndex?: number;
  isOpen?: boolean; // [NEW]
  onClose?: () => void; // [NEW]
}

const ShareMenu: React.FC<ShareMenuProps> = ({
  isCopying,
  onScreenshotRequest,
  hasVisuals,
  onUploadImage,
  onOpenGallery,
  onScorePhoto,
  onTakePhoto,
  photoCount = 0,
  zIndex: customZIndex,
  isOpen = false,
  onClose = () => {}
}) => {
  const { t } = useSessionTranslation();

  if (!isOpen) return null;

  const finalZIndex = customZIndex || 50;

  return (
    <div 
      className="absolute top-full right-0 mt-2 w-56 bg-modal-bg-elevated border border-modal-border rounded-xl shadow-2xl flex flex-col p-1 animate-in fade-in zoom-in-95 duration-200 origin-top-right"
      style={{ zIndex: finalZIndex }}
    >
      <button
        onClick={() => onScreenshotRequest('full')}
        disabled={isCopying}
        className="flex items-center gap-3 px-3 py-3 hover:bg-surface-hover rounded-lg text-sm text-txt-title transition-colors text-left"
      >
        <Image size={16} className="text-brand-primary" />
        {isCopying ? t('share_processing') : t('share_preview')}
      </button>

      {/* Photo Gallery Section (Split Button) */}
      <div className="h-px bg-surface-border my-1 mx-2"></div>

      {import.meta.env.DEV && onScorePhoto && <LocalPhotoScoreButton onClick={onScorePhoto} />}

      <div className="flex items-stretch gap-[1px]">
        <button
          onClick={onOpenGallery}
          className="flex-1 flex items-center gap-3 px-3 py-3 hover:bg-surface-hover rounded-l-lg text-sm text-txt-title transition-colors text-left group"
        >
          <Images size={16} className="text-brand-secondary group-hover:scale-110 transition-transform" />
          <div className="flex flex-col min-w-0">
            <span className="leading-tight">{t('share_gallery')}</span>
            <span className="text-[10px] text-txt-muted truncate">{t('share_photo_count', { count: photoCount })}</span>
          </div>
        </button>

        {/* Divider */}
        <div className="w-[1px] bg-surface-border my-2"></div>

        {/* Camera Direct Action */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (onTakePhoto) onTakePhoto();
          }}
          className="w-12 flex items-center justify-center hover:bg-surface-hover rounded-r-lg text-txt-secondary hover:text-brand-primary transition-colors group"
          title={t('share_camera_title')}
        >
          <Camera size={18} className="group-hover:scale-110 transition-transform" />
        </button>
      </div>

      {/* 
        Show Upload Image option if the template has coordinate data (visuals) but image might be missing or user wants to update it.
        This serves as a manual trigger for the "Missing Image" modal logic.
      */}
      {hasVisuals && onUploadImage && (
        <>
          <div className="h-px bg-surface-border my-1 mx-2"></div>
          <button
            onClick={onUploadImage}
            className="flex items-center gap-3 px-3 py-3 hover:bg-surface-hover rounded-lg text-sm text-txt-title transition-colors text-left"
          >
            <Upload size={16} className="text-status-warning" />
            {t('share_set_bg')}
          </button>
        </>
      )}
    </div>
  );
};

export default ShareMenu;
