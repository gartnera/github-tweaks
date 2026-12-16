/**
 * Fixture pull requests in the testing repository, made through the GitHub REST API as the author account (the
 * repository's owner). The reviewer account signs in to the browser separately, since GitHub refuses an author's own
 * approval. Tokens come from GHT_AUTHOR_TOKEN / GHT_REVIEWER_TOKEN, else `gh auth token --user <login>` (gh can hold
 * both accounts); they are never printed.
 */
import { execFileSync } from 'node:child_process';
import { AUTHOR, TEST_REPO } from './env.ts';

const tokens = new Map<string, string>();
function tokenFor(login: string, override: string | undefined): string {
  if (override !== undefined && override !== '') return override;
  let token = tokens.get(login);
  if (token === undefined) {
    token = execFileSync('gh', ['auth', 'token', '--user', login], { encoding: 'utf8' }).trim();
    tokens.set(login, token);
  }
  return token;
}

export type As = 'author' | 'reviewer';

function token(as: As, reviewer?: string): string {
  if (as === 'author') return tokenFor(AUTHOR, process.env.GHT_AUTHOR_TOKEN);
  if (reviewer === undefined) throw new Error('reviewer login needed for its token');
  return tokenFor(reviewer, process.env.GHT_REVIEWER_TOKEN);
}

