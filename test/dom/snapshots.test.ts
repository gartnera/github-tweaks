// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMatcher } from '../../src/core/matcher';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { ATTR_COUNTS, LABEL_CLASS, applyHeaderCounts, clearHeaderCounts, onHeaderCountsData } from '../../src/github/header-counts';
import { ATTR_ACTIVE, removeReviewGroup, syncReviewGroup } from '../../src/github/review-group';
import { ATTR_CONTAINER, ATTR_EXPANDED, ATTR_TEST, ATTR_TREE_TEST, TREE_SECTION_CLASS, applyTestSplit, onTestSplitToggle } from '../../src/github/test-split';
import type { PageSignature } from '../../src/testing/signature';
import { pageSignature } from '../../src/testing/signature';
import { pullPathOf } from '../../src/github/page';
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

/** The stylesheet's rule hiding GitHub's review control while the group is mounted, read from the stylesheet itself. */
const HIDE_GITHUB_REVIEW = /\*\/\s*([^{}]*data-ght-review[^{}]*)\{\s*display: none !important;/.exec(readFileSync(join(__dirname, '..', '..', 'src', 'style.css'), 'utf8'))?.[1]?.trim() ?? '';
/** The stylesheet's rule hiding GitHub's header counts while ours stand in the review group. */
const HIDE_GITHUB_COUNTS = /\*\/\s*(html:has\(\.ght-review[^{}]*)\{\s*display: none !important;/.exec(readFileSync(join(__dirname, '..', '..', 'src', 'style.css'), 'utf8'))?.[1]?.trim() ?? '';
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
    const matcher = createMatcher(DEFAULT_SETTINGS, 'gartnera/github-tweaks-testing');

    it('reads the page as it did when captured, with the diff reader this variant stands for', () => {
      const manifest = load(variant, page);
      const signature = pageSignature();
      expect(signature).toEqual(manifest.signature);
      expect(signature.diff?.kind ?? null).toBe(EXPECTED[variant][page]);
    });

    if (variant !== 'signed-out') {
      it('finds the viewer and the author for the review group', () => {
        load(variant, page);
        const signature = pageSignature();
        expect(signature.viewer).not.toBeNull();
        if (page === 'pull-conversation') expect(signature.author, 'Approve stays offered on your own pull request without it').not.toBeNull();
      });
    }

    if (page.startsWith('pull-')) {
      it(variant === 'signed-out' ? 'shows no review group signed out' : 'puts the review group in place of GitHub review button, or by the line counts', async () => {
        load(variant, page);
        // The merge box read: no answer here.
        vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 404 })));
        syncReviewGroup(DEFAULT_SETTINGS, pullPathOf(window.location.pathname));
        const group = document.querySelector('.ght-review');
        if (variant === 'signed-out') {
          expect(group).toBeNull();
          return;
        }
        expect(group).not.toBeNull();
        const actions = [...(group?.querySelectorAll('[data-ght-action]') ?? [])].map((button) => button.getAttribute('data-ght-action'));
        expect(actions).toEqual(['approve', 'request changes', 'comment', 'merge']);
        // 🚀 is live only while ⌘ / Ctrl is held.
        const rocket = group?.querySelector('[data-ght-action="merge"]');
        expect(rocket?.getAttribute('aria-disabled')).toBe('true');
        // Its tooltip, shown at once on hover, says how to use it.
        rocket?.dispatchEvent(new PointerEvent('pointerenter'));
        // (GitHub did not answer here, so it says why it is unavailable; the "Hold" wording is checked on its own below.)
        expect(document.getElementById('ght-tip')?.textContent).toContain('Approve and merge');
        rocket?.dispatchEvent(new PointerEvent('pointerleave'));
        expect(document.getElementById('ght-tip')).toBeNull();
        // GitHub's own control is hidden by the stylesheet's rule on <html>, never by touching it (React renders it again at will).
        expect(document.documentElement.hasAttribute(ATTR_ACTIVE)).toBe(true);
        expect(HIDE_GITHUB_REVIEW, 'the hiding rule in src/style.css').not.toBe('');
        const hidden = document.querySelector(HIDE_GITHUB_REVIEW);
        // The classic Conversation tab has no review button of GitHub's to hide.
        if (variant === 'classic' && page === 'pull-conversation') expect(hidden).toBeNull();
        else expect(hidden, 'the stylesheet rule no longer matches GitHub review control').not.toBeNull();
        // Left of Merge status wherever GitHub shows it, else where GitHub's control is.
        const status = document.querySelector('[data-telemetry-action="pull_requests.merge.view_status"]');
        expect((status ?? hidden)?.previousElementSibling).toBe(group);

        // Put back at once when GitHub's render drops it (observer callbacks run before paint).
        group?.remove();
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect((status ?? hidden)?.previousElementSibling).toBe(group);

        // Idempotent.
        const before = document.documentElement.innerHTML;
        syncReviewGroup(DEFAULT_SETTINGS, pullPathOf(window.location.pathname));
        expect(document.documentElement.innerHTML).toBe(before);

        syncReviewGroup({ ...DEFAULT_SETTINGS, approve: false }, pullPathOf(window.location.pathname));
        expect(document.querySelectorAll('.ght-review').length).toBe(0);
        expect(document.documentElement.hasAttribute(ATTR_ACTIVE)).toBe(false);
        removeReviewGroup();
        vi.unstubAllGlobals();
      });
    }

    it('leaves test files out of the header counts, behind an "N tests" label with the breakdown on hover', async () => {
      const manifest = load(variant, page);
      // Every fixture file is 13 added lines (e2e/github.ts).
      const tests = manifest.files.filter((file) => file.test).length;
      const essential = 13 * (manifest.files.length - tests);
      const expected = String(tests) + ':+' + String(essential) + '-0';
      const asked: string[] = [];
      const summaries = { payload: { route: { diffSummaries: manifest.files.map((file) => ({ path: file.path, changeType: 'ADDED', linesAdded: 13, linesDeleted: 0 })) } } };
      vi.stubGlobal('fetch', (url: string) => {
        if (!url.includes('_json=1')) return Promise.resolve(new Response(null, { status: 404 }));
        asked.push(url);
        return Promise.resolve(new Response(JSON.stringify(summaries), { status: 200 }));
      });
      const pullPath = pullPathOf(window.location.pathname);
      // On a pull request with the review group, the counts stand in it, after its buttons.
      const withGroup = variant !== 'signed-out' && page.startsWith('pull-');
      if (withGroup) syncReviewGroup(DEFAULT_SETTINGS, pullPath);
      const before = document.body.textContent;
      let result = applyHeaderCounts(matcher, pullPath);
      if (result === null && asked.length > 0) {
        // The conversation tab has no diff: the files tab's JSON stands in for it, once it lands.
        await new Promise<void>((resolve) => onHeaderCountsData(resolve));
        result = applyHeaderCounts(matcher, pullPath);
      }
      vi.unstubAllGlobals();
      if (variant === 'signed-out' && page === 'pull-conversation') {
        // Signed out GitHub will not give the JSON: GitHub's numbers stay.
        expect(asked).toEqual([]);
        expect(result).toBeNull();
        expect(document.body.textContent).toBe(before);
        return;
      }
      if (isDiffPage(page)) expect(asked, 'a diff page holding every file needs no request').toEqual([]);
      expect(document.documentElement.getAttribute(ATTR_COUNTS)).toBe(expected);
      let host: HTMLElement | null;
      if (withGroup) {
        host = document.querySelector<HTMLElement>('.ght-review .ght-counts');
        expect(host?.textContent).toBe(String(tests) + ' tests +' + String(essential) + ' \u22120');
        // GitHub's own stay as they are, hidden by the stylesheet while ours stand.
        expect(HIDE_GITHUB_COUNTS, 'the hiding rule in src/style.css').not.toBe('');
        const hidden = [...document.querySelectorAll(HIDE_GITHUB_COUNTS)];
        expect(hidden.length, 'the stylesheet rule no longer matches GitHub header counts').toBe(1);
        expect(hidden[0]?.textContent).toContain('+130');
      } else {
        host = document.querySelector<HTMLElement>('.' + LABEL_CLASS);
        expect(host?.textContent).toMatch(new RegExp('^' + String(tests) + ' tests'));
        expect(host?.parentElement?.textContent).toContain(String(essential));
        expect(host?.parentElement?.textContent).not.toMatch(/\+130|130 additions/);
        expect(document.querySelector('.ght-counts:not(:empty)')).toBeNull();
      }
      host?.dispatchEvent(new MouseEvent('mouseenter'));
      const tip = document.getElementById('ght-counts-tip');
      expect([...(tip?.querySelectorAll('.ght-ctip__label') ?? [])].map((label) => label.textContent)).toEqual(['Essential', 'Tests', 'Total']);
      expect(tip?.textContent).toContain('+130');
      host?.dispatchEvent(new MouseEvent('mouseleave'));
      expect(document.getElementById('ght-counts-tip')).toBeNull();
      // Idempotent.
      const html = document.documentElement.innerHTML;
      applyHeaderCounts(matcher, pullPath);
      expect(document.documentElement.innerHTML).toBe(html);
      // Taken back, GitHub's text is as it was.
      applyHeaderCounts(null, pullPath);
      expect(document.body.textContent).toBe(before);
      expect(document.querySelectorAll('.' + LABEL_CLASS + ', [data-ght-original], .ght-counts:not(:empty)').length).toBe(0);
      clearHeaderCounts();
      removeReviewGroup();
    });

    if (!isDiffPage(page)) return;

    it('reads every changed file', () => {
      const manifest = load(variant, page);
      expect(pageSignature().diff?.paths).toEqual(manifest.files.map((file) => file.path).sort());
    });

    it('marks exactly the test files, shows them by default and toggles them', () => {
      const manifest = load(variant, page);
      onTestSplitToggle(() => applyTestSplit(matcher));
      const expected = manifest.files.filter((file) => file.test).length;
      expect(applyTestSplit(matcher)?.tests).toBe(expected);
      const container = document.querySelector('[' + ATTR_CONTAINER + ']');
      expect(container?.hasAttribute(ATTR_EXPANDED)).toBe(true);
      expect(document.querySelectorAll('[' + ATTR_TEST + ']').length).toBe(expected);
      const row = container?.querySelector(':scope > .ght-tests-row');
      expect(row?.textContent).toContain(String(expected) + ' test files · ');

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
      expect(container?.hasAttribute(ATTR_EXPANDED)).toBe(false);
      expect(row?.textContent).toContain(String(expected) + ' test files hidden');
      // GitHub's root never hears a press on our row (it would redraw the diff list mid-click).
      expect(leaked).toBe(0);
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(container?.hasAttribute(ATTR_EXPANDED)).toBe(true);
    });

    it('lists the test files in a section of their own under the file tree', () => {
      const manifest = load(variant, page);
      applyTestSplit(matcher);
      const signature = pageSignature();
      if (signature.diff === null || signature.diff.tree.length === 0) return;
      const tests = manifest.files.filter((file) => file.test).map((file) => file.path);
      const section = document.querySelector('.' + TREE_SECTION_CLASS);
      expect(section).not.toBeNull();
      const listed = [...(section?.querySelectorAll('[data-path]') ?? [])].map((item) => item.getAttribute('data-path'));
      expect(listed.sort()).toEqual([...tests].sort());
      // A tree made of GitHub's own rows: directories with the files under them, nothing hidden, no duplicate ids.
      expect(section?.querySelectorAll('li[data-ght-dir]').length).toBeGreaterThan(0);
      for (const item of section?.querySelectorAll('li[data-path]') ?? []) expect(item.className).toMatch(/PRIVATE_TreeView-item|ActionList-item/);
      expect(section?.querySelectorAll('[id], [' + ATTR_TREE_TEST + ']').length).toBe(0);
      const nested = section?.querySelector('li[data-ght-dir] li[data-path]');
      expect(Number(nested?.getAttribute('aria-level'))).toBeGreaterThan(1);
      // A directory folds.
      const dir = section?.querySelector<HTMLElement>('li[data-ght-dir]');
      const fold = dir?.querySelector<HTMLElement>(':scope > button, :scope > .PRIVATE_TreeView-item-container');
      fold?.click();
      expect(dir?.querySelector<HTMLElement>(':scope > ul[role="group"]')?.hidden).toBe(true);
      fold?.click();
      expect(dir?.querySelector<HTMLElement>(':scope > ul[role="group"]')?.hidden).toBe(false);
      // GitHub's own items for them are hidden, and so is a directory holding only tests.
      const hidden = [...document.querySelectorAll('[' + ATTR_TREE_TEST + ']')];
      expect(hidden.length).toBeGreaterThanOrEqual(tests.length);
      // A test file opens from the section even with the tests hidden: they are shown again first.
      const row = document.querySelector<HTMLButtonElement>('.ght-tests-row button');
      onTestSplitToggle(() => applyTestSplit(matcher));
      row?.click();
      expect(document.querySelector('[' + ATTR_CONTAINER + ']')?.hasAttribute(ATTR_EXPANDED)).toBe(false);
      document.querySelector<HTMLButtonElement>('.' + TREE_SECTION_CLASS + ' [data-path]')?.click();
      expect(document.querySelector('[' + ATTR_CONTAINER + ']')?.hasAttribute(ATTR_EXPANDED)).toBe(true);
      // Idempotent.
      const before = document.documentElement.innerHTML;
      applyTestSplit(matcher);
      expect(document.documentElement.innerHTML).toBe(before);
    });

    it('sets aside a second category with the tests, worded as hidden files', () => {
      const manifest = load(variant, page);
      // The fixture's README.md is the one doc.
      const both = createMatcher({ ...DEFAULT_SETTINGS, categories: ['tests', 'docs'] }, 'gartnera/github-tweaks-testing');
      const tests = manifest.files.filter((file) => file.test).length;
      expect(applyTestSplit(both)?.tests).toBe(tests + 1);
      const row = document.querySelector('.ght-tests-row');
      expect(row?.textContent).toContain(String(tests + 1) + ' files · ' + String(tests) + ' tests · 1 doc · +');
      expect(row?.querySelector('button')?.textContent).toBe('Hide hidden files');
      const section = document.querySelector('.' + TREE_SECTION_CLASS);
      if (section !== null) {
        expect(section.textContent).toContain('Hidden files');
        expect([...section.querySelectorAll('[data-path]')].map((item) => item.getAttribute('data-path'))).toContain(manifest.files.find((file) => file.path.endsWith('README.md'))?.path);
      }
      // One category, not Tests: its own words.
      const docs = createMatcher({ ...DEFAULT_SETTINGS, categories: ['docs'] }, 'gartnera/github-tweaks-testing');
      expect(applyTestSplit(docs)?.tests).toBe(1);
      expect(document.querySelector('.ght-tests-row')?.textContent).toContain('1 documentation file · ');
      expect(document.querySelector('.ght-tests-row button')?.textContent).toBe('Hide documentation files');
      applyTestSplit(null);

      applyHeaderCounts(both, null);
      const label = document.querySelector<HTMLElement>('.' + LABEL_CLASS);
      expect(label?.textContent).toMatch(new RegExp('^' + String(tests + 1) + ' hidden'));
      label?.dispatchEvent(new MouseEvent('mouseenter'));
      expect([...(document.getElementById('ght-counts-tip')?.querySelectorAll('.ght-ctip__label') ?? [])].map((cell) => cell.textContent)).toEqual(['Essential', 'Tests', 'Docs', 'Total']);
      label?.dispatchEvent(new MouseEvent('mouseleave'));
      expect(document.documentElement.getAttribute(ATTR_COUNTS)).toBe(String(tests + 1) + ':+' + String(13 * (manifest.files.length - tests - 1)) + '-0');
      clearHeaderCounts();
    });

    it('takes everything back when switched off', () => {
      load(variant, page);
      applyTestSplit(matcher);
      applyTestSplit(null);
      expect(document.querySelectorAll('[data-ght-container], [data-ght-test], [data-ght-wrap], [data-ght-tree-test], .ght-tests-row, .' + TREE_SECTION_CLASS).length).toBe(0);
    });
  });
}
