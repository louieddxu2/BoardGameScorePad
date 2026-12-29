import { seatDisplayName } from '../../../utils/playerSeats';

import React, { useEffect, useState } from 'react';
import { Player } from '../../../types';
import { getSmartTextureUrl } from '../../../utils/imageProcessing';
import { ContrastText } from '../../shared/ContrastText';
import SmartTextureLayer from './SmartTextureLayer';
import { COLORS } from '../../../colors'; // Import colors for fallback
import { useSessionTranslation } from '../../../i18n/session';
import { Ban, LoaderCircle, Pencil, UsersRound } from 'lucide-react';
import { useBoardPhotoTranslation } from '../../../i18n/boardPhoto';
import { withColorOpacity } from '../../../utils/color';

interface TexturedPlayerHeaderProps {
  player: Player;
  playerIndex: number;
  baseImage: string;
  rect?: { x: number, y: number, width: number, height: number };
  onClick: (e: React.MouseEvent) => void;
  isEditing: boolean;
  className?: string;
  style?: React.CSSProperties;
  limitX?: number; // New Prop for Right Bound limit
  id?: string;
  participantCount?: number;
  isEditableByParticipant?: boolean;
  canManageParticipantClaims?: boolean;
  /** Scores are being read from a photo. */
  isReading?: boolean;
}

// Simple Meeple Icon SVG Component with Stroke for visibility
const MeepleIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} xmlns="http://www.w3.org/2000/svg">
    <path
      d="M12 2C13.6569 2 15 3.34315 15 5C15 6.65685 13.6569 8 12 8C10.3431 8 9 6.65685 9 5C9 3.34315 10.3431 2 12 2ZM17.5 10C19.433 10 21 11.567 21 13.5V17C21 17.5523 20.5523 18 20 18H18.5V21C18.5 21.5523 18.0523 22 17.5 22H15.5C14.9477 22 14.5 21.5523 14.5 21V18H9.5V21C9.5 21.5523 9.05228 22 8.5 22H6.5C5.94772 22 5.5 21.5523 5.5 21V18H4C3.44772 18 3 17.5523 3 17V13.5C3 11.567 4.567 10 6.5 10H17.5Z"
      fill="rgb(var(--c-white))"
      stroke="rgb(var(--c-black))"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
);

