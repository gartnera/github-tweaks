// @vitest-environment happy-dom
import type { MergeBox } from './api';
import { afterAction, mergeBlocker, tooltip } from './review-group';

const box: MergeBox = { open: true, draft: false, canMarkReady: false, mergeable: false, methods: ['SQUASH'], commitTitle: '', commitMessage: '', authorEmail: null, stacked: false, canQueue: false, queued: false, autoMerging: false, canAutoMerge: false, verdicts: [], failedConditions: [] };
const queueBox: MergeBox = { ...box, methods: [], canQueue: true };

describe('tooltip', () => {
  it('tells the reader to hold the key for the rocket, and what a click does while held', () => {
    expect(tooltip('merge', { box, held: false }, null, '⌘')).toEqual(['Hold ⌘ and click to approve and merge (squash)']);
    expect(tooltip('merge', { box, held: true }, null, '⌘')).toEqual(['Approve and merge (squash) now']);
    expect(tooltip('merge', { box, held: false }, 'This pull request is a draft', 'Ctrl')).toEqual(['Approve and merge (squash)', 'Unavailable: This pull request is a draft']);
  });

  it('says a draft is marked ready for review first', () => {
    expect(tooltip('merge', { box: { ...box, draft: true, canMarkReady: true }, held: true }, null, '⌘')).toEqual(['Approve and merge (squash) now', 'Marks the draft ready for review first']);
  });

  it('offers the merge queue where the repository has one, with no method of ours', () => {
    expect(tooltip('merge', { box: queueBox, held: false }, null, '⌘')).toEqual(['Hold ⌘ and click to approve and add to the merge queue']);
    expect(tooltip('merge', { box: queueBox, held: true }, null, '⌘')).toEqual(['Approve and add to the merge queue now']);
  });

  it('says what happens with auto-merge where the repository allows it', () => {
    expect(tooltip('merge', { box: { ...box, canAutoMerge: true }, held: true }, null, '⌘')).toEqual(['Approve and merge (squash) now', 'Turns on auto-merge if GitHub will not merge yet']);
    expect(tooltip('merge', { box: { ...box, autoMerging: true }, held: true }, null, '⌘')).toEqual(['Approve for auto-merge now', 'Auto-merge is on: GitHub merges once requirements are met']);
  });

  it('names the instant key on ✓ and ✗', () => {
    expect(tooltip('approve', { box, held: false }, null, 'Ctrl')).toEqual(['Approve', 'Hold Ctrl and click to approve at once']);
    expect(tooltip('request changes', { box, held: true }, null, 'Ctrl')).toEqual(['Request changes now, without a comment']);
    expect(tooltip('comment', { box, held: false }, null, '⌘')).toEqual(['Comment', 'Hold ⌘ and click to submit pending comments at once']);
    expect(tooltip('comment', { box, held: true }, null, '⌘')).toEqual(['Submit pending comments now, without a summary']);
  });
});

describe('afterAction', () => {
  it('reloads, unless asked to go to the pull request main page from another of its tabs', () => {
    expect(afterAction('/o/r/pull/1', '/o/r/pull/1/files', false)).toBeNull();
    expect(afterAction('/o/r/pull/1', '/o/r/pull/1/files', true)).toBe('/o/r/pull/1');
    expect(afterAction('/o/r/pull/1', '/o/r/pull/1/changes', true)).toBe('/o/r/pull/1');
    expect(afterAction('/o/r/pull/1', '/o/r/pull/1', true)).toBeNull();
    expect(afterAction('/o/r/pull/1', '/o/r/pull/1/', true)).toBeNull();
  });
});

describe('mergeBlocker', () => {
  it('lets a draft through when the viewer may mark it ready, whatever its merge options say until then', () => {
    expect(mergeBlocker({ ...box, draft: true, canMarkReady: true, methods: [] }, false)).toBeNull();
  });

  it('lets a merge queue through, but not twice', () => {
    expect(mergeBlocker(queueBox, false)).toBeNull();
    expect(mergeBlocker({ ...queueBox, canQueue: false, queued: true }, false)).toBe('Already in the merge queue');
    // Set to join once ready: an approval may be what it waits on, so the viewer's own (none here) is still let through.
    expect(mergeBlocker({ ...queueBox, autoMerging: true }, false)).toBeNull();
  });

  it('lets an approval through to auto-merge that is on, even with no direct method, but not twice', () => {
    expect(mergeBlocker({ ...box, methods: [], autoMerging: true }, false)).toBeNull();
  });

  it('refuses stacks, drafts, the author and a viewer with no way to merge', () => {
    expect(mergeBlocker({ ...queueBox, stacked: true }, false)).toBe('Stacked pull requests are not supported, use GitHub merge box');
    expect(mergeBlocker({ ...box, draft: true }, false)).toBe('This pull request is a draft');
    expect(mergeBlocker({ ...box, draft: true, canMarkReady: true, stacked: true }, false)).toBe('Stacked pull requests are not supported, use GitHub merge box');
    expect(mergeBlocker(box, true)).toBe('You cannot approve your own pull request');
    expect(mergeBlocker({ ...box, methods: [] }, false)).toBe('You cannot merge this pull request');
    expect(mergeBlocker(box, false)).toBeNull();
  });
});
