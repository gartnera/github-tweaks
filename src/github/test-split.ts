import type { Category } from '../core/categories';
import { formatCount, pluralize } from '../core/format';
import type { FileMatcher } from '../core/matcher';
import { capitalize, filesPhrase, setAsidePlural } from '../core/words';
import { CATEGORY_ICONS, ICON_EYE_CLOSED, iconSpan } from '../ui/icons';
import type { DiffView, TreeFile } from './diff-view';
import { ATTR_UI, ATTR_WRAP, readDiffView } from './diff-view';
import { scrollToEntry } from './scroll-to';

/**
 * Files of the switched-on categories (tests, and whatever else the reader turned on; "test" below stands for any of
 * them) go to their own section at the bottom of the diff, under one row that can hide them, and to their own
 * section under the file tree. GitHub's DOM is never moved (React breaks otherwise): the diff container becomes a flex
 * column and test entries get a later `order`; in the tree the test files are hidden and listed again in a section of
 * ours, whose entries click GitHub's own (hidden) tree items. Idempotent; run on every DOM change. The ordering approach
 * is Geld's (AGPL-3.0-only).
 */

export const ATTR_CONTAINER = 'data-ght-container';
export const ATTR_EXPANDED = 'data-ght-expanded';
export const ATTR_TEST = 'data-ght-test';
export const ATTR_TREE_TEST = 'data-ght-tree-test';
const ROW_CLASS = 'ght-tests-row';
export const TREE_SECTION_CLASS = 'ght-tree-tests';

/** The page (path without the hash) where the reader chose to hide the tests; another page shows them again. */
let hiddenOn: string | null = null;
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

function testsHidden(): boolean {
  return hiddenOn === pageKey();
}

function isolate(element: HTMLElement): void {
  for (const type of ISOLATED_EVENTS) element.addEventListener(type, (event) => event.stopPropagation());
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
  if (except === null) clearTree();
}

function clearTree(): void {
  for (const el of document.querySelectorAll('[' + ATTR_TREE_TEST + ']')) el.removeAttribute(ATTR_TREE_TEST);
  for (const el of document.querySelectorAll('.' + TREE_SECTION_CLASS)) el.remove();
}

function setFlag(element: Element, attribute: string, on: boolean): void {
  if (on && !element.hasAttribute(attribute)) element.setAttribute(attribute, '');
  else if (!on && element.hasAttribute(attribute)) element.removeAttribute(attribute);
}

function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** The icon for what is set aside: the one category's own, or a closed eye for several. */
function iconFor(categories: readonly Category[]): string {
  return categories.length === 1 && categories[0] !== undefined ? CATEGORY_ICONS[categories[0].icon] : ICON_EYE_CLOSED;
}

function setIcon(glyph: HTMLElement | null, markup: string): void {
  if (glyph !== null && glyph.innerHTML !== markup) glyph.innerHTML = markup;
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
      hiddenOn = testsHidden() ? null : pageKey();
      rerun();
    });
    row.append(iconSpan('', 'ght-tests-row__glyph'), label, button);
    isolate(row);
    container.append(row);
  }
  const label = row.querySelector<HTMLElement>('.ght-tests-row__label');
  const button = row.querySelector<HTMLButtonElement>('.ght-tests-row__toggle');
  if (label === null || button === null) throw new Error('[github-tweaks] tests row lost its parts');
  // React may append entries after the row; keep it last so the DOM order matches what is shown.
  if (container.lastElementChild !== row) container.append(row);
  return { row, label, button };
}

/** Whether GitHub marks this tree item as the file in view. */
function treeItemSelected(item: HTMLElement): boolean {
  return item.getAttribute('aria-selected') === 'true' || item.getAttribute('aria-current') !== null || item.classList.contains('ActionList-item--navActive');
}

/**
 * Opens a test file the way GitHub's tree would: shows the tests if hidden, then clicks GitHub's own (hidden) item, so
 * GitHub marks it current and sets the hash. The scroll is ours (`scrollToEntry`): GitHub's is not reliable here.
 */
function openTestFile(path: string): void {
  if (testsHidden()) {
    hiddenOn = null;
    rerun();
  }
  const view = readDiffView();
  if (view === null) return;
  const original = view.tree.find((file) => file.path === path)?.element ?? null;
  const target = original?.querySelector<HTMLElement>(':scope > a, :scope > .PRIVATE_TreeView-item-container, :scope > div') ?? original;
  target?.click();
  // Read again whenever the entry is not on the page: GitHub's click may redraw the list, or load the file only now.
  scrollToEntry(() => {
    const fresh = readDiffView();
    const entry = fresh?.entries.find((candidate) => candidate.path === path);
    return fresh === null || entry === undefined ? null : { entry: entry.root, list: fresh.container };
  });
}

