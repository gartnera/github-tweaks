/**
 * GitHub's own same-origin `page_data` endpoints, as its React pull request UI calls them, with the page's session and
 * fetch nonce: no token needed. Request shapes come from Geld (apps/extension/src/github/quick-review.ts and
 * merge-actions.ts, AGPL-3.0-only), which verified them against GitHub's bundle in Oct 2026. Undocumented: GitHub can
 * change them at any time.
 */

export type MergeMethod = 'MERGE' | 'SQUASH' | 'REBASE';

export const METHOD_LABEL: { readonly [M in MergeMethod]: string } = { MERGE: 'Create a merge commit', SQUASH: 'Squash and merge', REBASE: 'Rebase and merge' };

export interface Request {
  readonly url: string;
  readonly init: RequestInit;
}

export interface ReviewVerdict {
  readonly login: string;
  readonly state: 'APPROVED' | 'CHANGES_REQUESTED';
}

export interface MergeBox {
  readonly open: boolean;
  readonly draft: boolean;
  /** The viewer may take the draft out of draft ("Ready for review"). */
  readonly canMarkReady: boolean;
  /** GitHub would merge it now with the method asked for. */
  readonly mergeable: boolean;
  /** Direct merge methods the viewer may use, the repository's default first. */
  readonly methods: readonly MergeMethod[];
  readonly commitTitle: string;
  readonly commitMessage: string;
  readonly authorEmail: string | null;
  /** In a GitHub stack: merges through `enqueue_stack`, which this script does not do. */
  readonly stacked: boolean;
  /** The repository merges through a merge queue the viewer may join: GitHub's box offers the queue instead of a merge. */
  readonly canQueue: boolean;
  /** In the merge queue now. */
  readonly queued: boolean;
  /** GitHub will merge it, or add it to the queue, once the requirements are met (auto-merge, or the queue's "Merge when ready" while checks run). */
  readonly autoMerging: boolean;
  /** The viewer may turn auto-merge on (the repository allows it and it is not on yet). */
  readonly canAutoMerge: boolean;
  readonly verdicts: readonly ReviewVerdict[];
  /** Merge conditions GitHub reports as failed, by type (`REQUIRED_STATUS_CHECKS`, `PULL_REQUEST_REVIEWS`, ...). */
  readonly failedConditions: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isMethod(value: unknown): value is MergeMethod {
  return value === 'MERGE' || value === 'SQUASH' || value === 'REBASE';
}

export function fetchNonce(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="fetch-nonce"]')?.content ?? '';
}

function headers(nonce: string, json: boolean): Record<string, string> {
  const out: Record<string, string> = { Accept: 'application/json', 'GitHub-Verified-Fetch': 'true', 'X-Requested-With': 'XMLHttpRequest' };
  if (json) out['Content-Type'] = 'application/json';
  if (nonce !== '') out['X-Fetch-Nonce'] = nonce;
  return out;
}

export function submitReviewRequest(pullPath: string, event: ReviewEvent, body: string, headSha: string, nonce: string): Request {
  return {
    url: pullPath + '/page_data/submit_review',
    init: { method: 'PUT', credentials: 'same-origin', headers: headers(nonce, true), body: JSON.stringify({ body, event, headSha }) },
  };
}

export function mergeBoxUrl(pullPath: string, method: MergeMethod): string {
  return pullPath + '/page_data/merge_box?merge_method=' + method + '&bypass_requirements=false';
}

export interface MergeSubmission {
  readonly method: MergeMethod;
  readonly commitTitle: string;
  readonly commitMessage: string;
  readonly authorEmail: string | null;
}

