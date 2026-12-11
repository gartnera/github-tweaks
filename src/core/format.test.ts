import { formatCountLike, parseLineStats, replaceCount, rewriteCount } from './format';
import { parseDiffSummaries } from './diff-summaries';

describe('header numbers', () => {
  it('rewrites a number the way GitHub wrote it', () => {
    expect(rewriteCount('+130', 52, '+')).toBe('+52');
    expect(rewriteCount('\n  −1,204\n', 3, '\u2212')).toBe('\u22123');
    expect(rewriteCount('10', 4, '')).toBe('4');
    expect(rewriteCount('+8.270', 3776, '+')).toBe('+3.776');
    expect(rewriteCount('130 additions', 1, '')).toBe('1 addition');
    expect(replaceCount('10 files changed', 1)).toBe('1 file changed');
    expect(replaceCount('1 changed file', 4)).toBe('4 changed files');
    expect(formatCountLike('1 234', 5678)).toBe('5,678');
  });

  it('reads the screen-reader sentences', () => {
    expect(parseLineStats('Lines changed: 1,130 additions & 7 deletions')).toEqual({ additions: 1130, deletions: 7 });
    expect(parseLineStats('Showing 18 changed files with 93 additions and 53 deletions.')).toEqual({ additions: 93, deletions: 53 });
    expect(parseLineStats('nothing')).toBeNull();
  });
});

describe('diff summaries', () => {
  it('finds the files wherever the payload nests them', () => {
    const doc = { payload: { route: { inner: { diffSummaries: [{ path: 'a.ts', linesAdded: 3, linesDeleted: 1 }, { path: '', linesAdded: 1 }, { path: 'b.bin' }] } } } };
    expect(parseDiffSummaries(doc)).toEqual([
      { path: 'a.ts', additions: 3, deletions: 1 },
      { path: 'b.bin', additions: 0, deletions: 0 },
    ]);
    expect(parseDiffSummaries({ payload: {} })).toBeNull();
    expect(parseDiffSummaries('<html>')).toBeNull();
  });
});
