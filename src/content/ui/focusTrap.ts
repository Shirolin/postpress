/**
 * Shadow-DOM-aware focus-trap utilities for modal dialogs.
 *
 * Keeps keyboard focus (`Tab` / `Shift+Tab`) inside the dialog container while
 * skipping disabled, inert, negative-tabindex, and hidden descendants.
 */

export const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"]):not([inert])',
  'a[href]:not([tabindex="-1"]):not([inert])',
  'area[href]:not([tabindex="-1"]):not([inert])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]):not([inert])',
  'select:not([disabled]):not([tabindex="-1"]):not([inert])',
  'textarea:not([disabled]):not([tabindex="-1"]):not([inert])',
  '[tabindex]:not([tabindex="-1"]):not([disabled]):not([inert])',
].join(', ');

/**
 * Resolves the truly focused element across open Shadow DOM boundaries.
 *
 * `document.activeElement` only returns the shadow host when focus sits inside
 * a shadow tree, so it cannot be compared against nodes queried from within
 * that tree. Walking `shadowRoot.activeElement` yields the real inner element,
 * while light-DOM trees (such as the `.ptc-scope` dev harness) return
 * `document.activeElement` directly.
 */
export function getDeepActiveElement(root: Document | ShadowRoot = document): Element | null {
  let active: Element | null = root.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}

/**
 * Checks whether an element is visible and not hidden by ancestor attributes
 * or CSS visibility/display rules without relying on layout APIs
 * (`getBoundingClientRect` / `offsetHeight`), which are unavailable in the
 * headless Node DOM shim.
 */
export function isElementVisible(el: HTMLElement, boundary?: HTMLElement): boolean {
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) {
    return false;
  }

  const computeStyle = typeof getComputedStyle === 'function' ? getComputedStyle : null;

  if (computeStyle) {
    const ownStyle = computeStyle(el);
    if (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse') {
      return false;
    }

    let curr: Element | null = el;
    while (curr) {
      if (computeStyle(curr).display === 'none') {
        return false;
      }
      if (curr === boundary) break;
      curr = curr.parentElement;
    }
    return true;
  }

  // Fallback for DOM shims without `getComputedStyle`: inspect inline styles.
  const ownVisibility = el.style?.visibility;
  if (ownVisibility === 'hidden' || ownVisibility === 'collapse') {
    return false;
  }

  let curr: HTMLElement | null = el;
  while (curr) {
    if (curr.style?.display === 'none') {
      return false;
    }
    if (curr === boundary) break;
    curr = curr.parentElement;
  }
  return true;
}

function hasNegativeTabIndex(el: HTMLElement): boolean {
  const raw = el.getAttribute('tabindex');
  if (raw === null) return false;
  const parsed = Number.parseInt(raw, 10);
  return !Number.isNaN(parsed) && parsed < 0;
}

/**
 * Returns all currently visible, enabled, keyboard-tabbable descendants inside
 * `container` in document order.
 */
export function getTabbableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute('disabled') || (el as HTMLButtonElement).disabled === true) {
      return false;
    }
    if (el.hasAttribute('inert') || hasNegativeTabIndex(el)) {
      return false;
    }
    return isElementVisible(el, container);
  });
}

/**
 * Traps `Tab` and `Shift+Tab` keyboard navigation inside `dialog`.
 */
export function trapFocusOnTab(e: KeyboardEvent, dialog: HTMLElement): void {
  if (e.key !== 'Tab') return;

  const tabbables = getTabbableElements(dialog);
  if (tabbables.length === 0) {
    e.preventDefault();
    dialog.focus();
    return;
  }

  const first = tabbables[0];
  const last = tabbables[tabbables.length - 1];
  const current = getDeepActiveElement();

  // When focus sits on the dialog container itself (initial deferred focus) or
  // has escaped outside the dialog, move to the appropriate boundary control so
  // Shift+Tab never leaks back onto the host page.
  if (!current || current === dialog || !dialog.contains(current)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }

  if (e.shiftKey && current === first) {
    e.preventDefault();
    last.focus();
    return;
  }

  if (!e.shiftKey && current === last) {
    e.preventDefault();
    first.focus();
    return;
  }

  // If focus sits on a non-tabbable descendant (e.g. tabindex="-1") outside the
  // [first, last] range, prevent native Tab/Shift+Tab from escaping the dialog.
  if (
    !tabbables.includes(current as HTMLElement) &&
    typeof first.compareDocumentPosition === 'function'
  ) {
    const FOLLOWING = 4;
    const PRECEDING = 2;
    if (!e.shiftKey && (last.compareDocumentPosition(current) & FOLLOWING) !== 0) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && (first.compareDocumentPosition(current) & PRECEDING) !== 0) {
      e.preventDefault();
      last.focus();
    }
  }
}
