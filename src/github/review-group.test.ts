// @vitest-environment happy-dom
import type { MergeBox } from './api';
import { tooltip } from './review-group';

const box: MergeBox = { open: true, draft: false, mergeable: false, methods: ['SQUASH'], commitTitle: '', commitMessage: '', authorEmail: null, stacked: false, canQueue: false, verdicts: [], failedConditions: [] };

describe('tooltip', () => {
  it('tells the reader to hold the key for the rocket, and what a click does while held', () => {
    expect(tooltip('merge', { box, held: false }, null, '⌘')).toEqual(['Hold ⌘ and click to approve and merge (squash)']);
    expect(tooltip('merge', { box, held: true }, null, '⌘')).toEqual(['Approve and merge (squash) now']);
    expect(tooltip('merge', { box, held: false }, 'This pull request is a draft', 'Ctrl')).toEqual(['Approve and merge (squash)', 'Unavailable: This pull request is a draft']);
  });

  it('names the instant key on ✓ and ✗', () => {
    expect(tooltip('approve', { box, held: false }, null, 'Ctrl')).toEqual(['Approve', 'Hold Ctrl and click to approve at once']);
    expect(tooltip('request changes', { box, held: true }, null, 'Ctrl')).toEqual(['Request changes now, without a comment']);
  });
});
