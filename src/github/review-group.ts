import type { Settings } from '../core/settings';
import { h, own } from '../ui/dom';
import { ICON_CHECK, ICON_CHECK_SEND, ICON_COMMENT, ICON_GEAR, ICON_ROCKET, ICON_SPINNER, ICON_X, iconSpan } from '../ui/icons';
import type { MergeBox, MergeMethod, ReviewEvent } from './api';
import { METHOD_LABEL, enableAutoMerge, enqueue, fetchMergeBox, headSha, markReady, merge, submitReview } from './api';
import { authorLogin, viewerLogin } from './page';

/**
 * The review controls on pull request pages, in GitHub's own place for its review button, which they hide: one button
 * group [✓ | ✗ | 💬 | 🚀]. A click on ✓, ✗ or 💬 opens a small box for a comment with that verdict; ⌘-click (Ctrl-click
 * off a Mac) on ✓ approves at once, on ✗ requests changes at once, on 💬 submits the pending review comments at once. 🚀 approves and merges in one click, and is live only
 * while ⌘ (Ctrl) is held. The pattern, the glyphs and the requests are Geld's (quick-review.ts, AGPL-3.0-only).
 */

type Segment = ReviewEvent | 'merge';

const SEGMENTS: readonly Segment[] = ['approve', 'request changes', 'comment', 'merge'];
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const INSTANT_KEY = MAC ? '⌘' : 'Ctrl';
const MERGE_POLL_TRIES = 8;
/** How often holding the instant key may read the merge box again. */
const HOLD_BOX_MS = 3000;
/** When the merge box is read again after a review or merge, by which time GitHub has counted it. */
const FINISH_RELOAD_MS = 2500;
const MERGE_POLL_MS = 1000;
/** How often the merge box is read while GitHub has yet to answer a queue request: it can queue long before it answers. */
const QUEUE_POLL_MS = 3000;

/** GitHub's review control, the new UI's (every tab) and the classic Files changed one. */
const REACT_REVIEW_CONTROL = '[class*="ReviewMenuButton"]';
const CLASSIC_REVIEW_TOGGLE = '.js-reviews-toggle';
/**
 * On `<html>` while the group is mounted: the stylesheet then hides GitHub's review control. Out of band on purpose: a
 * mark on GitHub's own element is lost each time React renders it again, and the control flashed back until the next pass.
 */
export const ATTR_ACTIVE = 'data-ght-review';
/** On the group while the instant key is held. */
const ATTR_HELD = 'data-held';

const METHOD_SHORT: { readonly [M in MergeMethod]: string } = { MERGE: 'merge commit', SQUASH: 'squash', REBASE: 'rebase' };
const LABEL: { readonly [S in Segment]: string } = { approve: 'Approve', 'request changes': 'Request changes', comment: 'Comment', merge: 'Approve and merge' };
const ICON: { readonly [S in Segment]: string } = { approve: ICON_CHECK, 'request changes': ICON_X, comment: ICON_COMMENT, merge: ICON_ROCKET };

interface Panel {
  readonly element: HTMLElement;
  readonly kind: Segment;
  readonly error: HTMLElement;
  readonly body: HTMLTextAreaElement | null;
  readonly submit: HTMLButtonElement | null;
  readonly cleanup: AbortController;
}

interface Mounted {
  pullPath: string;
  settings: Settings;
  readonly root: HTMLElement;
  readonly group: HTMLElement;
  readonly buttons: { readonly [S in Segment]: HTMLButtonElement };
  readonly keys: AbortController;
  box: MergeBox | null;
  boxFor: string | null;
  busy: Segment | null;
  held: boolean;
  panel: Panel | null;
  readonly watch: MutationObserver;
  tip: HTMLElement | null;
  tipFor: Segment | null;
}

let mounted: Mounted | null = null;
let openSettingsHandler: () => void = () => undefined;

export function onOpenSettings(handler: () => void): void {
  openSettingsHandler = handler;
}

