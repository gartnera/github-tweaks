/**
 * Reads the changed files off the page, in GitHub's React diff view and its classic one. Adapted from Geld's
 * apps/extension/src/github/views/{react,legacy}.ts (AGPL-3.0-only).
 */

export interface DiffEntry {
  readonly path: string;
  /** The container's child for this file: what gets ordered and hidden. */
  readonly root: HTMLElement;
  readonly additions: number | null;
  readonly deletions: number | null;
}

export interface TreeFile {
  readonly path: string;
  readonly element: HTMLElement;
}

export interface DiffView {
  readonly kind: 'react' | 'legacy';
  /** Its (flattened) children are the entry roots. */
  readonly container: HTMLElement;
  /** React's virtualised mode for large pull requests: rows are absolutely placed, so flex order cannot move them. */
  readonly virtualized: boolean;
  readonly entries: readonly DiffEntry[];
  /** The file tree's files (leaves), in tree order. */
  readonly tree: readonly TreeFile[];
  /** The file tree's root list, when the page shows one. */
  readonly treeRoot: HTMLElement | null;
  /** The file tree's directory items. */
  readonly treeDirs: readonly HTMLElement[];
}

/** On wrappers between an entry root and the container (render chunks); the stylesheet flattens them. */
export const ATTR_WRAP = 'data-ght-wrap';
/** On every element this script adds. */
export const ATTR_UI = 'data-ght-ui';

const VIRTUAL_LIST_SELECTOR = '[data-testid="virtualized-diffs-list"]';
const STATS_TEXT = /([\d,]+)\s+additions?\s*(?:&|and)\s*([\d,]+)\s+deletions?/i;

export function cleanText(text: string | null | undefined): string {
  return (text ?? '').replace(/[\u200e\u200f\u2066-\u2069]/g, '').trim();
}

function parseStats(text: string | null | undefined): { additions: number | null; deletions: number | null } {
  const match = STATS_TEXT.exec(text ?? '');
  if (match === null) return { additions: null, deletions: null };
  return { additions: Number((match[1] ?? '').replace(/,/g, '')), deletions: Number((match[2] ?? '').replace(/,/g, '')) };
}

