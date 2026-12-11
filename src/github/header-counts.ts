import type { FileStats } from '../core/diff-summaries';
import { diffSummariesUrl, parseDiffSummaries } from '../core/diff-summaries';
import type { ChangeTotals } from '../core/format';
import { COUNT_PATTERN, EMPTY_TOTALS, addTotals, formatCount, parseCount, parseLineStats, pluralize, rewriteCount, subtractTotals } from '../core/format';
import type { Category } from '../core/categories';
import type { FileMatcher } from '../core/matcher';
import { countLabel, setAsidePlural } from '../core/words';
import { h, own } from '../ui/dom';
import { ATTR_UI, readDiffView } from './diff-view';
import { viewerLogin } from './page';
import { reviewCountsSlot } from './review-group';

/**
 * The header's line and file counts (`+400 −120`, "Files changed 17", "18 files changed", the compare page's sentence)
 * leave the hidden files (tests, and the other categories switched on) out, behind a gray "N tests" label ("N hidden"
 * with several categories; shown even at 0, so it is plain the numbers were checked) whose hover gives Geld's
 * breakdown: Essential, a row per category, Total. On a pull request with the review group, the line counts
 * stand in the group after its buttons and GitHub's are hidden, as Geld stands them beside its review buttons;
 * elsewhere GitHub's own are rewritten in place. Ported from Geld's
 * apps/extension/src/github/header-stats.ts (AGPL-3.0-only), without its stand-ins, narrow-screen mirror and `.diff`
 * fetching.
 *
 * The per-file numbers come from the diff on the page when it holds every file, else, on a pull request, from GitHub's
 * own files-tab JSON (signed in only). With neither, GitHub's numbers are left alone. GitHub's text is changed in place
 * (the text node React holds, when there is one) and its original kept on the element, so it can be put back.
 */

export const LABEL_CLASS = 'ght-tests-count';
const ATTR_ORIGINAL = 'data-ght-original';
const ATTR_WRITTEN = 'data-ght-written';
const ATTR_ORIGINAL_TITLE = 'data-ght-original-title';
/** On <html> after each pass that rewrote the counts: `<hidden files>:+<additions>-<deletions>`, what the header shows. Read by the e2e tests. */
export const ATTR_COUNTS = 'data-ght-counts';

const SR_ONLY = 'span.sr-only, span[class*="VisuallyHidden"]';
const LINES_CHANGED = /^\s*Lines changed:/i;
const FILE_COUNT_TEXT = new RegExp(String.raw`^\s*\(?${COUNT_PATTERN}\)?\s*$|\bfiles?\b`, 'i');
const FILES_CHANGED_TEXT = new RegExp(String.raw`${COUNT_PATTERN}\s+files?\s+changed`, 'i');
const COMMIT_FILES = '[class*="commitFilesChangedContainer"]';

/** A `+93 −53` pair in a page header, with the elements holding its file count. */
interface HeaderGroup {
  readonly host: HTMLElement;
  readonly additions: HTMLElement | null;
  readonly deletions: HTMLElement | null;
  readonly srOnly: HTMLElement | null;
  readonly fileCounts: readonly HTMLElement[];
  /** The numbers are words in a sentence (compare page) rather than a `+N −M` pair. */
  readonly sentence: boolean;
  /** The pull request's own counts, which its files-tab JSON can stand for (not a commit's or a compare's). */
  readonly pull: boolean;
}

// ---------------------------------------------------------------- GitHub's text, changed in place

/** GitHub's own text: what was there before we wrote, unless GitHub has written something else since. */
function originalText(element: HTMLElement): string {
  const original = element.getAttribute(ATTR_ORIGINAL);
  if (original === null) return element.textContent ?? '';
  if (element.textContent === element.getAttribute(ATTR_WRITTEN)) return original;
  element.removeAttribute(ATTR_ORIGINAL);
  element.removeAttribute(ATTR_WRITTEN);
  return element.textContent ?? '';
}

function setManagedText(element: HTMLElement, text: string): void {
  if (!element.hasAttribute(ATTR_ORIGINAL)) element.setAttribute(ATTR_ORIGINAL, element.textContent ?? '');
  if (element.getAttribute(ATTR_WRITTEN) !== text) element.setAttribute(ATTR_WRITTEN, text);
  if (element.textContent === text) return;
  // React keeps a reference to a lone text node: changing it in place keeps that reference good.
  const only = element.childNodes.length === 1 ? element.firstChild : null;
  if (only !== null && only.nodeType === Node.TEXT_NODE) only.nodeValue = text;
  else element.textContent = text;
}

