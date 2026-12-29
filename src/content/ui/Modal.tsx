import type { ComponentChildren, JSX } from 'preact';
import { useCallback, useEffect, useRef } from 'preact/hooks';
import type { Locale } from '../../types/card.ts';
import { getTranslation } from '../i18n.ts';
import { X } from 'lucide-preact';
import { brandMarkSvg } from './brandMark.ts';
import { trapFocusOnTab } from './focusTrap.ts';

let activeScrollLocks = 0;
let previousOverflow = '';
let previousPaddingRight = '';
let previousDocOverflow = '';
let previousScrollY = 0;

/**
 * Freezes the host page's scroll while the modal is open.
 *
 * The lock is applied to documentElement, which is the scrolling element on an
 * X page; locking only body left the document scrollable and reset the position
 * to the top on release. The offset is also captured explicitly and restored,
 * because the host page is a single-page app whose layout can shift while the
 * overlay is mounted.
 */
export function lockScroll(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  if (activeScrollLocks === 0) {
    const docEl = document.documentElement;
    const body = document.body;
    const scrollbarWidth = window.innerWidth - (docEl?.clientWidth || body?.clientWidth || 0);

    previousScrollY = window.scrollY || docEl?.scrollTop || 0;
    previousDocOverflow = docEl ? docEl.style.overflow : '';
    previousOverflow = body ? body.style.overflow : '';
    previousPaddingRight = body ? body.style.paddingRight : '';

    if (docEl) {
      docEl.style.overflow = 'hidden';
    }
    if (body) {
      body.style.overflow = 'hidden';
      if (scrollbarWidth > 0) {
        // Added to whatever the page already had, not written over it. The
        // padding stands in for the scrollbar that just went away, so replacing
        // an offset the page already carried under-compensates by exactly that
        // offset and the content jumps sideways as the modal opens.
        const existing = Number.parseFloat(body.style.paddingRight) || 0;
        body.style.paddingRight = `${existing + scrollbarWidth}px`;
      }
    }
  }
  activeScrollLocks++;
}

export function unlockScroll(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  // A release with nothing held is not a release. Falling through here would
  // write whatever the *last* lock captured onto a page that is not locked —
  // an unlock from a modal that was torn down twice restored an overflow the
  // host page had long since moved past.
  if (activeScrollLocks === 0) return;

  activeScrollLocks--;
  if (activeScrollLocks > 0) return;

  const docEl = document.documentElement;
  if (docEl) {
    docEl.style.overflow = previousDocOverflow;
  }
  if (document.body) {
    document.body.style.overflow = previousOverflow;
    document.body.style.paddingRight = previousPaddingRight;
  }

  // Restored after the overflow change so the offset survives.
  window.scrollTo(0, previousScrollY);
}

export interface ModalProps {
  isOpen?: boolean;
  locale?: Locale;
  /** Short context line shown next to the brand in the header. */
  summary?: string;
  onClose: () => void;
  /**
   * A full-width strip between the header and the panes: for a notice that is
   * about the whole dialog rather than about the preview it sits above.
   *
   * Rendered as a child of the dialog, not of `.modal-body` -- the body is a
   * two-pane flex row, and a third child would become a third column.
   */
  banner?: ComponentChildren;
  children: ComponentChildren;
}

/**
 * Runs `run` on the next frame, or on the next task where frames do not exist
 * (the DOM shim the tiers run against has no `requestAnimationFrame`).
 */
function nextFrame(run: () => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(() => run());
  }
  return setTimeout(run, 0) as unknown as number;
}

function cancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle);
    return;
  }
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

