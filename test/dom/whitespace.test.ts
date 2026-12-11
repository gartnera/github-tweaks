// @vitest-environment happy-dom
import type { WhitespaceOptOuts } from '../../src/github/whitespace';
import { Whitespace, normalizeOptOuts } from '../../src/github/whitespace';

describe('Whitespace', () => {
  it('records a page the reader turned it off on, and forgets it when they turn it back on', () => {
    let saved: WhitespaceOptOuts = {};
    const whitespace = new Whitespace({}, (next) => {
      saved = next;
    });
    whitespace.ensure(new URL('https://github.com/acme/widgets/pull/1/files?w=0'), '/acme/widgets/pull/1');
    expect(Object.keys(saved)).toEqual(['/acme/widgets/pull/1']);
    expect(whitespace.isOptedOut('/acme/widgets/pull/1')).toBe(true);
    whitespace.ensure(new URL('https://github.com/acme/widgets/pull/1/files?w=1'), '/acme/widgets/pull/1');
    expect(saved).toEqual({});
  });

  it('points Files changed links at ?w=1, except into opted-out pull requests and our own UI', () => {
    document.body.innerHTML =
      '<a id="a" href="/acme/widgets/pull/1/files">files</a>' +
      '<a id="b" href="/acme/widgets/pull/2/changes#diff-x">changes</a>' +
      '<a id="c" href="/acme/widgets/pull/3/files?w=0">explicit</a>' +
      '<a id="d" href="/acme/widgets/pull/4">conversation</a>' +
      '<div data-ght-ui=""><a id="e" href="/acme/widgets/pull/1/files">ours</a></div>';
    new Whitespace({ '/acme/widgets/pull/2': 1 }, () => undefined).rewriteFilesLinks();
    const href = (id: string) => document.getElementById(id)?.getAttribute('href');
    expect(href('a')).toBe('/acme/widgets/pull/1/files?w=1');
    expect(href('b')).toBe('/acme/widgets/pull/2/changes#diff-x');
    expect(href('c')).toBe('/acme/widgets/pull/3/files?w=0');
    expect(href('d')).toBe('/acme/widgets/pull/4');
    expect(href('e')).toBe('/acme/widgets/pull/1/files');
  });

  it('reads stored opt-outs leniently', () => {
    expect(normalizeOptOuts(null)).toEqual({});
    expect(normalizeOptOuts({ '/a/b/pull/1': 5, bad: 'x' })).toEqual({ '/a/b/pull/1': 5 });
  });
});