interface TestDir {
  readonly name: string;
  readonly children: TestNode[];
}

type TestNode = { readonly kind: 'dir'; readonly dir: TestDir } | { readonly kind: 'file'; readonly file: TreeFile; readonly name: string };

/** The test files as a tree, in GitHub's order, with single-directory chains joined as GitHub's tree joins them. */
export function testTree(tests: readonly TreeFile[]): TestDir {
  const root: TestDir = { name: '', children: [] };
  for (const file of tests) {
    const parts = file.path.split('/');
    const name = parts.pop() ?? file.path;
    let dir = root;
    for (const part of parts) {
      let next = dir.children.find((child): child is { kind: 'dir'; dir: TestDir } => child.kind === 'dir' && child.dir.name === part)?.dir;
      if (next === undefined) {
        next = { name: part, children: [] };
        dir.children.push({ kind: 'dir', dir: next });
      }
      dir = next;
    }
    dir.children.push({ kind: 'file', file, name });
  }
  const join = (dir: TestDir): TestDir => {
    let current = dir;
    while (current.children.length === 1 && current.children[0]?.kind === 'dir') current = { name: current.name + '/' + current.children[0].dir.name, children: current.children[0].dir.children };
    return { name: current.name, children: current.children.map((child) => (child.kind === 'dir' ? { kind: 'dir', dir: join(child.dir) } : child)) };
  };
  return { name: '', children: root.children.map((child) => (child.kind === 'dir' ? { kind: 'dir', dir: join(child.dir) } : child)) };
}

const REACT_CONTAINER = ':scope > .PRIVATE_TreeView-item-container';

/** A copy of GitHub's node stripped of what ties it to GitHub's scripts: ids, ARIA references, behaviours, our marks. */
function scrub<T extends Element>(node: T): T {
  for (const el of [node, ...node.querySelectorAll('*')]) {
    for (const name of ['id', 'aria-describedby', 'aria-labelledby', 'data-action', 'data-target', 'data-targets', ATTR_TREE_TEST]) el.removeAttribute(name);
  }
  return node;
}

/** React's rows draw one guide line per level above theirs. */
function setReactLevel(item: HTMLElement, level: number, lineTemplate: Element | null): void {
  item.setAttribute('aria-level', String(level));
  const container = item.querySelector<HTMLElement>(REACT_CONTAINER);
  container?.style.setProperty('--level', String(level));
  const lines = container?.firstElementChild?.firstElementChild ?? null;
  if (lines === null) return;
  const existing = [...lines.querySelectorAll(':scope > .PRIVATE_TreeView-item-level-line')];
  for (const extra of existing.slice(Math.max(0, level - 1))) extra.remove();
  const template = existing[0] ?? lineTemplate;
  for (let count = existing.length; count < level - 1 && template !== null; count += 1) lines.append(template.cloneNode(true));
}

interface TreeKit {
  readonly file: (file: TreeFile, level: number) => HTMLElement;
  readonly dir: (name: string, level: number) => { readonly item: HTMLElement; readonly group: HTMLElement };
}

function groupFrom(template: Element | null): HTMLElement {
  const group = template === null ? document.createElement('ul') : (scrub(template.cloneNode(false) as HTMLElement));
  group.setAttribute('role', 'group');
  if (template === null) group.style.cssText = 'list-style:none;padding:0;margin:0';
  return group;
}