function restoreManagedText(element: HTMLElement): void {
  const original = element.getAttribute(ATTR_ORIGINAL);
  if (original !== null) {
    if (element.textContent === element.getAttribute(ATTR_WRITTEN) && element.textContent !== original) element.textContent = original;
    element.removeAttribute(ATTR_ORIGINAL);
    element.removeAttribute(ATTR_WRITTEN);
  }
  const title = element.getAttribute(ATTR_ORIGINAL_TITLE);
  if (title !== null) {
    element.setAttribute('title', title);
    element.removeAttribute(ATTR_ORIGINAL_TITLE);
  }
}

// ---------------------------------------------------------------- finding the counts

function isInsideDiffEntry(element: Element): boolean {
  if (element.closest('[' + ATTR_UI + '], .file, copilot-diff-entry, [data-diff-anchor]') !== null) return true;
  const region = element.closest('[role="region"]');
  return region !== null && region.querySelector('h3 a[href^="#diff-"]') !== null;
}

/** Classic pull request tabs: `#diffstat` in the tab bar, and `#files_tab_counter`. */
function legacyGroup(): HeaderGroup | null {
  const host = document.getElementById('diffstat');
  if (host === null) return null;
  const counter = document.getElementById('files_tab_counter');
  return {
    host,
    additions: host.querySelector<HTMLElement>('.color-fg-success'),
    deletions: host.querySelector<HTMLElement>('.color-fg-danger'),
    srOnly: null,
    fileCounts: counter === null ? [] : [counter],
    sentence: false,
    pull: true,
  };
}

/** Compare page: "Showing 18 changed files with 93 additions and 53 deletions." */
function compareGroup(): HeaderGroup | null {
  const host = document.querySelector<HTMLElement>('.toc-diff-stats');
  if (host === null) return null;
  const strongs = [...host.querySelectorAll<HTMLElement>('strong')];
  return {
    host,
    additions: strongs.find((element) => /addition/i.test(originalText(element))) ?? null,
    deletions: strongs.find((element) => /deletion/i.test(originalText(element))) ?? null,
    srOnly: null,
    fileCounts: [...host.querySelectorAll<HTMLElement>('.js-details-target')].filter((element) => /changed files?/i.test(originalText(element))),
    sentence: true,
    pull: false,
  };
}

function reactFileCounts(host: HTMLElement): HTMLElement[] {
  const counts: HTMLElement[] = [];
  // Commit header: a sibling "18 files changed".
  const commit = host.closest<HTMLElement>(COMMIT_FILES);
  if (commit !== null) {
    for (const element of commit.querySelectorAll<HTMLElement>('p, span, h2, h3')) {
      if (element.contains(host) || host.contains(element)) continue;
      if (FILES_CHANGED_TEXT.test(originalText(element))) counts.push(element);
    }
    return counts;
  }
  // Pull request header: the "Files changed" tab's counter and its visually hidden twin.
  const tab = document.getElementById('prs-files-anchor-tab');
  for (const element of tab?.querySelectorAll<HTMLElement>('[data-component="CounterLabel"], [class*="VisuallyHidden"]') ?? []) {
    const text = originalText(element);
    if (FILE_COUNT_TEXT.test(text) && parseCount(text) !== null) counts.push(element);
  }
  return counts;
}

/** React headers (pull request, commit): a `span.sr-only` "Lines changed: N additions & M deletions" beside `+N` / `-M` spans. */
function reactGroups(): HeaderGroup[] {
  const groups: HeaderGroup[] = [];
  for (const srOnly of document.querySelectorAll<HTMLElement>(SR_ONLY)) {
    if (!LINES_CHANGED.test(originalText(srOnly)) || isInsideDiffEntry(srOnly)) continue;
    const host = srOnly.parentElement;
    if (host === null) continue;
    const child = (sign: RegExp): HTMLElement | null =>
      [...host.children].find((element): element is HTMLElement => element instanceof HTMLElement && !element.hasAttribute(ATTR_UI) && sign.test(originalText(element))) ?? null;
    groups.push({
      host,
      additions: host.querySelector<HTMLElement>('.fgColor-success, .color-fg-success') ?? child(/^\s*\+/),
      deletions: host.querySelector<HTMLElement>('.fgColor-danger, .color-fg-danger') ?? child(/^\s*[-\u2212]/),
      srOnly,
      fileCounts: reactFileCounts(host),
      sentence: false,
      pull: host.closest(COMMIT_FILES) === null,
    });
  }
  return groups;
}