function log(...args: unknown[]): void {
  console.info('[github-tweaks]', ...args);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Whether a click asked for the instant action: ⌘ on a Mac, Ctrl elsewhere. */
export function isInstantClick(click: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>, mac: boolean = MAC): boolean {
  return mac ? click.metaKey : click.ctrlKey;
}

function ownPull(): boolean {
  const viewer = viewerLogin();
  const author = authorLogin();
  return viewer !== null && author !== null && viewer.toLowerCase() === author.toLowerCase();
}

function viewerApproved(box: MergeBox | null): boolean {
  const viewer = viewerLogin()?.toLowerCase();
  return viewer !== undefined && box?.verdicts.some((verdict) => verdict.login.toLowerCase() === viewer && verdict.state === 'APPROVED') === true;
}

/** Why Approve and merge cannot run, or null when it can be tried. */
export function mergeBlocker(box: MergeBox | null, own: boolean): string | null {
  if (own) return 'You cannot approve your own pull request';
  if (box === null) return 'GitHub did not say whether this can be merged';
  if (box.draft && !box.canMarkReady) return 'This pull request is a draft';
  if (box.stacked) return 'Stacked pull requests are not supported, use GitHub merge box';
  if (box.queued) return 'Already in the merge queue';
  // A draft is marked ready for review first; what GitHub then allows is asked again.
  if (box.draft) return null;
  // Auto-merge on (or set to join the queue once ready): an approval may still be what it waits on, so only one already given blocks.
  if (box.autoMerging && viewerApproved(box)) return box.canQueue ? 'Already set to join the merge queue when ready' : 'Auto-merge is already on';
  if (!box.canQueue && !box.autoMerging && box.methods.length === 0) return 'You cannot merge this pull request';
  return null;
}

/** GitHub's review control on this page, not one of ours. */
function reviewControl(): HTMLElement | null {
  const react = [...document.querySelectorAll<HTMLElement>(REACT_REVIEW_CONTROL)].find((el) => el.closest('[data-ght-ui]') === null);
  if (react !== undefined) return react;
  return document.querySelector<HTMLElement>(CLASSIC_REVIEW_TOGGLE)?.closest<HTMLElement>('.js-reviews-container') ?? null;
}

/** GitHub's "Merge status" button, which the group stands left of where there is one. */
function mergeStatus(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>('[data-telemetry-action="pull_requests.merge.view_status"]')].find((el) => el.closest('[data-ght-ui]') === null) ?? null;
}

/** The pull request header's line counts (the classic Conversation tab has no review control of GitHub's to replace). */
function countsAnchor(): HTMLElement | null {
  for (const hidden of document.querySelectorAll('[data-component="PageHeader"] [data-component="PH_Navigation"] .sr-only')) {
    if (/^Lines changed/.test(hidden.textContent?.trim() ?? '')) return hidden.parentElement;
  }
  return null;
}

// ---------------------------------------------------------------- rendering

/** A segment's tooltip, one entry per line: what it does, and what the instant key changes. */
export function tooltip(segment: Segment, state: Pick<Mounted, 'box' | 'held'>, blocker: string | null, key: string = INSTANT_KEY): readonly string[] {
  const method = state.box?.methods[0];
  switch (segment) {
    case 'approve':
      if (state.held) return ['Approve now, without a comment'];
      return [viewerApproved(state.box) ? 'Approve (you already approved)' : 'Approve', 'Hold ' + key + ' and click to approve at once'];
    case 'request changes':
      return state.held ? ['Request changes now, without a comment'] : ['Request changes', 'Hold ' + key + ' and click to send at once'];
    case 'comment':
      return state.held ? ['Submit pending comments now, without a summary'] : ['Comment', 'Hold ' + key + ' and click to submit pending comments at once'];
    case 'merge': {
      const approved = viewerApproved(state.box);
      const what =
        state.box?.canQueue === true
          ? (approved ? 'Add' : 'Approve and add') + ' to the merge queue'
          : state.box?.autoMerging === true
            ? 'Approve for auto-merge'
            : (approved ? 'Merge' : 'Approve and merge') + (method === undefined ? '' : ' (' + METHOD_SHORT[method] + ')');
      if (blocker !== null) return [what, 'Unavailable: ' + blocker];
      const first = state.held ? what + ' now' : 'Hold ' + key + ' and click to ' + what.charAt(0).toLowerCase() + what.slice(1);
      if (state.box?.draft === true) return [first, 'Marks the draft ready for review first'];
      if (state.box?.canQueue === true) return [first];
      if (state.box?.autoMerging === true) return [first, 'Auto-merge is on: GitHub merges once requirements are met'];
      if (state.box?.canAutoMerge === true) return [first, 'Turns on auto-merge if GitHub will not merge yet'];
      return [first];
    }
  }
}