/** Builders that copy GitHub's own tree rows, so the section looks like the tree above it. Null when a template is missing. */
function treeKit(view: DiffView): TreeKit | null {
  const sample = view.tree[0]?.element;
  if (sample === undefined) return null;
  const dirTemplate = view.treeDirs[0] ?? null;
  if (view.kind === 'react' && sample.querySelector(REACT_CONTAINER) !== null) {
    const lineTemplate = view.treeRoot?.querySelector('.PRIVATE_TreeView-item-level-line') ?? null;
    return {
      file: (file, level) => {
        const item = scrub(file.element.cloneNode(true) as HTMLElement);
        item.setAttribute('aria-selected', 'false');
        item.setAttribute('tabindex', '-1');
        setReactLevel(item, level, lineTemplate);
        return item;
      },
      dir: (name, level) => {
        const container = dirTemplate?.querySelector(REACT_CONTAINER) ?? null;
        if (dirTemplate === null || container === null) throw new Error('[github-tweaks] no directory row to copy');
        const item = scrub(dirTemplate.cloneNode(false) as HTMLElement);
        item.append(scrub(container.cloneNode(true) as HTMLElement));
        item.setAttribute('aria-expanded', 'true');
        item.setAttribute('tabindex', '-1');
        const text = item.querySelector('.PRIVATE_TreeView-item-content-text');
        const label = document.createElement('span');
        label.textContent = name;
        text?.replaceChildren(label);
        setReactLevel(item, level, lineTemplate);
        const group = groupFrom(dirTemplate.querySelector(':scope > ul[role="group"]'));
        item.append(group);
        return { item, group };
      },
    };
  }
  if (view.kind === 'legacy') {
    const depth = (item: HTMLElement, level: number): void => {
      item.setAttribute('aria-level', String(level));
      item.style.setProperty('--ActionList-tree-depth', String(level));
      item.classList.toggle('ActionList-item--subItem', level > 1);
    };
    return {
      file: (file, level) => {
        const item = scrub(file.element.cloneNode(true) as HTMLElement);
        depth(item, level);
        return item;
      },
      dir: (name, level) => {
        const button = dirTemplate?.querySelector(':scope > button') ?? null;
        if (dirTemplate === null || button === null) throw new Error('[github-tweaks] no directory row to copy');
        const item = scrub(dirTemplate.cloneNode(false) as HTMLElement);
        const toggle = scrub(button.cloneNode(true) as HTMLElement);
        toggle.setAttribute('aria-expanded', 'true');
        const label = toggle.querySelector('.ActionList-item-label');
        if (label !== null) label.textContent = name;
        depth(item, level);
        const group = groupFrom(dirTemplate.querySelector(':scope > ul[role="group"]'));
        item.append(toggle, group);
        return { item, group };
      },
    };
  }
  return null;
}

function renderTestTree(kit: TreeKit, dir: TestDir, parent: HTMLElement, level: number): void {
  for (const child of dir.children) {
    if (child.kind === 'file') {
      const item = kit.file(child.file, level);
      item.setAttribute('data-path', child.file.path);
      parent.append(item);
    } else {
      const { item, group } = kit.dir(child.dir.name, level);
      item.setAttribute('data-ght-dir', '');
      parent.append(item);
      renderTestTree(kit, child.dir, group, level + 1);
    }
  }
}

/** A directory of ours folds and unfolds; a file opens. */
function onTreeClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  const item = target?.closest<HTMLElement>('li[data-path], li[data-ght-dir]');
  if (item === null || item === undefined) return;
  event.preventDefault();
  const path = item.getAttribute('data-path');
  if (path !== null) {
    openTestFile(path);
    return;
  }
  const toggle = item.querySelector(':scope > button') ?? item;
  const open = toggle.getAttribute('aria-expanded') !== 'false';
  toggle.setAttribute('aria-expanded', String(!open));
  if (toggle !== item) item.setAttribute('aria-expanded', String(!open));
  const group = item.querySelector<HTMLElement>(':scope > ul[role="group"]');
  if (group !== null) group.hidden = open;
}