/** A direct merge, never past the rules: a rebase carries no commit of its own. */
export function mergeRequest(pullPath: string, submission: MergeSubmission, nonce: string): Request {
  const body: Record<string, string | boolean> = { bypassBranchProtections: false, mergeMethod: submission.method };
  if (submission.method !== 'REBASE') {
    body.commitTitle = submission.commitTitle;
    body.commitMessage = submission.commitMessage;
    if (submission.authorEmail !== null) body.authorEmail = submission.authorEmail;
  }
  return { url: pullPath + '/page_data/merge', init: { method: 'POST', credentials: 'same-origin', headers: headers(nonce, true), body: JSON.stringify(body) } };
}

/** What GitHub's merge box sends to take a draft out of draft ("Ready for review"): nothing but the request. */
export function readyRequest(pullPath: string, nonce: string): Request {
  return { url: pullPath + '/page_data/mark_ready_for_review', init: { method: 'POST', credentials: 'same-origin', headers: headers(nonce, false) } };
}

/**
 * What GitHub's merge box sends for "Merge when ready" in a repository with a merge queue: `enable_auto_merge` with the
 * queue's grouped strategy. GitHub adds the pull request to the queue at once, or once its requirements are met; the
 * queue's own settings choose the merge method.
 */
export function queueRequest(pullPath: string, nonce: string): Request {
  return { url: pullPath + '/page_data/enable_auto_merge', init: { method: 'POST', credentials: 'same-origin', headers: headers(nonce, true), body: JSON.stringify({ mergeMethod: 'GROUP' }) } };
}

/**
 * What GitHub's merge box sends for "Enable auto-merge": `enable_auto_merge` with the method and the commit GitHub would
 * write, which it merges with once the requirements are met.
 */
export function autoMergeRequest(pullPath: string, submission: MergeSubmission, nonce: string): Request {
  const body: Record<string, string> = { mergeMethod: submission.method, commitTitle: submission.commitTitle, commitMessage: submission.commitMessage };
  if (submission.authorEmail !== null) body.authorEmail = submission.authorEmail;
  return { url: pullPath + '/page_data/enable_auto_merge', init: { method: 'POST', credentials: 'same-origin', headers: headers(nonce, true), body: JSON.stringify(body) } };
}

/**
 * Whether GitHub would merge it now, as its merge box decides: `MERGEABLE`, or `MERGEABLE_IF_STATUSES_PASS` with a
 * `mergeStateStatus` of `CLEAN`, `HAS_HOOKS` or `UNSTABLE` (a non-required check pending or failing).
 */
export function mergeableNow(requirementsState: unknown, mergeStateStatus: unknown): boolean {
  if (requirementsState === 'MERGEABLE') return true;
  return requirementsState === 'MERGEABLE_IF_STATUSES_PASS' && (mergeStateStatus === 'CLEAN' || mergeStateStatus === 'HAS_HOOKS' || mergeStateStatus === 'UNSTABLE');
}

function methodsIn(listed: readonly unknown[]): readonly MergeMethod[] {
  return listed
    .filter((method): method is Record<string, unknown> => isRecord(method) && method.allowableStatus === 'ALLOWED' && isMethod(method.name))
    .sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true))
    .map((method) => method.name)
    .filter(isMethod);
}