export function Modal({ isOpen = true, locale, summary, onClose, banner, children }: ModalProps): JSX.Element | null {
  const t = getTranslation(locale);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  // Captured before the dialog steals focus, so it can be restored on close.
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  // Guards the initial focus so a later re-render cannot yank focus back.
  const hasFocusedRef = useRef(false);
  // The frame the initial focus is queued on, so a close can take it back.
  const focusFrameRef = useRef<number | null>(null);

  const cancelPendingFocus = useCallback(() => {
    if (focusFrameRef.current === null) return;
    cancelFrame(focusFrameRef.current);
    focusFrameRef.current = null;
  }, []);

  /**
   * Callback ref rather than a plain ref read inside the effect: Preact has
   * not attached the node during the first effect pass, so reading it from
   * there would silently do nothing. This fires the moment the node is
   * inserted.
   *
   * The callback identity must stay stable. An inline ref is re-invoked on
   * every render — Preact detaches it with `null` and reattaches the node —
   * which pulled focus back onto the dialog each time a control was changed
   * and broke arrow-key navigation inside the radio groups.
   */
  const attachDialog = useCallback(
    (node: HTMLDivElement | null) => {
      dialogRef.current = node;
      if (node) {
        if (!restoreFocusRef.current) {
          restoreFocusRef.current = document.activeElement as HTMLElement | null;
        }
        return;
      }
      // The dialog left the tree (closed, or remounted between renders): a
      // focus still queued for it would land on whatever replaced it.
      cancelPendingFocus();
    },
    [cancelPendingFocus]
  );

  useEffect(() => {
    if (!isOpen) {
      // Reset so a reopen (without unmounting) focuses the dialog again.
      hasFocusedRef.current = false;
      cancelPendingFocus();
      return;
    }

    lockScroll();

    // The initial focus is deferred to the next frame, and this is a measured
    // performance rule, not a preference. Focusing a dialog that was just
    // inserted makes the browser run the host page's first style and layout
    // pass before `focus()` returns — 180–280 ms of blocking on an X status
    // page, over half of the first card open. Nothing the card drew is on
    // screen before that frame anyway, so the click returns first and the
    // dialog takes focus in the frame that paints the card. A plain
    // `focus({ preventScroll: true })` does not help: measured, it costs the
    // same.
    //
    // Guarded so it can only ever fire once: an unguarded focus here runs
    // after the first user interaction and pulls focus off whatever control
    // was just used.
    const node = dialogRef.current;
    if (!hasFocusedRef.current && node) {
      hasFocusedRef.current = true;
      cancelPendingFocus();
      focusFrameRef.current = nextFrame(() => {
        focusFrameRef.current = null;
        // Closed between the click and this frame: the dialog is gone, and a
        // focus here would pull the caret back off whatever the user moved to.
        if (!node.isConnected) return;
        node.focus();
      });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }

      // Trap Tab inside the dialog: the host page behind the overlay must
      // stay unreachable while the modal is open.
      const dialog = dialogRef.current;
      if (e.key !== 'Tab' || !dialog) return;

      trapFocusOnTab(e, dialog);
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      cancelPendingFocus();
      unlockScroll();
      // The container may already be detached at this point, so guard the
      // restore instead of assuming the trigger still exists.
      const restore = restoreFocusRef.current;
      if (restore && document.contains(restore)) {
        restore.focus();
      }
      restoreFocusRef.current = null;
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleBackdropClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget || (e.target as HTMLElement).id === 'post-to-card-backdrop') {
      onClose();
    }
  };

  const handleDialogClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
  };

  return (
    <div id="post-to-card-backdrop" onClick={handleBackdropClick}>
      <div
        id="post-to-card-dialog"
        ref={attachDialog}
        class="post-to-card-dialog"
        onClick={handleDialogClick}
        role="dialog"
        aria-modal="true"
        aria-labelledby="post-to-card-title"
        // The panel is rendered inside the page's own document, so without this
        // the browser and a screen reader take the interface for whatever
        // language X is in. It also decides where CJK punctuation gets its width.
        lang={locale}
        tabIndex={-1}
      >
        {/* Header */}
        <div class="modal-header">
          <div class="modal-brand">
            {/* The `color` variant: this header is our own dark panel, the one
                kind of surface the brand is allowed to be itself on, so the
                press is drawn in its mint rather than inheriting the header's
                white. `.modal-brand-icon` in `modal.css` still says the mark
                strokes in `currentColor`; that comment predates this and could
                not be corrected here -- the stylesheet is outside this change's
                file whitelist. The box does still only size the slot. */}
            <div
              class="modal-brand-icon"
              dangerouslySetInnerHTML={{ __html: brandMarkSvg(19, 'color') }}
              aria-hidden="true"
            />
            <h1 id="post-to-card-title" class="modal-brand-name">{t.brandName}</h1>
            {summary && <span class="modal-header-summary">{summary}</span>}
          </div>
          <button
            type="button"
            class="modal-close-btn"
            onClick={onClose}
            aria-label={t.close}
            title={t.close}
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        {/* Between the header and the panes, so it spans the dialog's full width
            without becoming a third column of `.modal-body`'s flex row -- which
            is what squeezed the preview when it lived inside the body. */}
        {banner}

        {/* Body */}
        <div class="modal-body">
          {children}
        </div>
      </div>
    </div>
  );
}
