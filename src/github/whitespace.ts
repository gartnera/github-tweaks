import { ATTR_UI } from './diff-view';

/**
 * GitHub's "Hide whitespace changes" is URL state: `?w=1` on a diff page hides them, `?w=0` is what its diff-settings
 * menu writes when the reader unchecks it, and nothing carries from one pull request to the next. So a diff page opened
 * without a `w` is replaced by its `?w=1` form, unless the reader turned it off there: a `?w=0` on a page records
 * the opt-out, a `?w=1` on an opted-out page (only the reader makes one, since nothing here leads there) clears it.
 * The classic view's own diff-settings form is submitted instead when it is there, since GitHub persists that one for
 * a signed-in reader. A redirect GitHub strips the parameter from is not repeated for a while. Links to a pull
 * request's Files changed get `?w=1` so following one needs no redirect. Ported from Geld's
 * apps/extension/src/github/whitespace-viewed.ts (AGPL-3.0-only).
 */

/** Pages (`/owner/repo/pull/N`, a commit's or compare's path) the reader turned "Hide whitespace" off on: when. */
export type WhitespaceOptOuts = Readonly<Record<string, number>>;
const OPT_OUT_CAP = 300;
const SESSION_PREFIX = 'ght:whitespace:';
/** A page that started loading this soon after our redirect is the redirect's result. */
const LOOP_WINDOW_MS = 4000;
/** How long a path GitHub stripped the parameter from is left alone before one more try. */
const UNSUPPORTED_MS = 60_000;
/** The Files tab and its per-commit forms: `/files`, `/changes`, `/files/<sha>`, `/changes/<base>..<head>`. */
const FILES_TAB = /^(\/[^/]+\/[^/]+\/pull\/\d+)\/(?:files|changes)(?:\/[^/]+)?\/?$/;

export function normalizeOptOuts(raw: unknown): WhitespaceOptOuts {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));
}

export class Whitespace {
  /** Pages this document has already redirected or submitted for: never twice in one document. */
  private readonly handled = new Set<string>();
  /** The embedded preference belongs to the document's first page; in-page navigations leave it stale. */
  private initialPage: string | null = null;
  private embeddedAtLoad: boolean | null = null;

  constructor(
    private optOuts: WhitespaceOptOuts,
    private readonly save: (next: WhitespaceOptOuts) => void,
  ) {}

  isOptedOut(pageKey: string): boolean {
    return pageKey in this.optOuts;
  }

  /** On a diff page: hide whitespace unless the reader turned it off here, or record that they did. */
  ensure(url: URL, pageKey: string): void {
    const w = url.searchParams.get('w');
    if (w === '0') {
      this.optOut(pageKey);
      return;
    }
    if (w === '1') {
      if (this.isOptedOut(pageKey)) this.optIn(pageKey);
      return;
    }
    if (w !== null || this.isOptedOut(pageKey) || this.handled.has(pageKey)) return;

    if (this.initialPage === null) {
      this.initialPage = pageKey;
      this.embeddedAtLoad = readEmbeddedHideWhitespace();
    }
    // A persisted preference GitHub still honours (its payload carries one): already on.
    if (this.initialPage === pageKey && this.embeddedAtLoad === true) return;

    // GitHub's own "Diff settings" form (classic view): its checkbox is the effective state, and submitting it is
    // "Apply and reload", which GitHub keeps for a signed-in reader.
    const checkbox = document.querySelector<HTMLInputElement>('form[action$="/diffview"] input[type="checkbox"][name="w"]');
    if (checkbox !== null) {
      if (checkbox.checked) return;
      const signedIn = document.querySelector('meta[name="user-login"][content]:not([content=""])') !== null;
      const form = checkbox.form;
      if (signedIn && form !== null) {
        this.handled.add(pageKey);
        checkbox.checked = true;
        form.requestSubmit();
        return;
      }
    }

    if (redirectWithWhitespaceHidden(url)) this.handled.add(pageKey);
  }

  /** Points Files changed links at `?w=1`, except into pull requests the reader opted out of (following one would opt back in). */
  rewriteFilesLinks(): void {
    for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href*="/pull/"][href*="/files"], a[href*="/pull/"][href*="/changes"]')) {
      if (link.closest('[' + ATTR_UI + ']') !== null) continue;
      let url: URL;
      try {
        url = new URL(link.href, window.location.origin);
      } catch {
        continue;
      }
      if (url.origin !== window.location.origin || url.searchParams.has('w')) continue;
      const pageKey = FILES_TAB.exec(url.pathname)?.[1];
      if (pageKey === undefined || this.isOptedOut(pageKey)) continue;
      url.searchParams.set('w', '1');
      link.setAttribute('href', url.pathname + url.search + url.hash);
    }
  }

  private optOut(pageKey: string): void {
    if (this.isOptedOut(pageKey)) return;
    const entries = Object.entries(this.optOuts).sort((a, b) => a[1] - b[1]);
    while (entries.length >= OPT_OUT_CAP) entries.shift();
    entries.push([pageKey, Date.now()]);
    this.optOuts = Object.fromEntries(entries);
    this.save(this.optOuts);
  }

  private optIn(pageKey: string): void {
    const next = { ...this.optOuts };
    delete next[pageKey];
    this.optOuts = next;
    this.save(this.optOuts);
  }
}

/** Replaces the page with its `?w=1` form, unless this document is already that redirect's result without it. */
function redirectWithWhitespaceHidden(url: URL): boolean {
  const key = SESSION_PREFIX + url.pathname;
  const previous = sessionGet(key) ?? '';
  const now = Date.now();
  if (previous.startsWith('unsupported:')) {
    if (now - Number.parseInt(previous.slice('unsupported:'.length), 10) < UNSUPPORTED_MS) return false;
  } else {
    const last = Number.parseInt(previous || '0', 10);
    const navigationStart = performance.timeOrigin;
    if (Number.isFinite(last) && last > 0 && navigationStart - last < LOOP_WINDOW_MS && navigationStart >= last) {
      // This document is the one our redirect produced, yet the parameter is gone: GitHub dropped it.
      sessionSet(key, 'unsupported:' + String(now));
      return false;
    }
  }
  sessionSet(key, String(now));
  const target = new URL(url.toString());
  target.searchParams.set('w', '1');
  window.location.replace(target.toString());
  return true;
}

function sessionGet(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function sessionSet(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable (privacy modes); the redirect still works, it may just repeat.
  }
}

/** The persisted preference in the React app's embedded payload, if it carries one. */
function readEmbeddedHideWhitespace(): boolean | null {
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    const match = /"(?:hideWhitespace|ignoreWhitespace)"\s*:\s*(true|false)/.exec(script.textContent ?? '');
    if (match !== null) return match[1] === 'true';
  }
  return null;
}