const TexturedPlayerHeader: React.FC<TexturedPlayerHeaderProps> = ({
  player,
  playerIndex,
  baseImage,
  rect,
  onClick,
  isEditing,
  className,
  style,
  limitX,
  id,
  participantCount = 0,
  isEditableByParticipant = false,
  canManageParticipantClaims = false,
  isReading = false,
}) => {
  const { t } = useSessionTranslation();
  const photoText = useBoardPhotoTranslation();
  const [bgUrl, setBgUrl] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    if (baseImage && rect) {
      getSmartTextureUrl(baseImage, rect, playerIndex, limitX).then((url) => {
        if (isMounted) setBgUrl(url || null);
      });
    } else {
      setBgUrl(null);
    }
    return () => { isMounted = false; };
  }, [baseImage, rect, playerIndex, limitX]);

  // If no baseImage is loaded, force a fallback color even if player is transparent
  // This handles the "Skipped Image Upload" scenario for textured templates
  const isFallbackMode = !baseImage;
  const effectiveColor = (isFallbackMode && player.color === 'transparent')
    ? COLORS[playerIndex % COLORS.length]
    : player.color;

  const isTransparent = effectiveColor === 'transparent';
  const hasTexture = !!(baseImage && rect);

  const containerStyle: React.CSSProperties = {
    backgroundColor: bgUrl ? 'transparent' : (isTransparent ? 'transparent' : withColorOpacity(effectiveColor, 'var(--player-surface-tint-opacity)')),
    borderBottomColor: isTransparent ? 'transparent' : effectiveColor,
    borderBottomWidth: isTransparent ? '0px' : '2px',
    // [Fix]: When texture is present (bgUrl loaded), remove min-height constraint to let aspect-ratio drive the height.
    // Otherwise, let the flex container dictate height or fallback to default.
    minHeight: bgUrl ? '0px' : undefined,
    ...style,
  };

  const inkStyle: React.CSSProperties = bgUrl ? {
    fontFamily: '"Kalam", "Caveat", cursive',
    transform: `rotate(${((player.id.charCodeAt(0)) % 5) - 2}deg)`,
    mixBlendMode: 'multiply',
    textShadow: 'none',
  } : {};

  return (
    <div
      id={id || `header-${player.id}`}
      data-player-header-id={player.id}
      onClick={onClick}
      title={canManageParticipantClaims ? t('multiplayer_player_claim_action') : undefined}
      // [CRITICAL CHANGE] Always enforce min-width 3.375rem (approx 54px).
      // Even in textured mode, if columns get too thin, we want scrolling, not illegible text.
      className={`relative flex-auto w-auto min-w-[3.375rem] flex flex-col items-center justify-center cursor-pointer transition-all overflow-hidden ${isEditing ? 'z-20 ring-2 ring-inset ring-[rgb(var(--c-grid-active-ring))] shadow-lg' : ''} ${!bgUrl ? 'border-r border-b border-[rgb(var(--c-grid-header-border))]' : ''} ${baseImage ? 'p-0' : 'p-2'} ${className}`}
      style={containerStyle}
    >
      <SmartTextureLayer bgUrl={bgUrl} rect={rect} />

      <ContrastText 
        className="text-sm font-bold whitespace-nowrap z-10" 
        color={bgUrl ? 'rgb(var(--c-slate-50))' : (isTransparent ? 'rgb(var(--c-txt-muted))' : effectiveColor)}
        style={bgUrl ? inkStyle : {}}
        isTextureMode={!!bgUrl}
        background={bgUrl ? undefined : containerStyle.backgroundColor}
        backdrop="rgb(var(--c-grid-cell-bg))"
      >
        {seatDisplayName(player)}
      </ContrastText>

      {isReading && (
        <span role="status" className="z-10 mt-0.5 flex items-center gap-0.5 whitespace-nowrap rounded bg-brand-primary-deep px-1 py-0.5 text-[10px] font-bold leading-none text-txt-on-color">
          <LoaderCircle size={10} className="motion-safe:animate-spin" />
          {photoText('reading')}
        </span>
      )}

      {/* Starting Player Icon - High Visibility Sticker Style */}
      {player.isStarter && (
        <div
          className="absolute bottom-0.5 left-0.5 z-20 pointer-events-none drop-shadow-md filter"
          title={t('player_is_starter')}
        >
          <MeepleIcon className="w-5 h-5 drop-shadow-[0_2px_2px_rgb(var(--c-black)_/_0.5)]" />
        </div>
      )}

      {participantCount > 0 && (
        <div
          className="absolute top-1 right-1 z-20 pointer-events-none flex items-center gap-0.5 px-1 py-0.5 rounded bg-modal-backdrop/70 text-[rgb(var(--c-player-badge-ink))] border border-surface-border/50 shadow-sm"
          title={t('multiplayer_player_claimed', { count: participantCount })}
        >
          <UsersRound size={11} />
          <span className="text-[10px] font-bold leading-none">{participantCount}</span>
        </div>
      )}

      {isEditableByParticipant && (
        <div
          className="absolute top-1 right-1 z-20 pointer-events-none flex items-center justify-center w-4 h-4 rounded bg-modal-backdrop/70 text-[rgb(var(--c-player-badge-ink))] border border-surface-border/50 shadow-sm"
          title={t('multiplayer_player_editable')}
        >
          <Pencil size={10} />
        </div>
      )}

      {canManageParticipantClaims && !isEditableByParticipant && (
        <div className="absolute top-1 right-1 z-20 pointer-events-none flex items-center justify-center w-4 h-4 rounded bg-modal-backdrop/70 text-[rgb(var(--c-player-badge-muted-ink))] border border-surface-border/50 shadow-sm">
          <Ban size={10} />
        </div>
      )}

      {isEditableByParticipant && (
        <div className="absolute inset-x-0 bottom-0 z-20 h-0.5 bg-brand-primary/80 shadow-[0_0_6px_rgb(var(--c-brand-primary)_/_0.45)] pointer-events-none" />
      )}

      {/* Shadow Overlay */}
      {bgUrl && <div className="absolute inset-0 shadow-[inset_0_0_10px_rgb(var(--c-black)_/_0.05)] pointer-events-none z-0" />}
    </div>
  );
};

export default TexturedPlayerHeader;