// ---------------------------------------------------------------- tooltip

/** Our own tooltip, shown at once on hover or focus: the native `title` one comes late and cannot be restyled. */
function showTip(state: Mounted, segment: Segment): void {
  state.tipFor = segment;
  if (state.tip === null) {
    state.tip = own(h('div', { class: 'ght-tip', role: 'tooltip', id: 'ght-tip' }));
    document.body.append(state.tip);
  }
  fillTip(state);
}

function fillTip(state: Mounted): void {
  const tip = state.tip;
  const segment = state.tipFor;
  if (tip === null || segment === null) return;
  const button = state.buttons[segment];
  if (!button.isConnected) return hideTip(state);
  const lines = (button.getAttribute('data-tip') ?? '').split('\n');
  if (tip.textContent !== lines.join('')) tip.replaceChildren(...lines.map((line, index) => h('span', { class: index === 0 ? 'ght-tip__first' : 'ght-tip__line' }, [line])));
  button.setAttribute('aria-describedby', 'ght-tip');
  const box = button.getBoundingClientRect();
  const width = tip.offsetWidth;
  tip.style.left = String(Math.round(Math.max(8, Math.min(box.left + box.width / 2 - width / 2, window.innerWidth - width - 8)))) + 'px';
  tip.style.top = String(Math.round(box.bottom + 6)) + 'px';
}

function hideTip(state: Mounted): void {
  if (state.tipFor !== null) state.buttons[state.tipFor].removeAttribute('aria-describedby');
  state.tipFor = null;
  state.tip?.remove();
  state.tip = null;
}

function render(state: Mounted): void {
  const own = ownPull();
  const blocker = mergeBlocker(state.box, own);
  // The author may only comment; Primer rounds the group's outer corners on :first-child / :last-child, so the others
  // leave the DOM rather than hide.
  const shown = SEGMENTS.filter((segment) => (segment === 'merge' ? state.settings.approveMerge && !own : segment === 'comment' || !own));
  const current = [...state.group.children];
  if (current.length !== shown.length || shown.some((segment, index) => current[index] !== state.buttons[segment])) {
    state.group.replaceChildren(...shown.map((segment) => state.buttons[segment]));
  }
  state.root.toggleAttribute(ATTR_HELD, state.held);
  for (const segment of shown) {
    const button = state.buttons[segment];
    const off = state.busy !== null || (segment === 'merge' && (!state.held || blocker !== null));
    button.setAttribute('aria-disabled', String(off));
    button.toggleAttribute('data-sending', state.busy === segment);
    const tip = tooltip(segment, state, segment === 'merge' ? blocker : null).join('\n');
    if (button.getAttribute('data-tip') !== tip) button.setAttribute('data-tip', tip);
  }
  state.buttons.approve.toggleAttribute('data-current', viewerApproved(state.box));
  fillTip(state);
}

// ---------------------------------------------------------------- panel

function closePanel(state: Mounted): void {
  if (state.panel === null) return;
  state.panel.cleanup.abort();
  state.panel.element.remove();
  state.buttons[state.panel.kind].setAttribute('aria-expanded', 'false');
  state.panel = null;
}

function positionPanel(state: Mounted): void {
  const panel = state.panel;
  if (panel === null) return;
  const anchor = state.root.isConnected ? state.root.getBoundingClientRect() : null;
  if (anchor === null) return closePanel(state);
  const width = panel.element.offsetWidth;
  const left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8));
  panel.element.style.top = String(Math.round(anchor.bottom + 6)) + 'px';
  panel.element.style.left = String(Math.round(left)) + 'px';
}

function showError(panel: Panel, text: string | null): void {
  panel.error.textContent = text ?? '';
  panel.error.hidden = text === null;
}

