import type React from 'react';
import type { UIState } from '../hooks/useSessionState';
import type { SessionCapabilities } from '../../../features/multiplayer/sessionCapabilities';

interface SessionHeaderActionOptions {
  capabilities: SessionCapabilities;
  playerCount: number;
  setUiState: React.Dispatch<React.SetStateAction<UIState>>;
  setMultiplayerPreviewIndex: React.Dispatch<React.SetStateAction<number>>;
}

/** The header's menu, title and mode handlers, gated by what this participant may do. */
export function buildSessionHeaderActions({ capabilities, playerCount, setUiState, setMultiplayerPreviewIndex }: SessionHeaderActionOptions) {
  const closeScoreEntry = (state: UIState): UIState => ({ ...state, editingCell: null, editingPlayerId: null, previewValue: 0 });
  return {
    // Steps through host, then each player, then back to host.
    onCycleMultiplayerPreview: () => {
      setMultiplayerPreviewIndex(current => current >= playerCount - 1 ? -1 : current + 1);
      setUiState(closeScoreEntry);
    },
    onEditTitleToggle: (editing: boolean) => {
      setUiState(prev => editing ? closeScoreEntry({ ...prev, isEditingTitle: true }) : { ...prev, isEditingTitle: false });
    },
    onExit: () => {
      window.dispatchEvent(new CustomEvent('app-back-press'));
    },
    onShareMenuToggle: (show: boolean) => {
      if (!capabilities.canUseMediaTools) return;
      setUiState(prev => ({ ...prev, showShareMenu: show }));
    },
    onToggleEditMode: () => {
      if (!capabilities.canEditTemplate) return;
      setUiState(prev => ({ ...prev, isEditMode: !prev.isEditMode }));
    },
    onUploadImage: () => setUiState(p => ({ ...p, isImageUploadModalOpen: true, showShareMenu: false })),
    // A manual open always starts the gallery in its default mode.
    onOpenGallery: () => setUiState(p => ({ ...p, isPhotoGalleryOpen: true, galleryParams: { mode: 'default' } })),
  };
}
