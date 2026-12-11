import type { Settings } from '../core/settings';
import { h, own } from '../ui/dom';
import type { MergeBox, MergeMethod } from './api';
import { METHOD_LABEL, approve, fetchMergeBox, headSha, merge } from './api';
import { authorLogin, viewerLogin } from './page';

/**
 * A small floating bar on pull request pages: Approve, and Approve and merge. Floating rather than in GitHub's header,
 * which both UIs redraw often; the requests are the ones GitHub's own review dialog and merge box send.
 */

const MERGE_POLL_TRIES = 8;
const MERGE_POLL_MS = 1000;

interface Mounted {
  readonly pullPath: string;
  readonly bar: HTMLElement;
  readonly approveButton: HTMLButtonElement;
  readonly mergeButton: HTMLButtonElement;
  readonly status: HTMLElement;
  box: MergeBox | null;
  busy: boolean;
}

let mounted: Mounted | null = null;
let openSettingsHandler: () => void = () => undefined;

export function onOpenSettings(handler: () => void): void {
  openSettingsHandler = handler;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function log(...args: unknown[]): void {
  console.info('[github-tweaks]', ...args);
}

function say(state: Mounted, text: string, tone: 'info' | 'error' = 'info'): void {
  state.status.textContent = text;
  state.status.setAttribute('data-tone', tone);
  if (tone === 'error') log('error:', text);
}

export function removeActionBar(): void {
  mounted?.bar.remove();
  mounted = null;
}

function viewerApproved(box: MergeBox | null): boolean {
  const viewer = viewerLogin()?.toLowerCase();
  return viewer !== undefined && box?.verdicts.some((verdict) => verdict.login.toLowerCase() === viewer && verdict.state === 'APPROVED') === true;
}

/** Why Approve and merge cannot run, or null when it can be tried. */
function mergeBlocker(box: MergeBox | null): string | null {
  if (box === null) return 'GitHub did not say whether this can be merged';
  if (box.draft) return 'This pull request is a draft';
  if (box.stacked) return 'Stacked pull requests are not supported, use GitHub merge box';
  if (box.canQueue) return 'This repository uses a merge queue, use GitHub merge box';
  if (box.methods.length === 0) return 'You cannot merge this pull request';
  return null;
}

function render(state: Mounted, settings: Settings): void {
  const viewer = viewerLogin();
  const author = authorLogin();
  const ownPull = viewer !== null && author !== null && viewer.toLowerCase() === author.toLowerCase();
  const approved = viewerApproved(state.box);

  state.approveButton.hidden = !settings.approve;
  state.approveButton.disabled = state.busy || ownPull || approved;
  state.approveButton.title = ownPull ? 'You cannot approve your own pull request' : approved ? 'You already approved' : 'Approve without a comment';
  state.approveButton.textContent = approved ? 'Approved' : 'Approve';

  const blocker = ownPull ? 'You cannot approve your own pull request' : mergeBlocker(state.box);
  const method = state.box?.methods[0];
  state.mergeButton.hidden = !settings.approveMerge;
  state.mergeButton.disabled = state.busy || blocker !== null;
  state.mergeButton.title = blocker ?? (approved ? '' : 'Approve, then ') + (method === undefined ? 'merge' : METHOD_LABEL[method].toLowerCase());
  state.mergeButton.textContent = approved ? 'Merge' : 'Approve and merge';
}

function finish(state: Mounted, text: string): void {
  say(state, text + ' Reloading…');
  window.setTimeout(() => window.location.reload(), 600);
}

async function runApprove(state: Mounted, settings: Settings): Promise<void> {
  state.busy = true;
  render(state, settings);
  say(state, 'Approving…');
  try {
    const sha = await headSha(state.pullPath);
    if (sha === null) return say(state, 'Could not find the head commit to approve.', 'error');
    const failed = await approve(state.pullPath, sha);
    if (failed !== null) return say(state, failed, 'error');
    log('approved', state.pullPath, sha);
    finish(state, 'Approved.');
  } finally {
    state.busy = false;
    render(state, settings);
  }
}

async function runApproveMerge(state: Mounted, settings: Settings): Promise<void> {
  state.busy = true;
  render(state, settings);
  try {
    say(state, 'Checking the merge box…');
    let box = await fetchMergeBox(state.pullPath, 'SQUASH');
    const blocker = mergeBlocker(box);
    if (box === null || blocker !== null) return say(state, blocker ?? 'GitHub did not answer.', 'error');
    const method: MergeMethod = box.methods[0] ?? 'SQUASH';
    // GitHub writes a different commit for each method: ask again for the method that will be used.
    if (method !== 'SQUASH') box = (await fetchMergeBox(state.pullPath, method)) ?? box;
    const approved = viewerApproved(box);

    if (settings.confirmMerge) {
      const number = state.pullPath.split('/').pop() ?? '';
      const unmet = box.mergeable || box.failedConditions.length === 0 ? '' : '\n\nGitHub reports unmet: ' + box.failedConditions.join(', ') + '. Approving may not be enough.';
      const title = method === 'REBASE' ? '' : '\n\n' + box.commitTitle;
      if (!window.confirm((approved ? '' : 'Approve and ') + METHOD_LABEL[method].toLowerCase() + ' #' + number + '?' + title + unmet)) return say(state, '');
    }

    if (!approved) {
      say(state, 'Approving…');
      const sha = await headSha(state.pullPath);
      if (sha === null) return say(state, 'Could not find the head commit to approve.', 'error');
      const failed = await approve(state.pullPath, sha);
      if (failed !== null) return say(state, failed, 'error');
      log('approved', state.pullPath, sha);
    }

    // GitHub takes a moment to count the new approval toward the merge requirements.
    say(state, 'Waiting for GitHub to allow the merge…');
    let fresh: MergeBox | null = box;
    for (let attempt = 0; attempt < MERGE_POLL_TRIES; attempt += 1) {
      fresh = await fetchMergeBox(state.pullPath, method);
      if (fresh?.mergeable === true) break;
      await sleep(MERGE_POLL_MS);
    }
    if (fresh === null || !fresh.mergeable) {
      const unmet = fresh === null || fresh.failedConditions.length === 0 ? 'requirements not met' : fresh.failedConditions.join(', ');
      return say(state, (approved ? '' : 'Approved, but ') + 'GitHub will not merge yet: ' + unmet + '.', 'error');
    }

    say(state, 'Merging…');
    const failed = await merge(state.pullPath, { method, commitTitle: fresh.commitTitle, commitMessage: fresh.commitMessage, authorEmail: fresh.authorEmail });
    if (failed !== null) return say(state, failed, 'error');
    log('merged', state.pullPath, method);
    finish(state, 'Merged.');
  } finally {
    state.busy = false;
    render(state, settings);
  }
}

/** Mounts, updates or removes the bar for the current page. `settings` null means the tweaks are off here. */
export function syncActionBar(settings: Settings | null, pullPath: string | null): void {
  if (settings === null || pullPath === null || (!settings.approve && !settings.approveMerge) || viewerLogin() === null) {
    removeActionBar();
    return;
  }
  if (mounted !== null && mounted.pullPath === pullPath && mounted.bar.isConnected) {
    render(mounted, settings);
    return;
  }
  removeActionBar();

  const approveButton = h('button', { type: 'button', class: 'btn btn-sm', 'data-ght-action': 'approve' }, ['Approve']);
  const mergeButton = h('button', { type: 'button', class: 'btn btn-sm btn-primary', 'data-ght-action': 'approve-merge' }, ['Approve and merge']);
  const gear = h('button', { type: 'button', class: 'btn btn-sm btn-invisible', title: 'github-tweaks settings', 'aria-label': 'github-tweaks settings', 'data-ght-action': 'settings' }, ['⚙']);
  const status = h('span', { class: 'ght-bar__status', role: 'status' });
  const bar = own(h('div', { class: 'ght-bar' }, [status, approveButton, mergeButton, gear]));
  const state: Mounted = { pullPath, bar, approveButton, mergeButton, status, box: null, busy: false };
  mounted = state;
  // Hidden until the merge box answers: a closed or merged pull request gets no bar.
  bar.hidden = true;
  document.body.append(bar);

  approveButton.addEventListener('click', () => void runApprove(state, settings));
  mergeButton.addEventListener('click', () => void runApproveMerge(state, settings));
  gear.addEventListener('click', () => openSettingsHandler());

  void fetchMergeBox(pullPath, 'SQUASH').then((box) => {
    if (mounted !== state) return;
    state.box = box;
    // No answer (no access, signed out): Approve may still work, so the bar shows with merge disabled.
    bar.hidden = box !== null && !box.open;
    render(state, settings);
  });
  render(state, settings);
}
