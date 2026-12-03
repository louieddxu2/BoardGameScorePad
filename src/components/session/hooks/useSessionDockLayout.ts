import { useLatchedViewportOffset } from '../../../hooks/useVisualViewportOffset';
import { getSessionOccupiedBottom, getSessionPanelDockOffset } from '../../../utils/sessionViewport';

interface DockLayoutInput {
  keyboardOffset: number;
  isKeyboardOpen: boolean;
  isInputFocused: boolean;
  isToolboxInputFocused: boolean;
  panelHeight: string;
}

/**
 * Where the input panel docks and how much of the bottom it covers. The app compensates
 * for the on-screen keyboard only while one of the session's own inputs has focus.
 */
export function useSessionDockLayout({ keyboardOffset, isKeyboardOpen, isInputFocused, isToolboxInputFocused, panelHeight }: DockLayoutInput) {
  const stableKeyboardOffset = useLatchedViewportOffset(keyboardOffset, isToolboxInputFocused);
  const isNativeKeyboardCompensationActive = isKeyboardOpen && (isInputFocused || isToolboxInputFocused);
  const dataset = typeof document !== 'undefined' ? document.documentElement.dataset : undefined;
  const isAndroidBrowser = dataset?.android === 'true' && dataset?.standalone !== 'true';
  const idleDockOffset = isAndroidBrowser ? 'var(--app-safe-area-bottom)' : 'var(--bottom-ui-safe-gap)';
  return {
    panelDockOffset: getSessionPanelDockOffset(stableKeyboardOffset, isNativeKeyboardCompensationActive, idleDockOffset),
    occupiedBottom: getSessionOccupiedBottom(panelHeight, stableKeyboardOffset, isNativeKeyboardCompensationActive, idleDockOffset),
  };
}