/** The box under the group: a comment for a review, or only GitHub's reason after a failed Approve and merge. */
function openPanel(state: Mounted, kind: Segment, failure: string | null = null): void {
  if (state.panel !== null && state.panel.kind !== kind && state.panel.body !== null && kind !== 'merge') {
    // Another verdict while the box is open: the words stay, the verdict changes.
    const words = state.panel.body.value;
    closePanel(state);
    openPanel(state, kind, failure);
    if (state.panel !== null && state.panel.body !== null) state.panel.body.value = words;
    return;
  }
  closePanel(state);
  const cleanup = new AbortController();
  const error = h('p', { class: 'ght-panel__error', role: 'alert' });
  const gear = h('button', { type: 'button', class: 'btn btn-sm btn-invisible ght-panel__gear', title: 'github-tweaks settings', 'aria-label': 'github-tweaks settings' }, [iconSpan(ICON_GEAR, 'ght-panel__glyph')]);
  const cancel = h('button', { type: 'button', class: 'btn btn-sm' }, [kind === 'merge' ? 'Close' : 'Cancel']);
  let body: HTMLTextAreaElement | null = null;
  let submit: HTMLButtonElement | null = null;
  const content: HTMLElement[] = [];
  if (kind === 'merge') {
    content.push(h('p', { class: 'ght-panel__title' }, ['Approve and merge']));
  } else {
    body = h('textarea', { class: 'form-control ght-panel__body', rows: '4', placeholder: kind === 'approve' ? 'Comment (optional)' : 'Leave a comment', 'aria-label': 'Review comment' });
    submit = h('button', { type: 'button', class: 'btn btn-sm ' + (kind === 'request changes' ? 'btn-danger' : 'btn-primary') }, [LABEL[kind]]);
    content.push(body);
  }
  const element = own(
    h('div', { class: 'ght-panel', role: 'dialog', 'aria-label': LABEL[kind] }, [
      ...content,
      error,
      h('div', { class: 'ght-panel__footer' }, [gear, h('span', { class: 'ght-panel__spacer' }), cancel, ...(submit === null ? [] : [submit])]),
    ]),
  );
  const panel: Panel = { element, kind, error, body, submit, cleanup };
  showError(panel, failure);
  state.panel = panel;
  state.buttons[kind].setAttribute('aria-expanded', 'true');
  document.body.append(element);
  positionPanel(state);

  const signal = cleanup.signal;
  gear.addEventListener('click', () => {
    closePanel(state);
    openSettingsHandler();
  });
  cancel.addEventListener('click', () => closePanel(state));
  const send = (): void => {
    if (body === null || state.busy !== null || kind === 'merge') return;
    void runReview(state, kind, body.value);
  };
  submit?.addEventListener('click', send);
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePanel(state);
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    }
  });
  // Keys typed in the box are ours: GitHub's page shortcuts must not hear them.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) element.addEventListener(type, (event) => event.stopPropagation());
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Node && !element.contains(event.target) && !state.root.contains(event.target)) closePanel(state);
    },
    { capture: true, signal },
  );
  window.addEventListener('resize', () => positionPanel(state), { signal });
  window.addEventListener('scroll', () => positionPanel(state), { passive: true, capture: true, signal });
  (body ?? cancel).focus({ preventScroll: true });
}

// ---------------------------------------------------------------- actions

/** Where the page goes once a review or merge went through: nowhere (null), or the pull request's main page when asked for and not there already. */
export function afterAction(pullPath: string, here: string, returnToPull: boolean): string | null {
  return returnToPull && here.replace(/\/+$/, '') !== pullPath ? pullPath : null;
}

/** GitHub's own link to the pull request's main page (its Overview / Conversation tab), whose click GitHub handles as an in-app navigation. */
function pullLink(pullPath: string): HTMLAnchorElement | null {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href="' + pullPath + '"]')].filter((link) => link.closest('[data-ght-ui]') === null && link.getClientRects().length > 0);
  return links.find((link) => link.matches('[data-telemetry-action="pull_requests.navigation.conversation"], .tabnav-tab')) ?? links[0] ?? null;
}

/**
 * After a review or merge went through. No reload: GitHub pushes the new review, merge box and state to its open pull
 * request pages itself (both UIs, Conversation and Files changed, checked Dec 2026), so only our own reading of the
 * merge box is asked again, now and once GitHub has counted the change (which also takes the group away once merged).
 * With `returnToPull`, GitHub's own tab link takes the reader to the main page, an in-app navigation with fresh data.
 */