export function parseMergeBox(payload: unknown): MergeBox | null {
  if (!isRecord(payload) || !isRecord(payload.pullRequest)) return null;
  const pull = payload.pullRequest;
  const requirements = isRecord(payload.mergeRequirements) ? payload.mergeRequirements : {};
  const actions = Array.isArray(pull.viewerMergeActions) ? pull.viewerMergeActions : [];
  const direct = actions.find((action): action is Record<string, unknown> => isRecord(action) && action.name === 'DIRECT_MERGE');
  const queue = actions.find((action): action is Record<string, unknown> => isRecord(action) && action.name === 'MERGE_QUEUE');
  const methods = direct?.allowableStatus === 'ALLOWED' && Array.isArray(direct.mergeMethods) ? methodsIn(direct.mergeMethods) : [];
  // GitHub's box sends the default email only while it offers emails to pick from; otherwise GitHub uses the viewer's own.
  const offered = Array.isArray(requirements.possibleCommitAuthorEmails) && requirements.possibleCommitAuthorEmails.length > 0;
  const email = offered ? stringOf(requirements.defaultCommitAuthorEmail) : '';
  const conditions = Array.isArray(requirements.conditions) ? requirements.conditions.filter(isRecord) : [];
  const verdicts: ReviewVerdict[] = [];
  for (const review of Array.isArray(pull.latestOpinionatedReviews) ? pull.latestOpinionatedReviews : []) {
    if (!isRecord(review) || !isRecord(review.author)) continue;
    const login = stringOf(review.author.login);
    if (login !== '' && (review.state === 'APPROVED' || review.state === 'CHANGES_REQUESTED')) verdicts.push({ login, state: review.state });
  }
  return {
    open: pull.state === 'OPEN',
    draft: pull.isDraft === true,
    canMarkReady: pull.viewerCanMarkReadyForReview === true,
    mergeable: mergeableNow(requirements.state, pull.mergeStateStatus),
    methods,
    commitTitle: stringOf(requirements.commitMessageHeadline),
    commitMessage: stringOf(requirements.commitMessageBody),
    authorEmail: email === '' ? null : email,
    stacked: conditions.some((condition) => condition.type === 'STACK' && condition.isStacked === true),
    canQueue: queue?.allowableStatus === 'ALLOWED' && pull.isInMergeQueue !== true,
    queued: pull.isInMergeQueue === true,
    autoMerging: isRecord(pull.autoMergeRequest),
    canAutoMerge: pull.viewerCanEnableAutoMerge === true && !isRecord(pull.autoMergeRequest),
    verdicts,
    failedConditions: conditions.filter((condition) => condition.result === 'FAILED').map((condition) => stringOf(condition.type)).filter((type) => type !== ''),
  };
}

/** GitHub's reason a write failed, from `error`, `message`, `errors` or rule errors, else the status. */
export function errorText(what: string, status: number, payload: unknown): string {
  const words: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === 'string' && value.trim() !== '') words.push(value.trim());
    else if (Array.isArray(value)) value.forEach(collect);
    else if (isRecord(value)) {
      collect(value.error);
      collect(value.message);
      collect(value.errors);
      if (isRecord(value.metadata)) collect(value.metadata.ruleErrors);
    }
  };
  collect(payload);
  return words.length > 0 ? 'GitHub could not ' + what + ': ' + words.join(' ') : 'GitHub could not ' + what + ' (HTTP ' + String(status) + ').';
}

/** A merge answer that went through: `{ status: "merged" }` rather than `"failed"` or an error. */
export function mergeWentThrough(payload: unknown): boolean {
  return isRecord(payload) && payload.status !== 'failed' && payload.error === undefined;
}

/** A queue answer that went through: anything but `{ status: "failed" }` or an error (GitHub may answer with no body). */
export function queueWentThrough(payload: unknown): boolean {
  return !isRecord(payload) || (payload.status !== 'failed' && payload.error === undefined);
}

async function send(request: Request): Promise<{ readonly ok: boolean; readonly status: number; readonly payload: unknown }> {
  const response = await fetch(request.url, request.init);
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Empty or HTML answer: the status says enough.
  }
  return { ok: response.ok, status: response.status, payload };
}

export async function fetchMergeBox(pullPath: string, method: MergeMethod): Promise<MergeBox | null> {
  try {
    const response = await fetch(mergeBoxUrl(pullPath, method), { credentials: 'same-origin', cache: 'no-store', headers: headers(fetchNonce(), false) });
    if (!response.ok) return null;
    return parseMergeBox(await response.json());
  } catch {
    return null;
  }
}

export type ReviewEvent = 'approve' | 'comment' | 'request changes';

const REVIEW_WHAT: { readonly [E in ReviewEvent]: string } = { approve: 'approve', comment: 'submit the review', 'request changes': 'request changes' };