/** The tree's own section for test files, after GitHub's tree. Rebuilt only when the list of test files changes. */
function syncTreeSection(view: DiffView, treeRoot: HTMLElement, tests: readonly TreeFile[], categories: readonly Category[]): void {
  let section = treeRoot.parentElement?.querySelector<HTMLElement>(':scope > .' + TREE_SECTION_CLASS) ?? null;
  for (const stray of document.querySelectorAll('.' + TREE_SECTION_CLASS)) if (stray !== section) stray.remove();
  if (tests.length === 0) {
    section?.remove();
    return;
  }
  const title = capitalize(setAsidePlural(categories));
  const icon = iconFor(categories);
  const key = title + '\n' + tests.map((file) => file.path).join('\n');
  if (section === null || section.getAttribute('data-paths') !== key) {
    const kit = treeKit(view);
    if (kit === null) {
      section?.remove();
      return;
    }
    section?.remove();
    section = document.createElement('div');
    section.className = TREE_SECTION_CLASS;
    section.setAttribute(ATTR_UI, '');
    section.setAttribute('data-paths', key);
    const heading = document.createElement('div');
    heading.className = 'ght-tree-tests__heading';
    const count = document.createElement('span');
    count.className = 'Counter';
    count.textContent = String(tests.length);
    heading.append(iconSpan(icon, 'ght-tree-tests__glyph'), title, count);
    const list = scrub(treeRoot.cloneNode(false) as HTMLElement);
    list.setAttribute('aria-label', title);
    try {
      renderTestTree(kit, testTree(tests), list, 1);
    } catch (error) {
      console.info('[github-tweaks]', String(error));
      return;
    }
    section.append(heading, list);
    section.addEventListener('click', onTreeClick);
    isolate(section);
    treeRoot.insertAdjacentElement('afterend', section);
  } else if (section.previousElementSibling !== treeRoot) {
    treeRoot.insertAdjacentElement('afterend', section);
  }
  // GitHub marks the file in view on its own (hidden) row: the copy shows it.
  const originals = new Map(tests.map((file) => [file.path, file.element]));
  for (const item of section.querySelectorAll<HTMLElement>('li[data-path]')) {
    const original = originals.get(item.getAttribute('data-path') ?? '');
    if (original === undefined) continue;
    const selected = treeItemSelected(original);
    setFlag(item, 'data-selected', selected);
    if (view.kind === 'react') {
      if (item.getAttribute('aria-selected') !== String(selected)) item.setAttribute('aria-selected', String(selected));
      const current = original.getAttribute('aria-current');
      if (current === null) item.removeAttribute('aria-current');
      else if (item.getAttribute('aria-current') !== current) item.setAttribute('aria-current', current);
    } else if (item.classList.contains('ActionList-item--navActive') !== selected) {
      item.classList.toggle('ActionList-item--navActive', selected);
    }
  }
}

/** Test files out of GitHub's tree (and directories holding nothing else), into a section of ours below it. */
function applyTree(view: DiffView, matcher: FileMatcher): void {
  const tests: TreeFile[] = [];
  for (const file of view.tree) {
    const test = matcher.categorize(file.path) !== null;
    setFlag(file.element, ATTR_TREE_TEST, test);
    if (test) tests.push(file);
  }
  for (const dir of view.treeDirs) {
    const files = view.tree.filter((file) => dir.contains(file.element));
    setFlag(dir, ATTR_TREE_TEST, files.length > 0 && files.every((file) => file.element.hasAttribute(ATTR_TREE_TEST)));
  }
  if (view.treeRoot === null) {
    for (const el of document.querySelectorAll('.' + TREE_SECTION_CLASS)) el.remove();
    return;
  }
  syncTreeSection(view, view.treeRoot, tests, matcher.categories);
}

export interface SplitResult {
  readonly view: DiffView['kind'];
  readonly total: number;
  /** Files set aside, of every category. */
  readonly tests: number;
}

/** Applies the split for `matcher`, or takes it all back when null. Returns what it did, for tests and logs. */
export function applyTestSplit(matcher: FileMatcher | null): SplitResult | null {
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
  const perCategory = new Map<Category, number>();
  for (const entry of view.entries) {
    const category = matcher.categorize(entry.path);
    setFlag(entry.root, ATTR_TEST, category !== null);
    if (category === null) continue;
    perCategory.set(category, (perCategory.get(category) ?? 0) + 1);
    tests += 1;
    additions += entry.additions ?? 0;
    deletions += entry.deletions ?? 0;
  }
  applyTree(view, matcher);

  if (tests === 0) {
    container.removeAttribute(ATTR_CONTAINER);
    container.removeAttribute(ATTR_EXPANDED);
    container.querySelector(':scope > .' + ROW_CLASS)?.remove();
    return { view: view.kind, total: view.entries.length, tests };
  }
  setFlag(container, ATTR_CONTAINER, true);
  // With nothing but tests there is nothing else to review: show them.
  const show = !testsHidden() || tests === view.entries.length;
  setFlag(container, ATTR_EXPANDED, show);
  const { row, label, button } = rowFor(container);
  const { categories } = matcher;
  setIcon(row.querySelector('.ght-tests-row__glyph'), iconFor(categories));
  // With several categories on, the row says how many of each: "9 files hidden · 6 tests · 2 generated · 1 doc".
  const split = categories.length === 1 ? [] : categories.filter((category) => perCategory.has(category)).map((category) => pluralize(perCategory.get(category) ?? 0, category.shortNoun, category.shortNounPlural));
  const hidden = show ? '' : ' hidden';
  setText(label, [filesPhrase(categories, tests) + hidden, ...split, '+' + formatCount(additions) + ' −' + formatCount(deletions)].join(' · '));
  setText(button, (show ? 'Hide ' : 'Show ') + setAsidePlural(categories));
  return { view: view.kind, total: view.entries.length, tests };
}
