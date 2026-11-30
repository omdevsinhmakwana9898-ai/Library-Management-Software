import { useEffect, useRef } from 'react';
import { pushModal } from './appHistory';

// While `open` is true, the browser Back button calls onClose instead of
// leaving the screen. Closing from the UI (X / cancel) pops this history
// entry, so the next Back goes to the screen before, and Forward calls
// onReopen when provided.
export function useBackClose(open, onClose, onReopen) {
  const closeRef = useRef(onClose);
  const reopenRef = useRef(onReopen);
  closeRef.current = onClose;
  reopenRef.current = onReopen;
  useEffect(() => {
    if (!open) return undefined;
    return pushModal({
      onClose: () => closeRef.current && closeRef.current(),
      onReopen: () => reopenRef.current && reopenRef.current(),
    });
  }, [open]);
}

function defaultClosed(value) {
  return typeof value === 'boolean' ? false : null;
}

// Shared helper for every detail panel / modal: pass the state value and its
// setter. Closing pops the history entry; Forward restores the same value.
export function useHistoryLayer(value, setValue, { closed = defaultClosed(value) } = {}) {
  const open = value !== closed && value != null && value !== false;
  const latest = useRef(value);
  if (open) latest.current = value;
  const setRef = useRef(setValue);
  setRef.current = setValue;
  useBackClose(
    open,
    () => setRef.current(closed),
    () => setRef.current(latest.current),
  );
}
