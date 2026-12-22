/**
 * Opening a file from the file tree replaces the page's history entry instead of adding one, so Back leaves the diff
 * rather than stepping through every file opened. GitHub adds an entry in two ways: a plain `#diff-…` link (classic
 * view, commit pages), or, in the new Files changed view, `replaceState` and then `pushState` with the same URL. Both
 * are caught by the Navigation API's `navigate` event, which also reaches a userscript manager's isolated world, where
 * patching `history` would not touch the page's own. A browser without that API keeps GitHub's behaviour.
 */

/** How long after a click in the tree GitHub's navigation is still taken for that click's. */
const CLICK_MS = 1000;

let clickedAt = Number.NEGATIVE_INFINITY;

/** A press on a tree row, by mouse or keyboard. Our own section's rows click GitHub's, so they come through here too. */
function onTreePress(event: MouseEvent | KeyboardEvent): void {
  if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
  // With a modifier the file opens elsewhere (a new tab).
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (event.target instanceof Element && event.target.closest('ul[role="tree"] li') !== null) clickedAt = performance.now();
}

function onNavigate(event: NavigateEvent): void {
  if (event.navigationType !== 'push' || !event.cancelable || performance.now() - clickedAt > CLICK_MS) return;
  const here = new URL(window.location.href);
  const target = new URL(event.destination.url);
  if (!target.hash.startsWith('#diff-') || target.origin !== here.origin || target.pathname !== here.pathname || target.search !== here.search) return;
  clickedAt = Number.NEGATIVE_INFINITY;
  event.preventDefault();
  // Already at that URL (GitHub's replaceState came first): dropping the push is all there is to do.
  if (target.href !== here.href) window.location.replace(target.href);
}

/** Listens from now on; `enabled` is asked at each navigation, since settings and page change without a page load. */
export function watchTreeHistory(enabled: () => boolean): void {
  const navigation = (window as { navigation?: Navigation }).navigation;
  if (navigation === undefined) return;
  document.addEventListener('click', onTreePress, true);
  document.addEventListener('keydown', onTreePress, true);
  navigation.addEventListener('navigate', (event) => {
    if (enabled()) onNavigate(event);
  });
}