/** Null when it went through, else GitHub's reason. */
export async function submitReview(pullPath: string, event: ReviewEvent, body: string, headSha: string): Promise<string | null> {
  const answer = await send(submitReviewRequest(pullPath, event, body, headSha, fetchNonce()));
  return answer.ok ? null : errorText(REVIEW_WHAT[event], answer.status, answer.payload);
}

/** Null when it went through, else GitHub's reason. */
export function approve(pullPath: string, headSha: string): Promise<string | null> {
  return submitReview(pullPath, 'approve', '', headSha);
}

/** Null when the draft is now ready for review, else GitHub's reason. */
export async function markReady(pullPath: string): Promise<string | null> {
  const answer = await send(readyRequest(pullPath, fetchNonce()));
  return answer.ok && queueWentThrough(answer.payload) ? null : errorText('mark the draft ready for review', answer.status, answer.payload);
}

/** Null when it merged, else GitHub's reason. */
export async function merge(pullPath: string, submission: MergeSubmission): Promise<string | null> {
  const answer = await send(mergeRequest(pullPath, submission, fetchNonce()));
  return answer.ok && mergeWentThrough(answer.payload) ? null : errorText('merge', answer.status, answer.payload);
}

/** Null when GitHub took it (queued, or set to join the queue once ready), else GitHub's reason. */
export async function enqueue(pullPath: string): Promise<string | null> {
  const answer = await send(queueRequest(pullPath, fetchNonce()));
  return answer.ok && queueWentThrough(answer.payload) ? null : errorText('add the pull request to the merge queue', answer.status, answer.payload);
}

/** Null when GitHub turned auto-merge on, else GitHub's reason. */
export async function enableAutoMerge(pullPath: string, submission: MergeSubmission): Promise<string | null> {
  const answer = await send(autoMergeRequest(pullPath, submission, fetchNonce()));
  return answer.ok && queueWentThrough(answer.payload) ? null : errorText('enable auto-merge', answer.status, answer.payload);
}

const SHA = /^[0-9a-f]{40}$/i;

/** The last commit GitHub's Commits tab lists, from the JSON its React app serves: the pull request's head right now. */
export function headFromCommitsPayload(body: unknown): string | null {
  const payload = isRecord(body) ? body.payload : null;
  const route = isRecord(payload) ? payload.pullRequestsCommitsRoute : null;
  const groups = isRecord(route) && Array.isArray(route.commitGroups) ? route.commitGroups : [];
  const last: unknown = groups.at(-1);
  const commits = isRecord(last) && Array.isArray(last.commits) ? last.commits : [];
  const commit: unknown = commits.at(-1);
  const oid = isRecord(commit) ? commit.oid : null;
  return typeof oid === 'string' && SHA.test(oid) ? oid.toLowerCase() : null;
}

/** The head the page was rendered for, from markers both GitHub UIs embed. */
export function embeddedHeadSha(): string | null {
  for (const element of document.querySelectorAll('[data-url*="end_commit_oid="]')) {
    const match = /[?&]end_commit_oid=([0-9a-f]{40})/i.exec(element.getAttribute('data-url') ?? '');
    if (match?.[1] !== undefined) return match[1].toLowerCase();
  }
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    const match = /"(?:headSha|headRefOid|headOid)"\s*:\s*"([0-9a-f]{40})"/i.exec(script.textContent ?? '');
    if (match?.[1] !== undefined) return match[1].toLowerCase();
  }
  return null;
}

/** The head now: asked from GitHub so a push since the page loaded is not missed, else what the page embeds. */
export async function headSha(pullPath: string): Promise<string | null> {
  try {
    const response = await fetch(pullPath + '/commits', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
    if (response.ok) {
      const sha = headFromCommitsPayload(await response.json());
      if (sha !== null) return sha;
    }
  } catch {
    // Fall back to the page.
  }
  return embeddedHeadSha();
}
