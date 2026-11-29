
import React, { createContext, useContext, useState, useCallback, useEffect, useRef, ReactNode } from 'react';
import ConfirmationModal from '../components/shared/ConfirmationModal';
import { useModalBackHandler } from './useModalBackHandler';

/**
 * [Precautions for Global Confirmation Service]
 * 1. PWA Back Button: Must use `useModalBackHandler` to hook into browser history.
 *    Failure to do so will cause the app to close or history to break on mobile back press.
 * 2. Z-Index Layering: Must use `z-[110]` to appear ABOVE the Inspector (`z-[100]`).
 * 3. Atomic Updates: Ensure only one confirmation can be active at a time to prevent stack issues.
 */

interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDangerous?: boolean;
  hideCancel?: boolean;
}

interface ConfirmationContextType {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmationContext = createContext<ConfirmationContextType | undefined>(undefined);

export const ConfirmationProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
  } | null>(null);
  const isClosingRef = useRef(false);
  const pendingResolutionRef = useRef<(() => void) | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setModalState({
        isOpen: true,
        options,
        resolve,
      });
    });
  }, []);

  const settle = useCallback((result: boolean) => {
    if (modalState) {
      pendingResolutionRef.current = () => modalState.resolve(result);
      setModalState(null);
    }
  }, [modalState]);

  // Hook into mobile back button behavior
  // Important: This is the core requirement for PWA "precautions" mentioned by user
  const { triggerClose } = useModalBackHandler(!!modalState?.isOpen, () => settle(false), 'global-confirm', { immediate: true });

  useEffect(() => {
    if (modalState || !pendingResolutionRef.current) return;
    const resolve = pendingResolutionRef.current;
    pendingResolutionRef.current = null;
    isClosingRef.current = false;
    // Commit the closed modal and its history cleanup before a caller can open another.
    resolve();
  }, [modalState]);

  const handleClose = useCallback(async (result: boolean) => {
    if (!modalState || isClosingRef.current) return;
    isClosingRef.current = true;
    // Complete the shared history traversal before callers mutate data or reload.
    // Native Back already consumed its entry and goes directly through settle().
    await triggerClose(1, { waitForPopstate: true });
    settle(result);
  }, [modalState, settle, triggerClose]);

  return (
    <ConfirmationContext.Provider value={{ confirm }}>
      {children}
      {modalState && (
        <ConfirmationModal
          isOpen={modalState.isOpen}
          title={modalState.options.title}
          message={modalState.options.message}
          confirmText={modalState.options.confirmText}
          cancelText={modalState.options.cancelText}
          isDangerous={modalState.options.isDangerous}
          hideCancel={modalState.options.hideCancel}
          zIndexClass="z-[110]" // [Precaution] Must be above Inspector (z-100)
          onConfirm={() => handleClose(true)}
          onCancel={() => handleClose(false)}
        />
      )}
    </ConfirmationContext.Provider>
  );
};

/** For hooks that also run outside the provider (e.g. isolated hook tests). */
export const useOptionalConfirm = () => useContext(ConfirmationContext)?.confirm;

export const useConfirm = () => {
  const context = useContext(ConfirmationContext);
  if (!context) {
    throw new Error('useConfirm must be used within a ConfirmationProvider');
  }
  return context;
};
