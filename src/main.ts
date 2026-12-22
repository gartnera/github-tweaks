import './style.css';
import { GM_getValue, GM_registerMenuCommand, GM_setValue } from '$';
import type { FileMatcher } from './core/matcher';
import { createMatcher, repoAllowed } from './core/matcher';
import type { Settings } from './core/settings';
import { normalizeSettings } from './core/settings';
import { onOpenSettings, syncReviewGroup } from './github/review-group';
import { ATTR_UI } from './github/diff-view';
import { applyHeaderCounts, onHeaderCountsData } from './github/header-counts';
import { expandLargeDiffs } from './github/large-diffs';
import { isDiffPage, pullPathOf, repoOf } from './github/page';
import { applyTestSplit, onTestSplitToggle } from './github/test-split';
import { watchTreeHistory } from './github/tree-history';
import { Whitespace, normalizeOptOuts } from './github/whitespace';
import { openSettings } from './ui/settings-dialog';

const SETTINGS_KEY = 'settings';
const WHITESPACE_KEY = 'whitespaceOptOuts';
const DEBOUNCE_MS = 120;

let settings: Settings = normalizeSettings(GM_getValue<unknown>(SETTINGS_KEY, null));
let cachedMatcher: { readonly settings: Settings; readonly repo: string | null; readonly matcher: FileMatcher } | null = null;
const whitespace = new Whitespace(normalizeOptOuts(GM_getValue<unknown>(WHITESPACE_KEY, null)), (next) => GM_setValue(WHITESPACE_KEY, next));

function matcherFor(repo: string | null): FileMatcher {
  if (cachedMatcher === null || cachedMatcher.settings !== settings || cachedMatcher.repo !== repo) {
    cachedMatcher = { settings, repo, matcher: createMatcher(settings, repo) };
  }
  return cachedMatcher.matcher;
}

function run(): void {
  const path = window.location.pathname;
  const repo = repoOf(path);
  const allowed = repoAllowed(settings, repo);
  if (allowed && settings.hideWhitespace) {
    if (isDiffPage(path)) whitespace.ensure(new URL(window.location.href), pullPathOf(path) ?? path);
    whitespace.rewriteFilesLinks();
  }
  const result = applyTestSplit(allowed && settings.testSplit && isDiffPage(path) ? matcherFor(repo) : null);
  if (result !== null) document.documentElement.setAttribute('data-ght-split', result.view + ':' + String(result.tests) + '/' + String(result.total));
  else document.documentElement.removeAttribute('data-ght-split');
  // After the split, which decides what is hidden: a set-aside file is loaded only once shown.
  if (allowed && settings.expandLargeDiffs && isDiffPage(path)) expandLargeDiffs();
  const pullPath = pullPathOf(path);
  // The review group first: on a pull request the counts stand in it.
  syncReviewGroup(allowed ? settings : null, pullPath);
  applyHeaderCounts(allowed && settings.headerCounts && (pullPath !== null || isDiffPage(path)) ? matcherFor(repo) : null, pullPath);
}

function showSettings(): void {
  openSettings(settings, repoOf(window.location.pathname), (next) => {
    settings = next;
    GM_setValue(SETTINGS_KEY, next);
    run();
  });
}

let timer: number | null = null;
function schedule(): void {
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    run();
  }, DEBOUNCE_MS);
}

/** Inside an element this script added; a removed node is judged by itself, being detached. */
function isOwn(node: Node, target: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement ?? (target instanceof Element ? target : null);
  return element !== null && element.closest('[' + ATTR_UI + ']') !== null;
}

// Our own row and group changing must not re-run the pass, or it would loop.
new MutationObserver((mutations) => {
  if (mutations.some((mutation) => [...mutation.addedNodes, ...mutation.removedNodes].some((node) => !isOwn(node, mutation.target)))) schedule();
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('turbo:load', schedule);
// The review group waits for the page to finish loading (React hydration), which may come with no DOM change.
window.addEventListener('load', schedule);
window.addEventListener('popstate', schedule);
watchTreeHistory(() => settings.treeHistory && isDiffPage(window.location.pathname) && repoAllowed(settings, repoOf(window.location.pathname)));
onOpenSettings(showSettings);
onTestSplitToggle(run);
onHeaderCountsData(schedule);
GM_registerMenuCommand('Settings', showSettings);
run();