function finish(state: Mounted, text: string): void {
  log(text, state.pullPath);
  closePanel(state);
  loadBox(state);
  window.setTimeout(() => {
    if (mounted === state) loadBox(state);
  }, FINISH_RELOAD_MS);
  const target = afterAction(state.pullPath, window.location.pathname, state.settings.returnToPull);
  if (target === null) return;
  const link = pullLink(target);
  if (link === null) window.location.assign(target);
  else link.click();
}

async function runReview(state: Mounted, event: ReviewEvent, body: string): Promise<void> {
  if (state.busy !== null) return;
  state.busy = event;
  render(state);
  if (state.panel?.submit) state.panel.submit.disabled = true;
  let failure: string | null = null;
  try {
    const sha = await headSha(state.pullPath);
    failure = sha === null ? 'Could not find the head commit to review.' : await submitReview(state.pullPath, event, body, sha);
  } catch (error) {
    failure = 'The review did not reach GitHub: ' + String(error);
  } finally {
    state.busy = null;
    if (state.panel?.submit) state.panel.submit.disabled = false;
    render(state);
  }
  if (failure === null) return finish(state, event === 'approve' ? 'approved' : 'review submitted');
  log('error:', failure);
  // GitHub may want words (a request for changes with nothing pending): the box asks for them, with its reason.
  if (state.panel?.kind === event) showError(state.panel, failure);
  else openPanel(state, event, failure);
}

/** Null once the merge box shows it queued or set to queue, read every few seconds until `done` says the answer came. */
async function waitQueued(pullPath: string, done: () => boolean): Promise<null> {
  while (!done()) {
    await sleep(QUEUE_POLL_MS);
    if (done()) break;
    const box = await fetchMergeBox(pullPath, 'SQUASH');
    if (box !== null && (box.queued || box.autoMerging)) return null;
  }
  return new Promise<null>(() => undefined);
}

/**
 * Approve, then GitHub's "Merge when ready": the queue waits for the checks and the approval itself, so there is no
 * waiting here for GitHub to count the approval, and the queue's settings choose the method.
 */
async function approveAndQueue(state: Mounted, box: MergeBox, confirmed: boolean): Promise<string | null> {
  const approved = viewerApproved(box);
  if (state.settings.confirmMerge && !confirmed) {
    const number = state.pullPath.split('/').pop() ?? '';
    if (!window.confirm((approved ? 'Add' : 'Approve and add') + ' #' + number + ' to the merge queue?')) return null;
  }
  if (!approved) {
    const sha = await headSha(state.pullPath);
    if (sha === null) return 'Could not find the head commit to approve.';
    const failed = await submitReview(state.pullPath, 'approve', '', sha);
    if (failed !== null) return failed;
    log('approved', state.pullPath, sha);
  }
  // Already set to join the queue once ready (the blocker lets it through only unapproved): the approval was all it needed.
  if (box.autoMerging) {
    finish(state, 'approved; set to join the merge queue when ready');
    return null;
  }
  let answered = false;
  const answer = enqueue(state.pullPath).finally(() => {
    answered = true;
  });
  const failed = await Promise.race([answer, waitQueued(state.pullPath, () => answered)]);
  if (failed !== null) return (approved ? '' : 'Approved, but ') + failed;
  finish(state, 'added to the merge queue');
  return null;
}

/** The merge box once GitHub no longer reports the pull request as a draft (it can lag a moment behind the request). */
async function readyBox(pullPath: string): Promise<MergeBox | null> {
  let box: MergeBox | null = null;
  for (let attempt = 0; attempt < MERGE_POLL_TRIES; attempt += 1) {
    box = await fetchMergeBox(pullPath, 'SQUASH');
    if (box !== null && !box.draft) break;
    await sleep(MERGE_POLL_MS);
  }
  return box;
}

