/**
 * Brings a diff entry to the top of the viewport, just under GitHub's sticky bars, and keeps it there while the page
 * settles. GitHub's own scroll from a tree item is not to be trusted here: the classic view calls `scrollIntoView()`
 * (smooth, by its stylesheet) and at once `scrollBy(0, -100)`, which cancels the smooth scroll and leaves the page
 * 100px up from where it was; bars that only stick once scrolled, and diffs above that render late, move the target
 * after any one-shot scroll.
 */

/** Space between the lowest sticky bar and the file's header. */
const GAP = 8;
/** How long the entry is held in place after the jump: GitHub may still scroll, and diffs above may still load. */
const HOLD_MS = 1200;
/** How long to wait for an entry that is not on the page yet (the classic view loads its diffs in batches). */
const APPEAR_MS = 4000;
/** Input that means the reader is scrolling on their own: the hold lets go at once. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

let cancelHold: (() => void) | null = null;

function stickyAncestor(element: Element, outside: Element): HTMLElement | null {
  for (let el: Element | null = element; el !== null && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (outside.contains(el)) return null;
    const position = getComputedStyle(el).position;
    if (position === 'sticky' || position === 'fixed') return el as HTMLElement;
  }
  return null;
}

/**
 * How far down the viewport GitHub's sticky or fixed bars reach over the entry's column. Bars inside the diff list
 * (the classic view's sticky file headers) do not count: where they stick depends on where the page is.
 */
function coveredTop(entry: HTMLElement, list: HTMLElement): number {
  if (typeof document.elementFromPoint !== 'function') return 0;
  const box = entry.getBoundingClientRect();
  const x = Math.min(Math.max(box.left + Math.min(box.width / 2, 240), 1), window.innerWidth - 1);
  let covered = 0;
  for (let step = 0; step < 8; step += 1) {
    const y = covered + 1;
    if (y >= window.innerHeight / 2) break;
    const hit = document.elementFromPoint(x, y);
    if (hit === null || entry.contains(hit)) break;
    const bar = stickyAncestor(hit, list);
    const bottom = bar?.getBoundingClientRect().bottom ?? 0;
    if (bottom <= y) break;
    covered = bottom;
  }
  return covered;
}

/** Scrolls so the entry's top sits under the sticky bars; true when it was already there. */
function place(entry: HTMLElement, list: HTMLElement): boolean {
  if (!entry.isConnected || entry.getClientRects().length === 0) return true;
  const delta = entry.getBoundingClientRect().top - (coveredTop(entry, list) + GAP);
  if (Math.abs(delta) < 1) return true;
  window.scrollBy({ top: delta, behavior: 'instant' });
  return false;
}

export interface EntryTarget {
  /** The diff entry's root. */
  readonly entry: HTMLElement;
  /** The diff container holding it. */
  readonly list: HTMLElement;
}

/**
 * Jumps to the entry `locate` finds and holds it there until the page settles or the reader scrolls. `locate` is asked
 * again whenever the entry it gave leaves the page (React remounts the list), and until it finds one.
 */
export function scrollToEntry(locate: () => EntryTarget | null): void {
  cancelHold?.();
  let until = performance.now() + APPEAR_MS;
  let target: EntryTarget | null = null;
  let frame = 0;
  const stop = (): void => {
    window.cancelAnimationFrame(frame);
    for (const type of USER_SCROLL_EVENTS) window.removeEventListener(type, stop, true);
    if (cancelHold === stop) cancelHold = null;
  };
  cancelHold = stop;
  for (const type of USER_SCROLL_EVENTS) window.addEventListener(type, stop, { capture: true, passive: true });
  const tick = (): void => {
    if (target === null || !target.entry.isConnected) {
      const found = locate();
      if (target === null && found !== null) until = performance.now() + HOLD_MS;
      target = found;
    }
    if (target !== null) place(target.entry, target.list);
    if (performance.now() >= until) stop();
    else frame = window.requestAnimationFrame(tick);
  };
  tick();
}
