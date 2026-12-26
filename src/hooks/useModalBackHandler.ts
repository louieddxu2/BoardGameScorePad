import { useEffect, useRef, useState } from 'react';
import { popupLayer } from '../utils/layers';

/**
 * 追蹤目前開啟的 modal ID 堆疊。
 */
const getModalStack = (): string[] => (window as any).__modalStack || [];
const setModalStack = (stack: string[]) => { (window as any).__modalStack = stack; };

/** Read the existing stack without adding another keyboard/modal registry. */
export const getTopModalId = (): string | undefined => {
  const stack = getModalStack();
  return stack[stack.length - 1];
};

/** 供 App.tsx 查詢：是否有 modal 正在管理歷史紀錄？ */
export const hasActiveModals = () => getModalStack().length > 0;

/** Allow toolbox transitions to await navigation; keep legacy timing for other modals. */
const navigateBackSilently = (steps: number, waitForPopstate: boolean): Promise<void> => new Promise(resolve => {
  (window as any).__silentBack = ((window as any).__silentBack || 0) + 1;
  let settled = false;
  const settleHistory = (event?: PopStateEvent) => {
    if (settled) return;
    settled = true;
    window.removeEventListener('popstate', settleHistory);
    window.clearTimeout(timer);
    const finish = () => {
      (window as any).__silentBack = Math.max(0, ((window as any).__silentBack || 0) - 1);
      resolve();
    };
    // Native events can drain microtasks between listeners. Keep the guard
    // through the whole popstate dispatch, including a re-bound App listener.
    if (event) window.setTimeout(finish, 0);
    else finish();
  };
  if (waitForPopstate) window.addEventListener('popstate', settleHistory, { once: true });
  // A coordinated toolbox reopen must not overtake a slow native traversal.
  const timer = waitForPopstate ? undefined : window.setTimeout(settleHistory, steps * 100);
  if (steps === 1) window.history.back();
  else window.history.go(-steps);
});

/**
 * Programmatic view changes (for example, another tab taking over a live
 * multiplayer room) can unmount several history-managed controls at once.
 * Remove their registrations first and consume their history entries in one
 * coordinated navigation so individual cleanup effects cannot over-navigate.
 */
export const dismissActiveModalsForViewChange = (onHistorySettled?: () => void) => {
  const steps = getModalStack().length;
  if (steps === 0) {
    onHistorySettled?.();
    return;
  }

  setModalStack([]);
  window.dispatchEvent(new CustomEvent('modal-stack-changed'));
  (window as any).__silentBack = ((window as any).__silentBack || 0) + 1;
  let settled = false;
  const settleHistory = () => {
    if (settled) return;
    settled = true;
    window.removeEventListener('popstate', settleHistory);
    onHistorySettled?.();
  };
  window.addEventListener('popstate', settleHistory, { once: true });
  window.history.go(-steps);
  window.setTimeout(() => {
    (window as any).__silentBack = Math.max(0, ((window as any).__silentBack || 0) - 1);
    settleHistory();
  }, steps * 100);
};

/** 僅供測試使用：重置堆疊 */
export const _resetActiveCountForTesting = () => {
  setModalStack([]);
  delete (window as any).__silentBack;
};

/**
 * 處理「彈窗」與「瀏覽器上一頁」連動的 Hook。
 * 
 * 使用 ID 堆疊而非計數器，能更精確地決定哪個彈窗該回應返回鍵，
 * 並解決巢狀或快速連續開關彈窗時的同步問題。
 */
export const useModalBackHandler = (
  isOpen: boolean,
  onClose: () => void,
  modalId: string,
  {
    immediate = false,
    interceptBack,
  }: {
    immediate?: boolean;
    /**
     * Called when Back targets this modal. Return true to keep the modal open
     * (for example, to ask before discarding edits): its consumed history entry
     * is pushed again, so a later close still removes exactly one entry.
     */
    interceptBack?: () => boolean;
  } = {},
) => {
  const onCloseRef = useRef(onClose);
  const interceptBackRef = useRef(interceptBack);
  interceptBackRef.current = interceptBack;
  const isPoppedRef = useRef(false);
  const [order, setOrder] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const immediateRef = useRef(immediate);
  immediateRef.current = immediate;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // [Coordinated Close] Support dynamic steps back and stack synchronization
  const triggerClose = useRef((
    steps: number = 1,
    { waitForPopstate = immediateRef.current }: { waitForPopstate?: boolean } = {},
  ): Promise<void> => {
    const stack = getModalStack();
    const startIdx = Math.max(0, stack.length - steps);
    const newStack = stack.slice(0, startIdx);
    setModalStack(newStack);
    
    // Notify App that the modal stack has changed
    window.dispatchEvent(new CustomEvent('modal-stack-changed'));

    return navigateBackSilently(steps, waitForPopstate);
  }).current;

  useEffect(() => {
    if (isOpen) {
      isPoppedRef.current = false;
      setIsReady(false); // Reset guard

      // 1. 註冊到堆疊 (避免重複註冊)
      const currentStack = getModalStack();
      if (!currentStack.includes(modalId)) {
        const newStack = [...currentStack, modalId];
        setModalStack(newStack);
        setOrder(newStack.length);
        window.dispatchEvent(new CustomEvent('modal-stack-changed'));
      } else {
        setOrder(currentStack.indexOf(modalId) + 1);
      }

      // 2. 推入歷史紀錄
      window.history.pushState({ modal: modalId }, '');

      // Defer Phase 2: Wait for previous modal's back event to settle
      const timer = immediate ? undefined : setTimeout(() => setIsReady(true), 300);

      return () => {
        clearTimeout(timer);
        setIsReady(false);
        setOrder(0);

        // [Auto Detection] If ourselves already removed from stack, it means
        // we are part of triggerClose(steps) coordinated unmount -> skip history.back() 100%!
        const stack = getModalStack();
        const isRemovedByCoordinator = !stack.includes(modalId);

        const cleanupStack = () => {
          const s = getModalStack();
          setModalStack(s.filter(id => id !== modalId));
          window.dispatchEvent(new CustomEvent('modal-stack-changed'));
        };

        if (isPoppedRef.current || isRemovedByCoordinator) {
          // [Popstate or Coordinated UI triggered] skip back, just clean memory
          if (immediate) cleanupStack();
          else setTimeout(cleanupStack, 0);
        } else {
          // [Passive/Direct Single UI triggered] Clean memory and back
          cleanupStack();
          void navigateBackSilently(1, immediate);
        }
      };
    }
  }, [isOpen, modalId, immediate]);

  // Toolbox history is already coordinated, so it can listen without the legacy delay.
  useEffect(() => {
    if (isOpen && (isReady || immediate)) {
      const handlePopState = (e: PopStateEvent) => {
        if ((window as any).__silentBack) return;

        // [精確匹配] 只有位於堆疊最頂層的 ID 才會回應
        const stack = getModalStack();
        const topId = stack[stack.length - 1];
        if (topId !== modalId) return;

        if (interceptBackRef.current?.()) {
          // Re-arm the entry Back just consumed; the modal stays open and registered.
          window.history.pushState({ modal: modalId }, '');
          return;
        }

        isPoppedRef.current = true;
        if (immediate) e.stopImmediatePropagation();
        onCloseRef.current();
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
      };
    }
  }, [isOpen, isReady, modalId, immediate]);

  return {
    order,
    zIndex: isOpen ? popupLayer(order) : 0,
    triggerClose
  };
};