function findGroups(): HeaderGroup[] {
  return [legacyGroup(), compareGroup(), ...reactGroups()].filter((group): group is HeaderGroup => group !== null);
}

/** What GitHub's own numbers say; null when they cannot be read. */
function originalTotals(group: HeaderGroup): ChangeTotals | null {
  const fromSrOnly = group.srOnly === null ? null : parseLineStats(originalText(group.srOnly));
  // A change with no deletions (or no additions) can leave its span out altogether.
  const read = (element: HTMLElement | null): number | null => (element === null ? null : parseCount(originalText(element)));
  const additions = fromSrOnly?.additions ?? read(group.additions) ?? (group.deletions === null ? null : 0);
  const deletions = fromSrOnly?.deletions ?? read(group.deletions) ?? (group.additions === null ? null : 0);
  if (additions === null || deletions === null) return null;
  let files = -1;
  for (const element of group.fileCounts) {
    const count = parseCount(originalText(element));
    if (count !== null) {
      files = count;
      break;
    }
  }
  return { files, additions, deletions };
}

// ---------------------------------------------------------------- per-file numbers

const sum = (files: readonly FileStats[]): ChangeTotals => files.reduce<ChangeTotals>((acc, file) => addTotals(acc, { files: 1, additions: file.additions, deletions: file.deletions }), EMPTY_TOTALS);

/** The diff's files from the page, when every one is there with its numbers. */
function pageFiles(): readonly FileStats[] | null {
  const view = readDiffView();
  if (view === null) return null;
  const files: FileStats[] = [];
  for (const entry of view.entries) {
    if (entry.additions === null || entry.deletions === null) return null;
    files.push({ path: entry.path, additions: entry.additions, deletions: entry.deletions });
  }
  return files;
}

/** Whether `files` are the ones the header counts: as many as its file count, or, with none to go by, the same lines. */
function sameChange(files: readonly FileStats[], totals: ChangeTotals): boolean {
  const all = sum(files);
  if (totals.files >= 0) return all.files === totals.files;
  return all.additions === totals.additions && all.deletions === totals.deletions;
}

interface Ask {
  readonly key: string;
  files: readonly FileStats[] | null | undefined;
}
const asks = new Map<string, Ask>();
let landed: () => void = () => undefined;

/** Called when the files-tab JSON lands, so the counts are applied again. */
export function onHeaderCountsData(handler: () => void): void {
  landed = handler;
}

/**
 * The pull request's files from its files-tab JSON: undefined while asked, null when GitHub would not say. Asked again
 * when GitHub's numbers in the header change (a push).
 */
function pullFiles(pullPath: string, totals: ChangeTotals): readonly FileStats[] | null | undefined {
  const key = String(totals.additions) + ':' + String(totals.deletions);
  const known = asks.get(pullPath);
  if (known?.key === key) return known.files;
  const ask: Ask = { key, files: undefined };
  asks.set(pullPath, ask);
  void fetch(diffSummariesUrl(pullPath), { credentials: 'same-origin', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } })
    .then(async (response) => (response.ok ? parseDiffSummaries(await response.json()) : null))
    .catch(() => null)
    .then((files) => {
      if (asks.get(pullPath) !== ask) return;
      ask.files = files;
      if (files === null) console.info('[github-tweaks] no per-file numbers for', pullPath);
      landed();
    });
  return undefined;
}

// ---------------------------------------------------------------- tooltip

interface Breakdown {
  readonly visible: ChangeTotals;
  readonly all: ChangeTotals;
  /** Every hidden file, of every category. */
  readonly tests: ChangeTotals;
  /** The hidden files by category, those with any, in matching order. */
  readonly byCategory: ReadonlyArray<{ readonly title: string; readonly totals: ChangeTotals }>;
  /** The switched-on categories, which word the label. */
  readonly categories: readonly Category[];
}

