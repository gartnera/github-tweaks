// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestMatcher } from '../../src/core/matcher';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { ATTR_CONTAINER, ATTR_EXPANDED, ATTR_TEST, applyTestSplit, onTestSplitToggle } from '../../src/github/test-split';
import type { PageSignature } from '../../src/testing/signature';
import { pageSignature } from '../../src/testing/signature';
import type { PageId, Variant } from '../fixtures/matrix';
import { EXPECTED, MATRIX, isDiffPage } from '../fixtures/matrix';

/**
 * Every page × UI variant in test/fixtures/matrix.ts, from snapshots of the real pages (`pnpm e2e:capture`). The
 * live e2e suite checks the snapshots still match GitHub; these check the code against them on every CI run.
 */
interface Manifest {
  readonly url: string;
  readonly files: ReadonlyArray<{ readonly path: string; readonly test: boolean }>;
  readonly signature: PageSignature;
}

const DIR = join(__dirname, '..', 'fixtures');
const ENTRIES = (Object.entries(MATRIX) as Array<[Variant, readonly PageId[]]>).flatMap(([variant, pages]) => pages.map((page) => ({ variant, page })));
const paths = (variant: Variant, page: PageId) => ({ html: join(DIR, variant, page + '.html'), json: join(DIR, variant, page + '.json') });

function load(variant: Variant, page: PageId): Manifest {
  const files = paths(variant, page);
  const manifest = JSON.parse(readFileSync(files.json, 'utf8')) as Manifest;
  // The show/hide choice is kept per page, keyed on the URL.
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(manifest.url);
  document.documentElement.innerHTML = readFileSync(files.html, 'utf8').replace(/^<!doctype html>\s*<html[^>]*>/i, '').replace(/<\/html>\s*$/i, '');
  return manifest;
}

describe('snapshot coverage', () => {
  it('has a snapshot for every page of every UI variant', () => {
    const missing = ENTRIES.filter(({ variant, page }) => !existsSync(paths(variant, page).html) || !existsSync(paths(variant, page).json)).map(({ variant, page }) => variant + '/' + page);
    expect(missing, 'capture them with pnpm e2e:capture').toEqual([]);
  });

  it('exercises every diff reader somewhere', () => {
    const kinds = new Set(ENTRIES.filter(({ variant, page }) => isDiffPage(page) && existsSync(paths(variant, page).json)).map(({ variant, page }) => load(variant, page).signature.diff?.kind));
    expect([...kinds].sort(), 'no snapshot reaches one of the diff readers in src/github/diff-view.ts').toEqual(['legacy', 'react']);
  });

  it('holds no session data', () => {
    for (const { variant, page } of ENTRIES) {
      const file = paths(variant, page).html;
      if (!existsSync(file)) continue;
      const html = readFileSync(file, 'utf8');
      expect(html, variant + '/' + page).not.toMatch(/authenticity_token|csrf|fetch-nonce|user_session|_gh_sess|<script|type="hidden"/i);
      expect(html.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)?.filter((address) => address !== 'redacted@example.com') ?? [], variant + '/' + page).toEqual([]);
    }
  });
});

for (const { variant, page } of ENTRIES) {
  describe.skipIf(!existsSync(paths(variant, page).json))(variant + '/' + page, () => {
    const matcher = createTestMatcher(DEFAULT_SETTINGS, 'gartnera/github-tweaks-testing');

    it('reads the page as it did when captured, with the diff reader this variant stands for', () => {
      const manifest = load(variant, page);
      const signature = pageSignature();
      expect(signature).toEqual(manifest.signature);
      expect(signature.diff?.kind ?? null).toBe(EXPECTED[variant][page]);
    });

    if (variant !== 'signed-out') {
      it('finds the viewer and the author for the action bar', () => {
        load(variant, page);
        const signature = pageSignature();
        expect(signature.viewer).not.toBeNull();
        if (page === 'pull-conversation') expect(signature.author, 'Approve stays enabled on your own pull request without it').not.toBeNull();
      });
    }

    if (!isDiffPage(page)) return;

    it('reads every changed file', () => {
      const manifest = load(variant, page);
      expect(pageSignature().diff?.paths).toEqual(manifest.files.map((file) => file.path).sort());
    });

    it('marks exactly the test files and toggles them', () => {
      const manifest = load(variant, page);
      onTestSplitToggle(() => applyTestSplit(matcher));
      const expected = manifest.files.filter((file) => file.test).length;
      expect(applyTestSplit(matcher)?.tests).toBe(expected);
      const container = document.querySelector('[' + ATTR_CONTAINER + ']');
      expect(container?.hasAttribute(ATTR_EXPANDED)).toBe(false);
      expect(document.querySelectorAll('[' + ATTR_TEST + ']').length).toBe(expected);
      const row = container?.querySelector(':scope > .ght-tests-row');
      expect(row?.textContent).toContain(String(expected) + ' test files hidden');

      // Idempotent: the observer reruns it on every DOM change.
      const before = document.documentElement.innerHTML;
      applyTestSplit(matcher);
      expect(document.documentElement.innerHTML).toBe(before);

      const toggle = row?.querySelector('button');
      let leaked = 0;
      const count = (): void => {
        leaked += 1;
      };
      document.addEventListener('mousedown', count);
      document.addEventListener('click', count);
      toggle?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.removeEventListener('mousedown', count);
      document.removeEventListener('click', count);
      expect(container?.hasAttribute(ATTR_EXPANDED)).toBe(true);
      // GitHub's root never hears a press on our row (it would redraw the diff list mid-click).
      expect(leaked).toBe(0);
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(container?.hasAttribute(ATTR_EXPANDED)).toBe(false);
    });

    it('takes everything back when switched off', () => {
      load(variant, page);
      applyTestSplit(matcher);
      applyTestSplit(null);
      expect(document.querySelectorAll('[data-ght-container], [data-ght-test], [data-ght-wrap], [data-ght-tree-test], .ght-tests-row').length).toBe(0);
    });
  });
}
