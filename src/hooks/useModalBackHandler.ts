import { useEffect, useRef } from 'react';
import {
  getCurrentKovaState,
  isKovaState,
  popModalHistoryIfActive,
  pushModalHistory,
  type KovaModalId,
} from '../lib/navigationHistory.ts';

/**
 * Synchronizes a local modal's open state with browser/Android Back navigation.
 * Pressing Back closes the modal first instead of leaving the current screen.
 */
export function useModalBackHandler(
  isOpen: boolean,
  modalId: KovaModalId,
  onClose: () => void,
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const pushedRef = useRef(false);
  const closedByPopRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      if (pushedRef.current && !closedByPopRef.current) {
        popModalHistoryIfActive(modalId);
      }
      pushedRef.current = false;
      closedByPopRef.current = false;
      return;
    }

    const current = getCurrentKovaState();
    if (current?.modal !== modalId) {
      pushModalHistory(modalId);
    }
    pushedRef.current = true;
    closedByPopRef.current = false;

    const handlePopState = (event: PopStateEvent) => {
      const state = isKovaState(event.state) ? event.state : null;
      if (state?.modal !== modalId) {
        closedByPopRef.current = true;
        pushedRef.current = false;
        onCloseRef.current();
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isOpen, modalId]);
}