export async function gh(method: string, path: string, body?: unknown, as: As = 'author', reviewer?: string): Promise<unknown> {
  const response = await fetch('https://api.github.com/' + path, {
    method,
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token(as, reviewer), 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'github-tweaks-e2e' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error('GitHub API ' + method + ' ' + path + ' answered ' + String(response.status) + ': ' + text.slice(0, 300));
  return text.trim() === '' ? null : JSON.parse(text);
}

function field<T>(value: unknown, key: string): T {
  if (typeof value !== 'object' || value === null || !(key in value)) throw new Error('GitHub answer has no ' + key);
  return (value as Record<string, T>)[key] as T;
}

export async function authorLogin(): Promise<string> {
  return field<string>(await gh('GET', 'user'), 'login');
}

/** The repository has a main branch (an empty one gets a README). */
export async function ensureBase(): Promise<string> {
  const repo = (await gh('GET', 'repos/' + TEST_REPO)) as { default_branch?: string };
  try {
    return field<string>(field(await gh('GET', 'repos/' + TEST_REPO + '/git/ref/heads/main'), 'object'), 'sha');
  } catch {
    await gh('PUT', 'repos/' + TEST_REPO + '/contents/README.md', {
      message: 'Seed the github-tweaks test repository',
      content: Buffer.from('# github-tweaks-testing\n\nFixture pull requests for github-tweaks end-to-end tests. Made by e2e/github.ts.\n').toString('base64'),
      branch: repo.default_branch && repo.default_branch !== '' ? repo.default_branch : 'main',
    });
    return field<string>(field(await gh('GET', 'repos/' + TEST_REPO + '/git/ref/heads/main'), 'object'), 'sha');
  }
}

export interface FixtureFile {
  readonly path: string;
  readonly test: boolean;
}

/** A spread of code and test files: what the built-in patterns should and should not hide. */
export function fixtureFiles(dir: string): readonly FixtureFile[] {
  return [
    { path: dir + '/src/calc.ts', test: false },
    { path: dir + '/src/format.ts', test: false },
    { path: dir + '/README.md', test: false },
    { path: dir + '/api.spec.yaml', test: false },
    { path: dir + '/src/calc.test.ts', test: true },
    { path: dir + '/src/__snapshots__/calc.test.ts.snap', test: true },
    { path: dir + '/tests/test_calc.py', test: true },
    { path: dir + '/e2e/login.spec.ts', test: true },
    { path: dir + '/pkg/calc_test.go', test: true },
    { path: dir + '/vitest.config.ts', test: true },
  ];
}

export interface FixturePull {
  readonly number: number;
  readonly path: string;
  readonly branch: string;
  readonly headSha: string;
  readonly files: readonly FixtureFile[];
}

function contentFor(path: string, stamp: string): string {
  const body = ['// fixture ' + stamp];
  for (let line = 1; line <= 12; line += 1) body.push('// ' + path + ' line ' + String(line));
  return body.join('\n') + '\n';
}

/** The tip of a base branch other than main; made from main when missing. */
async function branchTip(branch: string): Promise<string> {
  try {
    return field<string>(field(await gh('GET', 'repos/' + TEST_REPO + '/git/ref/heads/' + branch), 'object'), 'sha');
  } catch {
    const main = await ensureBase();
    await gh('POST', 'repos/' + TEST_REPO + '/git/refs', { ref: 'refs/heads/' + branch, sha: main });
    return main;
  }
}

/**
 * Opens a fresh pull request whose files all live under `fixtures/<label>-<stamp>/`, so fixtures never conflict. `base`
 * picks a base branch with other rules than main's (see `ensureAutoMergeBase`); `draft` opens it as a draft.
 */
export async function createFixturePull(label: string, baseBranch = 'main', draft = false): Promise<FixturePull> {
  const base = baseBranch === 'main' ? await ensureBase() : await branchTip(baseBranch);
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6);
  const dir = 'fixtures/' + label + '-' + stamp;
  const files = fixtureFiles(dir);
  const baseTree = field<string>(field(await gh('GET', 'repos/' + TEST_REPO + '/git/commits/' + base), 'tree'), 'sha');
  const tree = field<string>(
    await gh('POST', 'repos/' + TEST_REPO + '/git/trees', { base_tree: baseTree, tree: files.map((file) => ({ path: file.path, mode: '100644', type: 'blob', content: contentFor(file.path, stamp) })) }),
    'sha',
  );
  const commit = field<string>(await gh('POST', 'repos/' + TEST_REPO + '/git/commits', { message: 'Fixture ' + label + ' ' + stamp, tree, parents: [base] }), 'sha');
  const branch = 'fixture/' + label + '-' + stamp;
  await gh('POST', 'repos/' + TEST_REPO + '/git/refs', { ref: 'refs/heads/' + branch, sha: commit });
  const pull = await gh('POST', 'repos/' + TEST_REPO + '/pulls', { title: 'Fixture: ' + label + ' ' + stamp, head: branch, base: baseBranch, draft, body: 'Made by github-tweaks e2e (e2e/github.ts). Safe to close.' });
  const number = field<number>(pull, 'number');
  return { number, path: '/' + TEST_REPO + '/pull/' + String(number), branch, headSha: commit, files };
}

/** The long-lived pull request the read-only tests share; made once, reused while it stays open. */
export async function sharedFixturePull(label: string): Promise<FixturePull> {
  const open = (await gh('GET', 'repos/' + TEST_REPO + '/pulls?state=open&per_page=100')) as Array<{ number: number; head: { ref: string; sha: string } }>;
  const found = open.find((pull) => pull.head.ref.startsWith('fixture/' + label + '-'));
  if (found === undefined) return createFixturePull(label);
  const dir = 'fixtures/' + found.head.ref.slice('fixture/'.length);
  return { number: found.number, path: '/' + TEST_REPO + '/pull/' + String(found.number), branch: found.head.ref, headSha: found.head.sha, files: fixtureFiles(dir) };
}

/** Asks `reviewer` for a review, as the author: GitHub then puts the pull request in the reviewer's notifications. */
export async function requestReview(number: number, reviewer: string): Promise<void> {
  await gh('POST', 'repos/' + TEST_REPO + '/pulls/' + String(number) + '/requested_reviewers', { reviewers: [reviewer] });
}

export async function pullState(number: number): Promise<{ readonly state: string; readonly merged: boolean }> {
  const pull = (await gh('GET', 'repos/' + TEST_REPO + '/pulls/' + String(number))) as { state: string; merged: boolean };
  return { state: pull.state, merged: pull.merged };
}

/** The method auto-merge is on with (`squash`, `merge`, `rebase`), or null while it is off. */
export async function autoMergeMethod(number: number): Promise<string | null> {
  const pull = (await gh('GET', 'repos/' + TEST_REPO + '/pulls/' + String(number))) as { auto_merge: { merge_method: string } | null };
  return pull.auto_merge?.merge_method ?? null;
}

async function graphql(query: string, variables: Record<string, unknown>): Promise<unknown> {
  const answer = await gh('POST', 'graphql', { query, variables });
  const errors = typeof answer === 'object' && answer !== null ? (answer as { errors?: unknown }).errors : undefined;
  if (Array.isArray(errors) && errors.length > 0) throw new Error('GitHub GraphQL: ' + JSON.stringify(errors).slice(0, 300));
  return answer;
}

/** Turns auto-merge on as the author (squash), as someone else would before the reviewer comes. */
export async function enableAutoMergeAsAuthor(number: number): Promise<void> {
  const id = field<string>(await gh('GET', 'repos/' + TEST_REPO + '/pulls/' + String(number)), 'node_id');
  await graphql('mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { clientMutationId } }', { id });
}

/** Takes a draft out of draft as the author, as they would with GitHub's own button while the reviewer has the page open. */
export async function markReadyAsAuthor(number: number): Promise<void> {
  const id = field<string>(await gh('GET', 'repos/' + TEST_REPO + '/pulls/' + String(number)), 'node_id');
  await graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }', { id });
}

