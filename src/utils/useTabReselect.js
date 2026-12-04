import { useEffect, useRef } from 'react';

/**
 * Run when the user taps the nav icon for a module they are already on.
 * The handler should return true if it closed a sub-view or detail, so the
 * app will not also scroll to the top on this tap.
 */
export function useTabReselect(tab, handler) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (typeof window === 'undefined' || !tab) return undefined;
    const onReselect = (e) => {
      if (e.detail?.tab !== tab) return;
      try {
        if (handlerRef.current?.(e)) {
          if (e.detail) e.detail.closed = true;
        }
      } catch { /* ignore */ }
    };
    window.addEventListener('libos:reselect-tab', onReselect, true);
    return () => window.removeEventListener('libos:reselect-tab', onReselect, true);
  }, [tab]);
}
