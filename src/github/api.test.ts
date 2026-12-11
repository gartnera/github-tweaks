import { errorText, headFromCommitsPayload, mergeRequest, mergeWentThrough, parseMergeBox, submitReviewRequest } from './api';

const SHA = 'a'.repeat(40);

describe('submitReviewRequest', () => {
  it('sends what GitHub review dialog sends', () => {
    const request = submitReviewRequest('/o/r/pull/1', 'approve', '', SHA, 'nonce');
    expect(request.url).toBe('/o/r/pull/1/page_data/submit_review');
    expect(request.init.method).toBe('PUT');
    expect(request.init.headers).toMatchObject({ 'X-Fetch-Nonce': 'nonce', 'GitHub-Verified-Fetch': 'true' });
    expect(JSON.parse(String(request.init.body))).toEqual({ body: '', event: 'approve', headSha: SHA });
  });
});

describe('mergeRequest', () => {
  it('carries the commit for a squash and never bypasses', () => {
    const body = JSON.parse(String(mergeRequest('/o/r/pull/1', { method: 'SQUASH', commitTitle: 'T', commitMessage: 'M', authorEmail: 'a@b.c' }, '').init.body));
    expect(body).toEqual({ bypassBranchProtections: false, mergeMethod: 'SQUASH', commitTitle: 'T', commitMessage: 'M', authorEmail: 'a@b.c' });
  });

  it('carries no commit for a rebase', () => {
    const body = JSON.parse(String(mergeRequest('/o/r/pull/1', { method: 'REBASE', commitTitle: 'T', commitMessage: 'M', authorEmail: null }, '').init.body));
    expect(body).toEqual({ bypassBranchProtections: false, mergeMethod: 'REBASE' });
  });
});

describe('parseMergeBox', () => {
  const payload = {
    pullRequest: {
      state: 'OPEN',
      isDraft: false,
      mergeStateStatus: 'BLOCKED',
      viewerMergeActions: [
        {
          name: 'DIRECT_MERGE',
          allowableStatus: 'ALLOWED',
          mergeMethods: [
            { name: 'MERGE', allowableStatus: 'ALLOWED', isDefault: false },
            { name: 'SQUASH', allowableStatus: 'ALLOWED', isDefault: true },
            { name: 'REBASE', allowableStatus: 'DISALLOWED', isDefault: false },
          ],
        },
      ],
      latestOpinionatedReviews: [{ author: { login: 'rev' }, state: 'APPROVED' }],
    },
    mergeRequirements: {
      state: 'UNMERGEABLE',
      commitMessageHeadline: 'Title (#1)',
      commitMessageBody: 'Body',
      possibleCommitAuthorEmails: [],
      defaultCommitAuthorEmail: 'x@y.z',
      conditions: [{ type: 'PULL_REQUEST_REVIEWS', result: 'FAILED' }, { type: 'STACK', result: 'PASSED', isStacked: false }],
    },
  };

  it('reads the default method first, the commit, the verdicts and what failed', () => {
    expect(parseMergeBox(payload)).toEqual({
      open: true,
      draft: false,
      mergeable: false,
      methods: ['SQUASH', 'MERGE'],
      commitTitle: 'Title (#1)',
      commitMessage: 'Body',
      authorEmail: null,
      stacked: false,
      canQueue: false,
      verdicts: [{ login: 'rev', state: 'APPROVED' }],
      failedConditions: ['PULL_REQUEST_REVIEWS'],
    });
  });

  it('is mergeable on MERGEABLE, or once statuses pass', () => {
    expect(parseMergeBox({ ...payload, mergeRequirements: { ...payload.mergeRequirements, state: 'MERGEABLE' } })?.mergeable).toBe(true);
    const ifStatuses = { ...payload, mergeRequirements: { ...payload.mergeRequirements, state: 'MERGEABLE_IF_STATUSES_PASS' } };
    expect(parseMergeBox({ ...ifStatuses, pullRequest: { ...payload.pullRequest, mergeStateStatus: 'CLEAN' } })?.mergeable).toBe(true);
    expect(parseMergeBox(ifStatuses)?.mergeable).toBe(false);
  });

  it('rejects anything else', () => {
    expect(parseMergeBox(null)).toBeNull();
    expect(parseMergeBox({ pullRequest: 1 })).toBeNull();
  });
});

describe('answers', () => {
  it('reads the head from the commits payload', () => {
    expect(headFromCommitsPayload({ payload: { pullRequestsCommitsRoute: { commitGroups: [{ commits: [{ oid: 'b'.repeat(40) }] }, { commits: [{ oid: 'c'.repeat(40) }, { oid: SHA }] }] } } })).toBe(SHA);
    expect(headFromCommitsPayload({})).toBeNull();
  });

  it('words failures in GitHub own terms', () => {
    expect(errorText('merge', 422, { error: 'Base branch was modified.' })).toBe('GitHub could not merge: Base branch was modified.');
    expect(errorText('merge', 500, null)).toBe('GitHub could not merge (HTTP 500).');
    expect(errorText('merge', 422, { metadata: { ruleErrors: [{ message: 'Review required' }] } })).toBe('GitHub could not merge: Review required');
  });

  it('tells a merge from a failure', () => {
    expect(mergeWentThrough({ status: 'merged' })).toBe(true);
    expect(mergeWentThrough({ status: 'failed' })).toBe(false);
    expect(mergeWentThrough({ error: 'nope' })).toBe(false);
  });
});