const TIP_ID = 'ght-counts-tip';
const breakdowns = new WeakMap<HTMLElement, Breakdown>();
const bound = new WeakSet<HTMLElement>();
let tip: HTMLElement | null = null;
let tipHost: HTMLElement | null = null;

/** One line of the breakdown: grid cells (the row is `display: contents`), spaced so a screen reader does not run them together. */
function tipRow(title: string, totals: ChangeTotals): HTMLElement {
  return h('div', { class: 'ght-ctip__row' }, [
    h('span', { class: 'ght-ctip__label' }, [title]),
    ' ',
    h('span', { class: 'ght-ctip__files' }, [pluralize(totals.files, 'file', 'files')]),
    ' ',
    h('span', { class: 'ght-ctip__add' }, ['+' + formatCount(totals.additions)]),
    ' ',
    h('span', { class: 'ght-ctip__del' }, ['\u2212' + formatCount(totals.deletions)]),
  ]);
}

/** Geld's breakdown, read as a sum: what is left to review, what was set aside, a rule, and GitHub's total. */
function showTip(host: HTMLElement): void {
  const breakdown = breakdowns.get(host);
  if (breakdown === undefined || !host.isConnected) return;
  hideTip();
  tip = own(h('div', { class: 'ght-ctip', role: 'tooltip', id: TIP_ID }, [tipRow('Essential', breakdown.visible), ...breakdown.byCategory.map((row) => tipRow(row.title, row.totals)), h('div', { class: 'ght-ctip__rule', role: 'separator' }), tipRow('Total', breakdown.all)]));
  document.body.append(tip);
  tipHost = host;
  host.setAttribute('aria-describedby', TIP_ID);
  // Centred under the "N tests" label, kept inside the viewport; the caret stays on the label.
  const anchor = host.querySelector<HTMLElement>('.' + LABEL_CLASS) ?? host;
  const box = anchor.getBoundingClientRect();
  const width = tip.offsetWidth;
  const viewport = document.documentElement.clientWidth || window.innerWidth;
  const centre = box.left + box.width / 2;
  const left = Math.max(8, Math.min(centre - width / 2, viewport - width - 8));
  tip.style.left = String(Math.round(left)) + 'px';
  tip.style.top = String(Math.round(box.bottom + 8)) + 'px';
  tip.style.setProperty('--ght-arrow-x', String(Math.round(centre - left)) + 'px');
}

function hideTip(): void {
  tip?.remove();
  tip = null;
  tipHost?.removeAttribute('aria-describedby');
  tipHost = null;
}

/** Categories hold their patterns: comparing breakdowns needs only the words they lead to (in `byCategory`). */
function skipCategories(key: string, value: unknown): unknown {
  return key === 'categories' ? undefined : value;
}

/** Hover and focus on `host` show the breakdown stored for it; null stores none (the label at "0 tests"). */
function setBreakdown(host: HTMLElement, breakdown: Breakdown | null): void {
  if (!bound.has(host)) {
    bound.add(host);
    host.addEventListener('mouseenter', () => showTip(host));
    host.addEventListener('focus', () => showTip(host));
    host.addEventListener('mouseleave', hideTip);
    host.addEventListener('blur', hideTip);
  }
  if (breakdown === null) {
    breakdowns.delete(host);
    host.removeAttribute('tabindex');
    if (tipHost === host) hideTip();
    return;
  }
  const changed = JSON.stringify(breakdowns.get(host), skipCategories) !== JSON.stringify(breakdown, skipCategories);
  breakdowns.set(host, breakdown);
  if (host.getAttribute('tabindex') !== '0') host.setAttribute('tabindex', '0');
  if (changed && tipHost === host) showTip(host);
}

// ---------------------------------------------------------------- rendering

/** The "N tests" label before the counts, made like its neighbour (same tag and classes, less the colour). */
function labelFor(group: HeaderGroup): HTMLElement {
  const existing = group.host.querySelector<HTMLElement>(':scope > .' + LABEL_CLASS);
  if (existing !== null) return existing;
  // A change with no additions has no "+N" span at all (not "+0"): the "−M" span is the neighbour then.
  const neighbour = group.additions ?? group.deletions;
  const classes = (neighbour?.className ?? '').split(/\s+/).filter((name) => name !== '' && !/^(?:fgColor|color-fg)-/.test(name));
  const label = own(h(neighbour?.tagName === 'STRONG' ? 'strong' : 'span', { class: [...classes, LABEL_CLASS].join(' ') }));
  if (neighbour === null || neighbour.parentElement !== group.host) {
    group.host.prepend(label);
  } else {
    neighbour.before(label);
    // GitHub separates "+N" and "−M" with a flex gap or with a space; a space after the label matches either.
    if (!group.sentence) label.after(document.createTextNode(' '));
  }
  return label;
}