/** The required check on the auto-merge base: the tests hold it pending, then let it pass. */
export const HOLD_CHECK = 'ght-e2e/hold';
export const AUTO_MERGE_BASE = 'e2e-automerge';
const AUTO_MERGE_RULESET = 'github-tweaks e2e: ' + AUTO_MERGE_BASE;

export async function setHoldCheck(sha: string, state: 'pending' | 'success'): Promise<void> {
  await gh('POST', 'repos/' + TEST_REPO + '/statuses/' + sha, { state, context: HOLD_CHECK, description: state === 'pending' ? 'Held by github-tweaks e2e' : 'Released by github-tweaks e2e' });
}

/** Merge queues: `e2e-queue` merges as soon as an entry is built; `e2e-queue-held` also requires `ght-e2e/hold`, on the pull request and on its merge group. */
export const QUEUE_BASE = 'e2e-queue';
export const QUEUE_HELD_BASE = 'e2e-queue-held';

const HOLD_RULE = { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: HOLD_CHECK }] } };
const QUEUE_RULE = {
  type: 'merge_queue',
  parameters: { check_response_timeout_minutes: 10, grouping_strategy: 'ALLGREEN', max_entries_to_build: 5, max_entries_to_merge: 5, merge_method: 'SQUASH', min_entries_to_merge: 1, min_entries_to_merge_wait_minutes: 0 },
};

/** The base branch exists with a ruleset of its own (by name), made when missing. */
async function ensureRuledBase(branch: string, name: string, rules: readonly unknown[]): Promise<boolean> {
  await branchTip(branch);
  const rulesets = (await gh('GET', 'repos/' + TEST_REPO + '/rulesets')) as Array<{ name: string }>;
  if (rulesets.some((ruleset) => ruleset.name === name)) return false;
  await gh('POST', 'repos/' + TEST_REPO + '/rulesets', { name, target: 'branch', enforcement: 'active', conditions: { ref_name: { include: ['refs/heads/' + branch], exclude: [] } }, rules });
  return true;
}

/**
 * Idempotent: the repository allows auto-merge, and the `e2e-automerge` base branch exists with a ruleset of its own
 * requiring `ght-e2e/hold`, so a pull request against it waits on a check the tests control. main keeps no rules.
 */
export async function ensureAutoMergeBase(): Promise<'already' | 'set up'> {
  let changed = false;
  const repo = (await gh('GET', 'repos/' + TEST_REPO)) as { allow_auto_merge?: boolean };
  if (repo.allow_auto_merge !== true) {
    await gh('PATCH', 'repos/' + TEST_REPO, { allow_auto_merge: true });
    changed = true;
  }
  if (await ensureRuledBase(AUTO_MERGE_BASE, AUTO_MERGE_RULESET, [HOLD_RULE])) changed = true;
  return changed ? 'set up' : 'already';
}

