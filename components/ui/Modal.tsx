import React, { cloneElement, isValidElement, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * The one pop-up window wrapper for the hub. It owns the backdrop and the
 * behaviour every pop-up should share, while the panel inside keeps whatever
 * look it already had:
 *
 *  - role="dialog" + aria-modal on the panel, labelled by `label`/`labelledBy`
 *  - Escape and a click on the backdrop call `onClose` (only for the top-most
 *    pop-up, so a confirm on top of a form closes first). `dismissible={false}`
 *    turns both off for must-acknowledge alerts.
 *  - Tab stays inside the pop-up; focus goes back where it was on close
 *  - the page behind doesn't scroll, and a panel taller than the screen can be
 *    scrolled to its top and bottom instead of being cut off
 *  - it is drawn into <body>, so a page that sits in 3D (Metro's depth layers)
 *    can't become the backdrop's frame and trap it inside the page
 *
 * To warn before losing edits, pass an `onClose` from `useGuardedClose`.
 */

interface ModalProps {
  /** Escape / backdrop click. Pass a guarded close when the pop-up has a form. */
  onClose: () => void;
  /** The panel: exactly one element. */
  children: React.ReactElement;
  /** Stacking order; pop-ups opened from other pop-ups need a higher one. */
  z?: number;
  /** false = Escape and backdrop clicks do nothing (alerts that must be acknowledged). */
  dismissible?: boolean;
  /** Slides up from the bottom on phones. */
  sheet?: boolean;
  /** 'urgent' darkens the backdrop more (safety alerts, pit announcements). */
  tone?: 'default' | 'urgent';
  /** Accessible name when the panel has no visible title id. */
  label?: string;
  /** id of the element that names the pop-up. */
  labelledBy?: string;
}

// Pop-ups open right now, oldest first. Only the one drawn on top (highest z,
// newest among equals) reacts to keys and backdrop clicks.
const stack: { id: string; z: number }[] = [];
let scrollLocks = 0;
let savedOverflow = '';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

export function isTopModal(id: string): boolean {
  let top: { id: string; z: number } | undefined;
  for (const entry of stack) if (!top || entry.z >= top.z) top = entry;
  return top?.id === id;
}

const Modal: React.FC<ModalProps> = ({
  onClose, children, z = 100, dismissible = true, sheet = false, tone = 'default', label, labelledBy,
}) => {
  const id = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const downOnBackdrop = useRef(false);
  // Read through refs so the effects below don't re-run (and re-steal focus)
  // every time the parent re-renders with a new inline onClose.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const zRef = useRef(z);
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;

  useEffect(() => {
    stack.push({ id, z: zRef.current });
    if (scrollLocks++ === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    const previouslyFocused = document.activeElement as HTMLElement | null;
    // Respect autoFocus inside the panel; otherwise focus the panel itself
    // (not the first input, which would pop the phone keyboard).
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.isComposing) return;
        e.preventDefault();
        if (dismissibleRef.current) onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const items = focusables(panelRef.current);
        if (items.length === 0) { e.preventDefault(); panelRef.current.focus(); return; }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === panelRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
        else if (!panelRef.current.contains(active)) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const i = stack.findIndex((entry) => entry.id === id);
      if (i !== -1) stack.splice(i, 1);
      if (--scrollLocks === 0) document.body.style.overflow = savedOverflow;
      // Only hand focus back if it would otherwise be lost to <body>.
      if (previouslyFocused && document.contains(previouslyFocused)
        && (!document.activeElement || document.activeElement === document.body)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [id]);

  const backdropTone = tone === 'urgent' ? 'bg-black/90' : 'bg-black/70';
  const align = sheet ? 'items-end sm:items-center p-0 sm:p-4' : 'items-center p-4';

  // A click counts as "outside" only when it both starts and ends on the
  // backdrop, so selecting text in a field and releasing outside doesn't close.
  const backdropProps = {
    onPointerDown: (e: React.PointerEvent) => { downOnBackdrop.current = e.target === e.currentTarget; },
    onClick: (e: React.MouseEvent) => {
      if (e.target === e.currentTarget && downOnBackdrop.current && dismissible && isTopModal(id)) onClose();
      downOnBackdrop.current = false;
    },
  };

  const panel = isValidElement(children)
    ? cloneElement(children as React.ReactElement<any>, {
        ref: (el: HTMLElement | null) => { panelRef.current = el; },
        role: 'dialog',
        'aria-modal': true,
        'aria-label': labelledBy ? undefined : label,
        'aria-labelledby': labelledBy,
        tabIndex: -1,
        className: `${(children.props as any).className ?? ''} outline-none`,
      })
    : children;

  return createPortal(
    <div
      className={`fixed inset-0 ${backdropTone} backdrop-blur-sm overflow-y-auto overscroll-contain animate-in fade-in duration-200`}
      style={{ zIndex: z }}
      data-modal-backdrop=""
    >
      <div className={`min-h-full flex justify-center ${align}`} {...backdropProps}>
        {panel}
      </div>
    </div>,
    document.body,
  );
};

export default Modal;