async function approveAndMerge(state: Mounted): Promise<string | null> {
  let box = await fetchMergeBox(state.pullPath, 'SQUASH');
  const blocker = mergeBlocker(box, ownPull());
  if (box === null || blocker !== null) return blocker ?? 'GitHub did not answer.';
  // A draft cannot be merged: take it out of draft first (asking once for the whole run), then read the box again.
  let confirmed = false;
  if (box.draft) {
    if (state.settings.confirmMerge) {
      const number = state.pullPath.split('/').pop() ?? '';
      if (!window.confirm('Mark draft #' + number + ' ready for review, then approve and merge?')) return null;
      confirmed = true;
    }
    const failed = await markReady(state.pullPath);
    if (failed !== null) {
      // Marked ready meanwhile (GitHub's own "Ready for review" a moment ago, not yet in the box we read): go on if so.
      const now = await fetchMergeBox(state.pullPath, 'SQUASH');
      if (now === null || now.draft) return failed;
    } else log('marked ready for review', state.pullPath);
    box = await readyBox(state.pullPath);
    const after = mergeBlocker(box, ownPull());
    if (box === null || after !== null) return 'Marked ready for review, but ' + (after === null ? 'GitHub did not answer.' : after.charAt(0).toLowerCase() + after.slice(1) + '.');
  }
  if (box.canQueue) return approveAndQueue(state, box, confirmed);
  const method: MergeMethod = box.methods[0] ?? 'SQUASH';
  // GitHub writes a different commit for each method: ask again for the method that will be used.
  if (method !== 'SQUASH') box = (await fetchMergeBox(state.pullPath, method)) ?? box;
  const approved = viewerApproved(box);

  if (state.settings.confirmMerge && !confirmed) {
    const number = state.pullPath.split('/').pop() ?? '';
    if (box.autoMerging) {
      if (!window.confirm('Approve #' + number + '?\n\nAuto-merge is on: GitHub merges it once requirements are met.')) return null;
    }
    const fallback = box.canAutoMerge ? ' Auto-merge is turned on if it cannot merge yet.' : ' Approving may not be enough.';
    const unmet = box.mergeable || box.failedConditions.length === 0 ? '' : '\n\nGitHub reports unmet: ' + box.failedConditions.join(', ') + '.' + fallback;
    const title = method === 'REBASE' ? '' : '\n\n' + box.commitTitle;
    if (!box.autoMerging && !window.confirm((approved ? '' : 'Approve and ') + METHOD_LABEL[method].toLowerCase() + ' #' + number + '?' + title + unmet)) return null;
  }

  if (!approved) {
    const sha = await headSha(state.pullPath);
    if (sha === null) return 'Could not find the head commit to approve.';
    const failed = await submitReview(state.pullPath, 'approve', '', sha);
    if (failed !== null) return failed;
    log('approved', state.pullPath, sha);
  }
  // Auto-merge is on: GitHub merges it itself once the approval counts, and a merge of ours would race it.
  if (box.autoMerging) {
    finish(state, 'approved; auto-merge is on');
    return null;
  }

  // GitHub takes a moment to count the new approval toward the merge requirements.
  let fresh: MergeBox | null = box;
  for (let attempt = 0; attempt < MERGE_POLL_TRIES; attempt += 1) {
    fresh = await fetchMergeBox(state.pullPath, method);
    if (fresh?.mergeable === true || fresh?.open === false) break;
    await sleep(MERGE_POLL_MS);
  }
  // Auto-merge that was on may have merged it as soon as the approval counted.
  if (fresh !== null && !fresh.open) {
    finish(state, 'merged by auto-merge');
    return null;
  }
  if (fresh !== null && !fresh.mergeable && fresh.autoMerging) {
    finish(state, (approved ? '' : 'approved; ') + 'auto-merge already on');
    return null;
  }
  if (fresh !== null && !fresh.mergeable && fresh.canAutoMerge) {
    const failed = await enableAutoMerge(state.pullPath, { method, commitTitle: fresh.commitTitle, commitMessage: fresh.commitMessage, authorEmail: fresh.authorEmail });
    if (failed !== null) return (approved ? '' : 'Approved, but ') + failed;
    finish(state, (approved ? '' : 'approved; ') + 'auto-merge enabled (' + method + ')');
    return null;
  }
  if (fresh === null || !fresh.mergeable) {
    const unmet = fresh === null || fresh.failedConditions.length === 0 ? 'requirements not met' : fresh.failedConditions.join(', ');
    return (approved ? '' : 'Approved, but ') + 'GitHub will not merge yet: ' + unmet + '.';
  }
  const failed = await merge(state.pullPath, { method, commitTitle: fresh.commitTitle, commitMessage: fresh.commitMessage, authorEmail: fresh.authorEmail });
  if (failed !== null) return failed;
  finish(state, 'merged (' + method + ')');
  return null;
}