/** A renamed file's heading reads "old → new"; the screen-reader sentence "old renamed to new" names the new path. */
function renamedTo(region: Element): string | null {
  for (const element of region.querySelectorAll('.sr-only')) {
    const match = / renamed to (.+)$/.exec(cleanText(element.textContent));
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

function headingPath(text: string | null | undefined): string {
  const clean = cleanText(text);
  const arrow = clean.lastIndexOf('→');
  if (arrow === -1) return clean;
  return clean.slice(arrow + 1).trim().split(/\s+/)[0] ?? '';
}

/** Regions directly under `parent`: a region nested in another is that entry's own landmark. */
function topLevelRegionCount(parent: Element): number {
  let count = 0;
  for (const region of parent.querySelectorAll('[role="region"]')) {
    const outer = region.parentElement?.closest('[role="region"]');
    if (outer === null || outer === undefined || !parent.contains(outer)) count += 1;
  }
  return count;
}

function rootOf(region: HTMLElement): HTMLElement {
  const parent = region.parentElement;
  return parent !== null && topLevelRegionCount(parent) === 1 ? parent : region;
}

function commonAncestor(nodes: readonly HTMLElement[]): HTMLElement | null {
  const [first, ...rest] = nodes;
  if (first === undefined) return null;
  let candidate: HTMLElement | null = first.parentElement;
  while (candidate !== null && candidate !== document.documentElement) {
    const current = candidate;
    if (rest.every((node) => current.contains(node))) return current;
    candidate = candidate.parentElement;
  }
  return null;
}

function readReact(): DiffView | null {
  // The file header, not the body: a collapsed file drops its diff table but keeps the heading link.
  const regions = new Set<HTMLElement>();
  for (const marker of document.querySelectorAll('[role="region"] h3 a[href^="#diff-"], [data-diff-anchor^="diff-"]')) {
    if (marker.closest('[' + ATTR_UI + ']') !== null) continue;
    const region = marker.closest<HTMLElement>('[role="region"]');
    if (region !== null) regions.add(region);
  }
  if (regions.size === 0) return null;
  const roots = new Map<HTMLElement, HTMLElement>();
  for (const region of regions) roots.set(region, rootOf(region));
  const container = commonAncestor([...roots.values()]);
  if (container === null) return null;
  const virtualized = container.parentElement?.matches(VIRTUAL_LIST_SELECTOR) === true;

  // Large diffs render in chunks: the wrappers between a root and the container are flattened so every root is a
  // flex child. Reconciled every pass, since a row caught mid-remount can look like a wrapper for a frame.
  const wraps = new Set<HTMLElement>();
  for (const root of roots.values()) {
    for (let wrap = root.parentElement; wrap !== null && wrap !== container; wrap = wrap.parentElement) wraps.add(wrap);
  }
  for (const stale of container.querySelectorAll<HTMLElement>('[' + ATTR_WRAP + ']')) {
    if (!wraps.has(stale)) stale.removeAttribute(ATTR_WRAP);
  }
  for (const wrap of wraps) if (!wrap.hasAttribute(ATTR_WRAP)) wrap.setAttribute(ATTR_WRAP, '');

  const entries: DiffEntry[] = [];
  for (const [region, root] of roots) {
    const path = cleanText(
      region.querySelector('button[data-file-path]')?.getAttribute('data-file-path') ?? renamedTo(region) ?? headingPath(region.querySelector('h3 a code, h3 code, h3 a')?.textContent),
    );
    if (path === '') continue;
    const srOnly = [...region.querySelectorAll('.sr-only')].find((element) => /additions?/.test(element.textContent ?? ''));
    entries.push({ path, root, ...parseStats(srOnly?.textContent) });
  }
  if (entries.length === 0) return null;

  const tree: TreeFile[] = [];
  const treeDirs: HTMLElement[] = [];
  const treeRoot = document.querySelector<HTMLElement>('ul[role="tree"][aria-label="File Tree"], #diff_file_tree ul[role="tree"]');
  if (treeRoot !== null) {
    for (const item of treeRoot.querySelectorAll<HTMLElement>('li[role="treeitem"]')) {
      if (item.querySelector(':scope > ul[role="group"]') !== null || item.hasAttribute('aria-expanded')) {
        treeDirs.push(item);
        continue;
      }
      const path = cleanText(item.id);
      if (path !== '') tree.push({ path, element: item });
    }
  }
  return { kind: 'react', container, virtualized, entries, tree, treeRoot, treeDirs };
}

function readLegacy(): DiffView | null {
  const container = document.querySelector<HTMLElement>('#files.diff-view, #files');
  if (container === null) return null;
  const files = new Set<HTMLElement>();
  for (const element of container.querySelectorAll<HTMLElement>('.file[data-tagsearch-path], .file .file-header[data-path]')) {
    const file = element.classList.contains('file') ? element : element.closest<HTMLElement>('.file');
    if (file !== null) files.add(file);
  }
  const entries: DiffEntry[] = [];
  for (const file of files) {
    // Progressive-loading containers are flattened by the stylesheet, so the entry itself is the flex child.
    const root = file.closest<HTMLElement>('copilot-diff-entry') ?? file;
    const path = cleanText(file.getAttribute('data-tagsearch-path') ?? file.querySelector('.file-header')?.getAttribute('data-path') ?? root.getAttribute('data-file-path'));
    if (path === '') continue;
    entries.push({ path, root, ...parseStats(file.querySelector('.file-info .sr-only')?.textContent) });
  }
  if (entries.length === 0) return null;
  const tree: TreeFile[] = [];
  const treeRoot = document.querySelector<HTMLElement>('file-tree ul[role="tree"]');
  for (const item of treeRoot?.querySelectorAll<HTMLElement>('li[data-tree-entry-type="file"]') ?? []) {
    const path = cleanText(item.querySelector('[data-filterable-item-text]')?.textContent ?? item.querySelector('.ActionList-item-label')?.textContent);
    if (path !== '') tree.push({ path, element: item });
  }
  const treeDirs = [...(treeRoot?.querySelectorAll<HTMLElement>('li[data-tree-entry-type="directory"]') ?? [])];
  return { kind: 'legacy', container, virtualized: false, entries, tree, treeRoot, treeDirs };
}

export function readDiffView(): DiffView | null {
  return readReact() ?? readLegacy();
}