/** Idempotent: the two merge queue base branches and their rulesets (the repository must be an organization's). */
export async function ensureQueueBases(): Promise<'already' | 'set up'> {
  const plain = await ensureRuledBase(QUEUE_BASE, 'github-tweaks e2e: ' + QUEUE_BASE, [QUEUE_RULE]);
  const held = await ensureRuledBase(QUEUE_HELD_BASE, 'github-tweaks e2e: ' + QUEUE_HELD_BASE, [QUEUE_RULE, HOLD_RULE]);
  return plain || held ? 'set up' : 'already';
}

/** Where the pull request stands with the queue, from GraphQL: in it, set to join it (auto-merge), and ever added to it. */
export async function queueState(number: number): Promise<{ readonly inQueue: boolean; readonly autoMerge: boolean; readonly added: number }> {
  const [owner, name] = TEST_REPO.split('/');
  const answer = (await graphql(
    'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { isInMergeQueue autoMergeRequest { enabledAt } timelineItems(first: 100, itemTypes: [ADDED_TO_MERGE_QUEUE_EVENT]) { nodes { __typename } } } } }',
    { owner, name, number },
  )) as { data: { repository: { pullRequest: { isInMergeQueue: boolean; autoMergeRequest: unknown; timelineItems: { nodes: Array<{ __typename: string }> } } } } };
  const pull = answer.data.repository.pullRequest;
  // Counted by hand: totalCount ignores itemTypes and counts every item.
  return { inQueue: pull.isInMergeQueue, autoMerge: pull.autoMergeRequest !== null, added: pull.timelineItems.nodes.filter((node) => node.__typename === 'AddedToMergeQueueEvent').length };
}

/** The heads of the merge groups the queue has built for `base` (its `gh-readonly-queue/<base>/…` branches). */
export async function mergeGroupHeads(base: string): Promise<readonly string[]> {
  const refs = (await gh('GET', 'repos/' + TEST_REPO + '/git/matching-refs/heads/gh-readonly-queue/' + base + '/')) as Array<{ object: { sha: string } }>;
  return refs.map((ref) => ref.object.sha);
}

export async function reviews(number: number): Promise<ReadonlyArray<{ readonly login: string; readonly state: string; readonly commit: string }>> {
  const list = (await gh('GET', 'repos/' + TEST_REPO + '/pulls/' + String(number) + '/reviews')) as Array<{ user: { login: string }; state: string; commit_id: string }>;
  return list.map((review) => ({ login: review.user.login, state: review.state, commit: review.commit_id }));
}

/** Closes a fixture pull request (if still open) and deletes its branch. */
export async function cleanUp(pull: FixturePull): Promise<void> {
  try {
    if ((await pullState(pull.number)).state === 'open') await gh('PATCH', 'repos/' + TEST_REPO + '/pulls/' + String(pull.number), { state: 'closed' });
  } finally {
    try {
      await gh('DELETE', 'repos/' + TEST_REPO + '/git/refs/heads/' + pull.branch);
    } catch {
      // Already gone (a merge may delete it).
    }
  }
}

/**
 * One-time setup: the base branch exists and the reviewer has write access (needed to merge), the invitation accepted
 * with the reviewer's own token.
 */
export async function ensureReviewerAccess(reviewer: string): Promise<'already' | 'granted'> {
  const permission = (await gh('GET', 'repos/' + TEST_REPO + '/collaborators/' + reviewer + '/permission')) as { permission?: string };
  if (permission.permission === 'write' || permission.permission === 'admin' || permission.permission === 'maintain') return 'already';
  await gh('PUT', 'repos/' + TEST_REPO + '/collaborators/' + reviewer, { permission: 'push' });
  const invitations = (await gh('GET', 'user/repository_invitations', undefined, 'reviewer', reviewer)) as Array<{ id: number; repository: { full_name: string } }>;
  const invitation = invitations.find((entry) => entry.repository.full_name.toLowerCase() === TEST_REPO.toLowerCase());
  if (invitation === undefined) throw new Error('no invitation for the reviewer to accept');
  await gh('PATCH', 'user/repository_invitations/' + String(invitation.id), undefined, 'reviewer', reviewer);
  return 'granted';
}