function removeLabel(host: Element): void {
  for (const label of host.querySelectorAll(':scope > .' + LABEL_CLASS)) {
    const spacer = label.nextSibling;
    if (spacer !== null && spacer.nodeType === Node.TEXT_NODE && (spacer.nodeValue ?? '').trim() === '') spacer.remove();
    label.remove();
  }
}

function restoreNumbers(group: HeaderGroup): void {
  for (const element of [group.additions, group.deletions, group.srOnly]) if (element !== null) restoreManagedText(element);
  if (tipHost !== null && group.host.contains(tipHost)) hideTip();
  removeLabel(group.host);
}

function restoreGroup(group: HeaderGroup): void {
  restoreNumbers(group);
  for (const element of group.fileCounts) restoreManagedText(element);
}

function rewriteFileCounts(group: HeaderGroup, files: number): void {
  for (const element of group.fileCounts) {
    setManagedText(element, rewriteCount(originalText(element), files, ''));
    if (element.hasAttribute('title')) {
      if (!element.hasAttribute(ATTR_ORIGINAL_TITLE)) element.setAttribute(ATTR_ORIGINAL_TITLE, element.getAttribute('title') ?? '');
      if (element.getAttribute('title') !== formatCount(files)) element.setAttribute('title', formatCount(files));
    }
  }
}

function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * The counts as Geld stands them beside its review buttons: "N tests +A −D" in the review group's slot. GitHub's own
 * header counts are hidden meanwhile by a stylesheet rule keyed on this chip having content (never by marking GitHub's
 * element, which React renders again at will).
 */
function renderChip(slot: HTMLElement, breakdown: Breakdown): void {
  let label = slot.querySelector<HTMLElement>(':scope > .' + LABEL_CLASS);
  let add = slot.querySelector<HTMLElement>(':scope > .ght-counts__add');
  let del = slot.querySelector<HTMLElement>(':scope > .ght-counts__del');
  if (label === null || add === null || del === null) {
    label = h('span', { class: LABEL_CLASS });
    add = h('span', { class: 'ght-counts__add' });
    del = h('span', { class: 'ght-counts__del' });
    slot.replaceChildren(label, ' ', add, ' ', del);
  }
  setText(label, countLabel(breakdown.categories, breakdown.tests.files));
  label.toggleAttribute('data-has-tests', breakdown.tests.files > 0);
  setText(add, '+' + formatCount(breakdown.visible.additions));
  setText(del, '\u2212' + formatCount(breakdown.visible.deletions));
  const aria = 'Lines changed excluding ' + setAsidePlural(breakdown.categories) + ': ' + formatCount(breakdown.visible.additions) + ' additions & ' + formatCount(breakdown.visible.deletions) + ' deletions';
  if (slot.getAttribute('aria-label') !== aria) slot.setAttribute('aria-label', aria);
  setBreakdown(slot, breakdown);
}

function clearChip(slot: HTMLElement | null): void {
  if (slot === null || slot.childNodes.length === 0) return;
  setBreakdown(slot, null);
  slot.replaceChildren();
  slot.removeAttribute('aria-label');
}

function applyGroup(group: HeaderGroup, breakdown: Breakdown): Breakdown {
  const { visible, all, tests } = breakdown;
  const label = labelFor(group);
  const text = countLabel(breakdown.categories, tests.files) + (group.sentence ? ', ' : '');
  if (label.textContent !== text) label.textContent = text;
  label.toggleAttribute('data-has-tests', tests.files > 0);
  setBreakdown(label, tests.files > 0 ? breakdown : null);
  if (tests.files === 0) {
    for (const element of [group.additions, group.deletions, group.srOnly, ...group.fileCounts]) if (element !== null) restoreManagedText(element);
    return breakdown;
  }
  if (group.additions !== null) setManagedText(group.additions, rewriteCount(originalText(group.additions), visible.additions, '+'));
  if (group.deletions !== null) setManagedText(group.deletions, rewriteCount(originalText(group.deletions), visible.deletions, '\u2212'));
  if (group.srOnly !== null) {
    setManagedText(
      group.srOnly,
      'Lines changed excluding ' + setAsidePlural(breakdown.categories) + ': ' + formatCount(visible.additions) + ' additions & ' + formatCount(visible.deletions) + ' deletions (' + formatCount(all.additions) + ' & ' + formatCount(all.deletions) + ' including them)',
    );
  }
  rewriteFileCounts(group, visible.files);
  return breakdown;
}