async function runMerge(state: Mounted): Promise<void> {
  if (state.busy !== null) return;
  closePanel(state);
  state.busy = 'merge';
  render(state);
  let failure: string | null;
  try {
    failure = await approveAndMerge(state);
  } catch (error) {
    failure = 'Approve and merge did not reach GitHub: ' + String(error);
  } finally {
    state.busy = null;
    render(state);
  }
  if (failure === null) return;
  log('error:', failure);
  openPanel(state, 'merge', failure);
}

function onSegmentClick(state: Mounted, segment: Segment, click: MouseEvent): void {
  if (state.busy !== null) return;
  const instant = isInstantClick(click);
  if (segment === 'merge') {
    // Live only while the key is held: a plain click explains itself through the tooltip, nothing else.
    if (instant && mergeBlocker(state.box, ownPull()) === null) void runMerge(state);
    return;
  }
  // An instant comment sends only the pending review comments: with none, GitHub refuses and the box opens with its reason.
  if (instant && (state.panel?.body?.value.trim() ?? '') === '') {
    closePanel(state);
    void runReview(state, segment, '');
    return;
  }
  if (state.panel?.kind === segment) closePanel(state);
  else openPanel(state, segment);
}

// ---------------------------------------------------------------- mounting

function loadBox(state: Mounted): void {
  const pullPath = state.pullPath;
  state.boxFor = pullPath;
  void fetchMergeBox(pullPath, 'SQUASH').then((box) => {
    if (mounted !== state || state.pullPath !== pullPath) return;
    state.box = box;
    render(state);
    // A closed or merged pull request: GitHub's own control comes back.
    if (box !== null && !box.open) removeReviewGroup();
  });
}

function create(pullPath: string, settings: Settings): Mounted {
  const button = (segment: Segment): HTMLButtonElement =>
    h('button', { type: 'button', class: 'btn btn-sm BtnGroup-item ght-review__segment', 'data-ght-action': segment, 'aria-label': LABEL[segment], 'aria-expanded': 'false' }, [
      iconSpan(ICON[segment], 'ght-review__glyph'),
      ...(segment === 'approve' ? [iconSpan(ICON_CHECK_SEND, 'ght-review__glyph ght-review__glyph--instant')] : []),
      iconSpan(ICON_SPINNER, 'ght-review__glyph ght-review__glyph--sending'),
    ]);
  const buttons = { approve: button('approve'), 'request changes': button('request changes'), comment: button('comment'), merge: button('merge') };
  const group = h('div', { class: 'BtnGroup ght-review__group', role: 'group', 'aria-label': 'Review' });
  const root = own(h('span', { class: 'ght-review' }, [group]));
  const keys = new AbortController();
  // Puts the group back the moment GitHub's render moves or drops it: observer callbacks run before the frame is painted,
  // where the page's own debounced pass would leave a frame or more without it.
  const watch = new MutationObserver(() => {
    if (mounted === state) place(state);
  });
  const state: Mounted = { pullPath, settings, root, group, buttons, keys, box: null, boxFor: null, busy: null, held: false, panel: null, watch, tip: null, tipFor: null };
  for (const segment of SEGMENTS) {
    const target = buttons[segment];
    target.addEventListener('click', (click) => {
      hideTip(state);
      onSegmentClick(state, segment, click);
    });
    target.addEventListener('pointerenter', () => showTip(state, segment));
    target.addEventListener('focus', () => showTip(state, segment));
    target.addEventListener('pointerleave', () => hideTip(state));
    target.addEventListener('blur', () => hideTip(state));
  }

  // The instant key, read from every key event and from the pointer over the group (it may have gone down while another
  // window had focus); let go when the window loses focus.
  // The merge box is read again as the key goes down (at most every few seconds), so 🚀 and its tooltip follow what was
  // done on the page since (a draft marked ready with GitHub's own button, say).
  let boxReadAt = 0;
  const read = (event: KeyboardEvent | MouseEvent): void => {
    const held = isInstantClick(event);
    if (held === state.held) return;
    state.held = held;
    render(state);
    if (held && state.busy === null && Date.now() - boxReadAt > HOLD_BOX_MS) {
      boxReadAt = Date.now();
      loadBox(state);
    }
  };
  window.addEventListener('keydown', read, { capture: true, signal: keys.signal });
  window.addEventListener('keyup', read, { capture: true, signal: keys.signal });
  root.addEventListener('pointermove', read, { signal: keys.signal });
  window.addEventListener(
    'blur',
    () => {
      if (!state.held) return;
      state.held = false;
      render(state);
    },
    { signal: keys.signal },
  );
  // Checks and reviews land meanwhile: read the merge box again when the tab comes back.
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden && mounted === state) loadBox(state);
    },
    { signal: keys.signal },
  );
  return state;
}

