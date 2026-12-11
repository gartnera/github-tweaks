import type { TestMatcher } from '../core/matcher';
import type { DiffView } from './diff-view';
import { ATTR_UI, ATTR_WRAP, readDiffView } from './diff-view';

/**
 * Test files go to the bottom of the diff, hidden behind one row that shows them again. GitHub's DOM is never moved
 * (React breaks otherwise): the container becomes a flex column and test entries get a later `order`. Idempotent; run
 * on every DOM change. The approach is Geld's (AGPL-3.0-only).
 */

export const ATTR_CONTAINER = 'data-ght-container';
export const ATTR_EXPANDED = 'data-ght-expanded';
export const ATTR_TEST = 'data-ght-test';
export const ATTR_TREE_TEST = 'data-ght-tree-test';
const ROW_CLASS = 'ght-tests-row';

/** The page (path without the hash) where the reader chose to show the tests; another page starts hidden again. */
let shownOn: string | null = null;
let rerun: () => void = () => undefined;

/** Called after the reader toggles, so the split is applied again at once (the container may have been redrawn). */
export function onTestSplitToggle(handler: () => void): void {
  rerun = handler;
}

/**
 * Events that must not reach GitHub's React root from our row: in the new Files changed view a press inside the diff
 * list remounts the whole content area, which removes the row between mousedown and mouseup, so no click ever fires.
 */
const ISOLATED_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'focusin', 'focusout', 'keydown', 'keyup'] as const;

function pageKey(): string {
  return window.location.pathname.replace(/\/(?:files|changes)(?:\/.*)?$/, '');
}

export function clearTestSplit(except: HTMLElement | null = null): void {
  for (const container of document.querySelectorAll<HTMLElement>('[' + ATTR_CONTAINER + ']')) {
    if (container === except) continue;
    container.removeAttribute(ATTR_CONTAINER);
    container.removeAttribute(ATTR_EXPANDED);
    for (const el of container.querySelectorAll('[' + ATTR_TEST + ']')) el.removeAttribute(ATTR_TEST);
    for (const el of container.querySelectorAll('[' + ATTR_WRAP + ']')) el.removeAttribute(ATTR_WRAP);
    container.querySelector(':scope > .' + ROW_CLASS)?.remove();
  }
  if (except === null) for (const el of document.querySelectorAll('[' + ATTR_TREE_TEST + ']')) el.removeAttribute(ATTR_TREE_TEST);
}

function setFlag(element: Element, attribute: string, on: boolean): void {
  if (on && !element.hasAttribute(attribute)) element.setAttribute(attribute, '');
  else if (!on && element.hasAttribute(attribute)) element.removeAttribute(attribute);
}

function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function rowFor(container: HTMLElement): { row: HTMLElement; label: HTMLElement; button: HTMLButtonElement } {
  let row = container.querySelector<HTMLElement>(':scope > .' + ROW_CLASS);
  if (row === null) {
    row = document.createElement('div');
    row.className = ROW_CLASS;
    row.setAttribute(ATTR_UI, '');
    const label = document.createElement('span');
    label.className = 'ght-tests-row__label';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm ght-tests-row__toggle';
    button.addEventListener('click', () => {
      shownOn = shownOn === pageKey() ? null : pageKey();
      rerun();
    });
    row.append(label, button);
    for (const type of ISOLATED_EVENTS) row.addEventListener(type, (event) => event.stopPropagation());
    container.append(row);
  }
  const label = row.querySelector<HTMLElement>('.ght-tests-row__label');
  const button = row.querySelector<HTMLButtonElement>('.ght-tests-row__toggle');
  if (label === null || button === null) throw new Error('[github-tweaks] tests row lost its parts');
  // React may append entries after the row; keep it last so the DOM order matches what is shown.
  if (container.lastElementChild !== row) container.append(row);
  return { row, label, button };
}

export interface SplitResult {
  readonly view: DiffView['kind'];
  readonly total: number;
  readonly tests: number;
}

/** Applies the split for `matcher`, or takes it all back when null. Returns what it did, for tests and logs. */
export function applyTestSplit(matcher: TestMatcher | null): SplitResult | null {
  const view = matcher === null ? null : readDiffView();
  // Virtualised rows are absolutely placed: ordering cannot move them, and hiding one leaves a hole. Left alone.
  if (matcher === null || view === null || view.virtualized) {
    clearTestSplit();
    return null;
  }
  const { container } = view;
  clearTestSplit(container);
  let tests = 0;
  let additions = 0;
  let deletions = 0;
  for (const entry of view.entries) {
    const test = matcher.isTest(entry.path);
    setFlag(entry.root, ATTR_TEST, test);
    if (!test) continue;
    tests += 1;
    additions += entry.additions ?? 0;
    deletions += entry.deletions ?? 0;
  }
  for (const file of view.tree) setFlag(file.element, ATTR_TREE_TEST, matcher.isTest(file.path));

  if (tests === 0) {
    container.removeAttribute(ATTR_CONTAINER);
    container.removeAttribute(ATTR_EXPANDED);
    container.querySelector(':scope > .' + ROW_CLASS)?.remove();
    return { view: view.kind, total: view.entries.length, tests };
  }
  setFlag(container, ATTR_CONTAINER, true);
  // With nothing but tests there is nothing else to review: show them.
  const show = shownOn === pageKey() || tests === view.entries.length;
  setFlag(container, ATTR_EXPANDED, show);
  const { label, button } = rowFor(container);
  const noun = tests === 1 ? 'test file' : 'test files';
  setText(label, String(tests) + ' ' + noun + (show ? '' : ' hidden') + ' · +' + String(additions) + ' −' + String(deletions));
  setText(button, show ? 'Hide test files' : 'Show test files');
  return { view: view.kind, total: view.entries.length, tests };
}