/** Puts every header count back as GitHub wrote it and drops our labels. */
export function clearHeaderCounts(): void {
  hideTip();
  for (const element of document.querySelectorAll<HTMLElement>('[' + ATTR_ORIGINAL + '], [' + ATTR_ORIGINAL_TITLE + ']')) restoreManagedText(element);
  for (const label of document.querySelectorAll('.' + LABEL_CLASS)) if (label.parentElement !== null && !label.parentElement.classList.contains('ght-counts')) removeLabel(label.parentElement);
  for (const slot of document.querySelectorAll<HTMLElement>('.ght-counts')) clearChip(slot);
  document.documentElement.removeAttribute(ATTR_COUNTS);
}

export interface CountsResult {
  readonly tests: number;
  readonly visible: ChangeTotals;
}

/**
 * Rewrites the header counts for `matcher`, or puts them back when null. `pullPath` is the page's pull request, whose
 * files-tab JSON stands in for files the page does not show. Idempotent; returns what the first rewritten group shows.
 */
export function applyHeaderCounts(matcher: FileMatcher | null, pullPath: string | null): CountsResult | null {
  if (matcher === null) {
    clearHeaderCounts();
    return null;
  }
  // Text changed in server-rendered markup before React has hydrated it makes React render the page again.
  if (document.readyState !== 'complete') return null;
  if (tipHost !== null && !tipHost.isConnected) hideTip();
  const onPage = pageFiles();
  const slot = pullPath === null ? null : reviewCountsSlot();
  let chip: Breakdown | null = null;
  let result: CountsResult | null = null;
  for (const group of findGroups()) {
    const all = originalTotals(group);
    let files: readonly FileStats[] | null | undefined = null;
    if (all !== null && onPage !== null && sameChange(onPage, all)) files = onPage;
    else if (all !== null && group.pull && pullPath !== null && viewerLogin() !== null) files = pullFiles(pullPath, all);
    if (all === null || files === null || files === undefined) {
      restoreGroup(group);
      continue;
    }
    const byCategory = new Map<Category, FileStats[]>();
    for (const file of files) {
      const category = matcher.categorize(file.path);
      if (category !== null) byCategory.set(category, [...(byCategory.get(category) ?? []), file]);
    }
    const tests = sum([...byCategory.values()].flat());
    const total = { ...all, files: all.files >= 0 ? all.files : files.length };
    const breakdown: Breakdown = {
      visible: subtractTotals(total, tests),
      all: total,
      tests,
      byCategory: matcher.categories.filter((category) => byCategory.has(category)).map((category) => ({ title: category.title, totals: sum(byCategory.get(category) ?? []) })),
      categories: matcher.categories,
    };
    let shown: Breakdown;
    if (group.pull && slot !== null && chip === null) {
      // Beside the review buttons, as in Geld; GitHub's own (hidden by the stylesheet) keep their numbers.
      shown = breakdown;
      chip = shown;
      restoreNumbers(group);
      if (tests.files > 0) rewriteFileCounts(group, shown.visible.files);
      else for (const element of group.fileCounts) restoreManagedText(element);
    } else {
      shown = applyGroup(group, breakdown);
    }
    result ??= { tests: tests.files, visible: shown.visible };
  }
  if (chip !== null && slot !== null) renderChip(slot, chip);
  else clearChip(slot);
  if (result === null) document.documentElement.removeAttribute(ATTR_COUNTS);
  else {
    const summary = String(result.tests) + ':+' + String(result.visible.additions) + '-' + String(result.visible.deletions);
    if (document.documentElement.getAttribute(ATTR_COUNTS) !== summary) document.documentElement.setAttribute(ATTR_COUNTS, summary);
  }
  return result;
}