/** Where the group stands: left of Merge status, else where GitHub's review control is, else by the line counts. */
function anchorNow(): HTMLElement | null {
  return mergeStatus() ?? reviewControl() ?? countsAnchor();
}

/**
 * Puts the group beside its anchor if it is not there already. With no anchor for a moment (GitHub between renders) the
 * group is left where it is, not taken down: taking it down and back is the flash this avoids.
 */
function place(state: Mounted): void {
  const anchor = anchorNow();
  if (anchor === null) return;
  if (anchor.previousElementSibling !== state.root) anchor.insertAdjacentElement('beforebegin', state.root);
  // As tall as its neighbour: GitHub's buttons are small in the mini header, medium in the classic page header.
  const small = anchor.getAttribute('data-size') !== 'medium';
  for (const segment of SEGMENTS) if (state.buttons[segment].classList.contains('btn-sm') !== small) state.buttons[segment].classList.toggle('btn-sm', small);
}

/**
 * A place in the group, after its buttons, for the header's line counts (header-counts.ts), as Geld stands them beside its
 * review buttons. Inside the group's root, so it moves with the group when the group is placed again. Null while the
 * group is not on the page.
 */
export function reviewCountsSlot(): HTMLElement | null {
  if (mounted === null || !mounted.root.isConnected) return null;
  let slot = mounted.root.querySelector<HTMLElement>(':scope > .ght-counts');
  if (slot === null) {
    slot = h('span', { class: 'ght-counts' });
    mounted.root.append(slot);
  }
  return slot;
}

export function removeReviewGroup(): void {
  if (document.documentElement.hasAttribute(ATTR_ACTIVE)) document.documentElement.removeAttribute(ATTR_ACTIVE);
  if (mounted === null) return;
  closePanel(mounted);
  hideTip(mounted);
  mounted.watch.disconnect();
  mounted.keys.abort();
  mounted.root.remove();
  mounted = null;
}

/** Mounts, updates or removes the group for the current page. `settings` null means the tweaks are off here. */
export function syncReviewGroup(settings: Settings | null, pullPath: string | null): void {
  if (settings === null || pullPath === null || !settings.approve || viewerLogin() === null) {
    removeReviewGroup();
    return;
  }
  // A node of ours among server-rendered React markup before React has hydrated it makes React throw the markup away.
  // Meanwhile GitHub's control is already hidden, so it is not shown and then swapped out once the page has loaded.
  if (document.readyState !== 'complete') {
    if (!document.documentElement.hasAttribute(ATTR_ACTIVE)) document.documentElement.setAttribute(ATTR_ACTIVE, '');
    return;
  }
  if (mounted !== null && mounted.pullPath !== pullPath) removeReviewGroup();
  // Nowhere to stand on a loaded page: GitHub's own control comes back rather than leave no way to review.
  if (mounted === null && anchorNow() === null) {
    document.documentElement.removeAttribute(ATTR_ACTIVE);
    return;
  }
  const state = mounted ?? (mounted = create(pullPath, settings));
  state.settings = settings;
  if (state.boxFor !== pullPath) loadBox(state);
  place(state);
  state.watch.observe(document.documentElement, { childList: true, subtree: true });
  if (!document.documentElement.hasAttribute(ATTR_ACTIVE)) document.documentElement.setAttribute(ATTR_ACTIVE, '');
  render(state);
}
