import { useCallback, useEffect, useRef } from 'react';
import { confirmDialog } from './feedback';

/**
 * Lost-edit protection for pop-up forms.
 *
 *   const dirty = useDirty(form, open);          // true once the form differs from when it opened
 *   const close = useGuardedClose(dirty, onClose); // asks before throwing edits away
 *   <Modal onClose={close}> ... <button onClick={close}>Cancel</button>
 *
 * While dirty, leaving or reloading the page also asks (browser prompt).
 */

const sig = (value: unknown): string => {
  try { return JSON.stringify(value) ?? ''; } catch { return String(Math.random()); }
};

/**
 * True when `value` differs from what it was when `open` last became true.
 * Pass `open` for forms that live in a parent and are shown conditionally;
 * omit it for a component that mounts with the pop-up. A change in
 * `resetKey` makes the current value the new baseline.
 */
export function useDirty(value: unknown, open: boolean = true, resetKey?: unknown): boolean {
  const baseline = useRef<string | null>(null);
  const wasOpen = useRef(false);
  const lastKey = useRef<string | undefined>(undefined);
  const key = resetKey === undefined ? undefined : sig(resetKey);
  // Re-baseline when the pop-up opens, or when `resetKey` changes while open
  // (e.g. after an in-place "Save progress").
  if (open && (!wasOpen.current || key !== lastKey.current)) baseline.current = sig(value);
  if (!open) baseline.current = null;
  wasOpen.current = open;
  lastKey.current = key;
  return open && baseline.current !== null && sig(value) !== baseline.current;
}

/** Warn on reload / tab close while there are unsaved edits. */
export function useBeforeUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}

/**
 * Wraps `onClose` so that, while `dirty`, it asks before discarding. Returns a
 * stable function, safe for Escape, backdrop, X and Cancel.
 */
export function useGuardedClose(dirty: boolean, onClose: () => void, message?: string): () => void {
  useBeforeUnload(dirty);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const asking = useRef(false);
  return useCallback(() => {
    if (!dirtyRef.current) { closeRef.current(); return; }
    if (asking.current) return;
    asking.current = true;
    confirmDialog({
      title: 'Discard your changes?',
      message: message || "You have edits that haven't been saved.",
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      danger: true,
    }).then((ok) => {
      asking.current = false;
      if (ok) closeRef.current();
    });
  }, [message]);
}
