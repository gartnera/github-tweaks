import { autoMergeRequest, errorText, headFromCommitsPayload, mergeRequest, mergeWentThrough, parseMergeBox, queueRequest, queueWentThrough, readyRequest, submitReviewRequest } from './api';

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

describe('autoMergeRequest', () => {
  it('carries the method and the commit GitHub would write', () => {
    const request = autoMergeRequest('/o/r/pull/7', { method: 'SQUASH', commitTitle: 'Title (#7)', commitMessage: 'Body', authorEmail: 'a@b.c' }, 'n1');
    expect(request.url).toBe('/o/r/pull/7/page_data/enable_auto_merge');
    expect(JSON.parse(String(request.init.body))).toEqual({ mergeMethod: 'SQUASH', commitTitle: 'Title (#7)', commitMessage: 'Body', authorEmail: 'a@b.c' });
  });
});

describe('readyRequest', () => {
  it('takes a draft out of draft as GitHub Ready for review does, with no body', () => {
    const request = readyRequest('/o/r/pull/7', 'n1');
    expect(request.url).toBe('/o/r/pull/7/page_data/mark_ready_for_review');
    expect(request.init.method).toBe('POST');
    expect(request.init.headers).toMatchObject({ 'X-Fetch-Nonce': 'n1' });
    expect(request.init.body).toBeUndefined();
  });
});

describe('queueRequest', () => {
  it('adds to the merge queue as GitHub Merge when ready does', () => {
    const request = queueRequest('/o/r/pull/7', 'n1');
    expect(request.url).toBe('/o/r/pull/7/page_data/enable_auto_merge');
    expect(request.init.method).toBe('POST');
    expect(request.init.headers).toMatchObject({ 'X-Fetch-Nonce': 'n1' });
    expect(JSON.parse(String(request.init.body))).toEqual({ mergeMethod: 'GROUP' });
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
      canMarkReady: false,
      mergeable: false,
      methods: ['SQUASH', 'MERGE'],
      commitTitle: 'Title (#1)',
      commitMessage: 'Body',
      authorEmail: null,
      stacked: false,
      canQueue: false,
      queued: false,
      autoMerging: false,
      canAutoMerge: false,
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

  it('reads the merge queue: joinable, joined, or set to join once ready', () => {
    const queue = { name: 'MERGE_QUEUE', allowableStatus: 'ALLOWED' };
    const withQueue = (extra: Record<string, unknown>): unknown => ({ ...payload, pullRequest: { ...payload.pullRequest, viewerMergeActions: [queue], ...extra } });
    expect(parseMergeBox(withQueue({}))).toMatchObject({ canQueue: true, queued: false, autoMerging: false, methods: [] });
    expect(parseMergeBox(withQueue({ isInMergeQueue: true }))).toMatchObject({ canQueue: false, queued: true });
    expect(parseMergeBox(withQueue({ autoMergeRequest: { mergeMethod: 'GROUP' } }))).toMatchObject({ canQueue: true, autoMerging: true });
  });

  it('reads a draft and whether the viewer may mark it ready', () => {
    expect(parseMergeBox({ ...payload, pullRequest: { ...payload.pullRequest, isDraft: true, viewerCanMarkReadyForReview: true } })).toMatchObject({ draft: true, canMarkReady: true });
  });

  it('reads auto-merge: on offer until it is on', () => {
    expect(parseMergeBox({ ...payload, pullRequest: { ...payload.pullRequest, viewerCanEnableAutoMerge: true } })).toMatchObject({ canAutoMerge: true, autoMerging: false });
    expect(parseMergeBox({ ...payload, pullRequest: { ...payload.pullRequest, viewerCanEnableAutoMerge: true, autoMergeRequest: { mergeMethod: 'SQUASH' } } })).toMatchObject({ canAutoMerge: false, autoMerging: true });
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

  it('tells a queued pull request from a failure, an empty answer included', () => {
    expect(queueWentThrough(null)).toBe(true);
    expect(queueWentThrough({})).toBe(true);
    expect(queueWentThrough({ status: 'failed' })).toBe(false);
    expect(queueWentThrough({ error: 'nope' })).toBe(false);
  });
});
