import { useEffect, useRef } from 'react';

/**
 * Android's Back can dismiss the IME without blurring the focused input, so a
 * text entry would stay "active" with the keyboard already gone. Calls
 * `onDismiss` once on each keyboard open -> closed transition while
 * `isEntryActive`. Never fires when the keyboard was not detected open first
 * (e.g. desktop, where useKeyboardStatus never reports it open).
 */
export const useKeyboardDismiss = (
  isKeyboardOpen: boolean,
  isEntryActive: boolean,
  onDismiss: () => void,
) => {
  const wasKeyboardOpenRef = useRef(false);

  useEffect(() => {
    const wasKeyboardOpen = wasKeyboardOpenRef.current;
    wasKeyboardOpenRef.current = isKeyboardOpen;

    if (wasKeyboardOpen && !isKeyboardOpen && isEntryActive) onDismiss();
  }, [isEntryActive, isKeyboardOpen, onDismiss]);
};
