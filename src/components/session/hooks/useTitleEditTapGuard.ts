import React, { useRef } from 'react';
import { DEFAULT_TOUCH_ACTION_MOVE_THRESHOLD } from '../../shared/useTouchAction';

export interface TitleEditTapGuardHandlers {
  onTouchStartCapture: React.TouchEventHandler<HTMLElement>;
  onTouchMoveCapture: React.TouchEventHandler<HTMLElement>;
  onTouchEndCapture: React.TouchEventHandler<HTMLElement>;
  onMouseDownCapture: React.MouseEventHandler<HTMLElement>;
  onClickCapture: React.MouseEventHandler<HTMLElement>;
}

/**
 * While the board title is being edited, a tap on the score sheet only ends
 * title editing (UX-008): it commits the typed name and the tapped cell,
 * header or empty area does nothing else. Capture handlers on the sheet's
 * container run before the targets' own handlers, so this does not depend on
 * the title input losing focus — cells resolve taps on touchend and cancel
 * the browser's compatibility mouse events, which would otherwise blur it.
 * Scrolling does not end editing; a tap after title editing ended acts normally.
 */
export const useTitleEditTapGuard = (
  isTitleEditing: () => boolean,
  endTitleEditing: () => void,
): TitleEditTapGuardHandlers => {
  const touchStartRef = useRef<{ x: number; y: number; identifier: number; moved: boolean } | null>(null);
  const swallowClickRef = useRef(false);

  const swallow = (event: React.SyntheticEvent) => {
    event.stopPropagation();
    if (event.cancelable) event.preventDefault();
  };

  return {
    onTouchStartCapture: (event) => {
      const touch = event.touches[0];
      touchStartRef.current = isTitleEditing() && touch && event.touches.length === 1
        ? { x: touch.clientX, y: touch.clientY, identifier: touch.identifier, moved: false }
        : null;
    },
    onTouchMoveCapture: (event) => {
      const start = touchStartRef.current;
      const touch = event.touches[0];
      if (!start) return;
      if (event.touches.length !== 1 || !touch || Math.max(
        Math.abs(touch.clientX - start.x), Math.abs(touch.clientY - start.y),
      ) > DEFAULT_TOUCH_ACTION_MOVE_THRESHOLD) start.moved = true;
    },
    onTouchEndCapture: (event) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = event.changedTouches[0];
      if (!start || start.moved || event.touches.length !== 0 || touch?.identifier !== start.identifier) return;
      if (!isTitleEditing()) return;
      // Cancelling touchend also stops the compatibility mouse events and click.
      swallow(event);
      endTitleEditing();
    },
    onMouseDownCapture: () => {
      // The mouse press itself blurs the title input, which commits it; its click is swallowed below.
      swallowClickRef.current = isTitleEditing();
    },
    onClickCapture: (event) => {
      if (!swallowClickRef.current && !isTitleEditing()) return;
      swallowClickRef.current = false;
      swallow(event);
      endTitleEditing();
    },
  };
};
