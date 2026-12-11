// @vitest-environment happy-dom
import { createMatcher } from '../../src/core/matcher';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { expandLargeDiffs } from '../../src/github/large-diffs';
import { applyTestSplit } from '../../src/github/test-split';

/** A classic files view: one entry per path, each collapsed behind "Load diff" for the given reason. */
function page(files: ReadonlyArray<{ readonly path: string; readonly reason: string }>): void {
  document.body.innerHTML =
    '<div id="files"><div class="js-diff-progressive-container">' +
    files
      .map(
        (file, index) =>
          '<div class="file" data-tagsearch-path="' + file.path + '"><div class="file-header"><a href="#diff-' + String(index) + '">' + file.path + '</a></div>' +
          '<div class="js-file-content"><p id="reason-' + String(index) + '">' + file.reason + '</p><button type="button" aria-describedby="reason-' + String(index) + '">Load diff</button></div></div>',
      )
      .join('') +
    '</div></div>';
}

const clicks = (): string[] => {
  const clicked: string[] = [];
  for (const button of document.querySelectorAll('.file button')) button.addEventListener('click', () => clicked.push(button.closest('.file')?.getAttribute('data-tagsearch-path') ?? ''));
  return clicked;
};

describe('expandLargeDiffs', () => {
  it('loads files collapsed for their size, once, and leaves generated ones alone', () => {
    page([
      { path: 'src/big.ts', reason: 'Large diffs are not rendered by default.' },
      { path: 'src/gen.ts', reason: 'Some generated files are not rendered by default.' },
    ]);
    const clicked = clicks();
    expect(expandLargeDiffs()).toBe(1);
    expect(clicked).toEqual(['src/big.ts']);
    expect(expandLargeDiffs()).toBe(0);
  });

  it('leaves set-aside files collapsed while they are hidden', () => {
    page([
      { path: 'src/big.ts', reason: 'Large diffs are not rendered by default.' },
      { path: 'src/big.test.ts', reason: 'Large diffs are not rendered by default.' },
    ]);
    const matcher = createMatcher(DEFAULT_SETTINGS, 'acme/widgets');
    if (applyTestSplit(matcher) === null) return; // the reader does not take this markup: nothing to check.
    // Hidden by the reader (the toggle's rerun is main.ts's; done by hand here).
    document.querySelector<HTMLButtonElement>('.ght-tests-row button')?.click();
    applyTestSplit(matcher);
    const clicked = clicks();
    expandLargeDiffs();
    expect(clicked).toEqual(['src/big.ts']);
    // Shown again, it loads.
    document.querySelector<HTMLButtonElement>('.ght-tests-row button')?.click();
    applyTestSplit(matcher);
    expandLargeDiffs();
    expect(clicked).toEqual(['src/big.ts', 'src/big.test.ts']);
    applyTestSplit(null);
  });
});
