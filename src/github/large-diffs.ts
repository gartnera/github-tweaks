import type { DiffEntry } from './diff-view';
import { readDiffView } from './diff-view';
import { ATTR_EXPANDED, ATTR_TEST } from './test-split';

/**
 * GitHub collapses two kinds of file behind a "Load diff" button: very large diffs and files it considers generated.
 * Only the first is expanded here; the reason GitHub writes beside the button tells them apart, in the classic view
 * (`aria-describedby` → "Large diffs are not rendered by default.") and the React one (the sentence beside the
 * button). Ported from Geld's apps/extension/src/github/large-diffs.ts (AGPL-3.0-only).
 */
const LARGE_REASON = /large diffs? (?:is|are) not rendered/i;
const LOAD_LABEL = /^\s*load diff\s*$/i;

/** Roots whose button was already clicked; a re-render that brings the button back gets a fresh root. */
const clicked = new WeakSet<Element>();

function explainsLargeDiff(button: HTMLButtonElement, root: HTMLElement): boolean {
  const describedBy = button.getAttribute('aria-describedby');
  if (describedBy !== null) {
    for (const id of describedBy.split(/\s+/)) {
      const reason = document.getElementById(id);
      if (reason !== null && LARGE_REASON.test(reason.textContent ?? '')) return true;
    }
  }
  // The reason is a sibling paragraph in the collapsed placeholder: the button's parent and grandparent only, never
  // past this file's root (which would read the neighbours' placeholders too).
  let scope: HTMLElement | null = button.parentElement;
  for (let depth = 0; scope !== null && scope !== root && depth < 2; depth += 1) {
    if (LARGE_REASON.test(scope.textContent ?? '')) return true;
    scope = scope.parentElement;
  }
  return false;
}

function loadDiffButton(root: HTMLElement): HTMLButtonElement | null {
  for (const button of root.querySelectorAll('button')) {
    if (button.disabled || !LOAD_LABEL.test(button.textContent ?? '')) continue;
    if (explainsLargeDiff(button, root)) return button;
  }
  return null;
}

/** Whether the entry is set aside behind our row with the row closed: loading it would fetch a diff nobody asked for. */
function hiddenByUs(entry: DiffEntry): boolean {
  return entry.root.hasAttribute(ATTR_TEST) && entry.root.closest('[' + ATTR_EXPANDED + ']') === null;
}

/** Clicks "Load diff" on every shown entry GitHub collapsed for its size. Returns how many it clicked. */
export function expandLargeDiffs(): number {
  const view = readDiffView();
  if (view === null) return 0;
  let count = 0;
  for (const entry of view.entries) {
    if (clicked.has(entry.root) || hiddenByUs(entry)) continue;
    const button = loadDiffButton(entry.root);
    if (button === null) continue;
    clicked.add(entry.root);
    button.click();
    count += 1;
  }
  return count;
}
