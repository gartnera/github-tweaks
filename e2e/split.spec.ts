import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import type { FixturePull } from './github.ts';
import { sharedFixturePull } from './github.ts';
import { TEST_REPO } from './env.ts';
import { installUserscript, splitSummary, waitForQuiet } from './userscript.ts';

// Runs signed out (public project) and signed in, in each pull request UI (reviewer projects).
let pull: FixturePull;
test.beforeAll(async () => {
  pull = await sharedFixturePull('split');
});

const testCount = (): number => pull.files.filter((file) => file.test).length;

async function waitForSplit(page: Page): Promise<{ view: string; tests: number; total: number }> {
  await expect.poll(() => splitSummary(page), { message: 'the userscript never split this page' }).toMatch(/^\w+:\d+\/\d+$/);
  const [view, counts] = (await splitSummary(page))?.split(':') ?? [];
  const [tests, total] = (counts ?? '').split('/').map(Number);
  test.info().annotations.push({ type: 'view', description: String(view) });
  return { view: String(view), tests: tests ?? -1, total: total ?? -1 };
}

/** Test-file entries the reader can see (laid out), and all of them. */
async function visibleTests(page: Page): Promise<{ visible: number; all: number }> {
  return page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('[data-ght-test]')];
    return { all: all.length, visible: all.filter((el) => el.getClientRects().length > 0).length };
  });
}

/** Whether every test entry is laid out after every other file. */
async function testsLast(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const tops = (selector: string): number[] => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.getClientRects().length > 0).map((el) => el.getBoundingClientRect().top);
    const others = tops('[data-ght-container] > :not([data-ght-test]):not(.ght-tests-row), [data-ght-container] [data-ght-wrap] > :not([data-ght-test])');
    const tests = tops('[data-ght-test]');
    return tests.length > 0 && Math.min(...tests) > Math.max(...others);
  });
}

/**
 * Whether the test file's entry starts near the top of the viewport (unless the page cannot scroll that far) with its
 * header in view: not under GitHub's sticky bars.
 */
async function fileHeaderAtTop(page: Page, path: string): Promise<boolean> {
  return page.evaluate((target) => {
    // By the exact path: a name can be part of another's (calc.test.ts, calc.test.ts.snap).
    const pathOf = (el: Element): string | null =>
      el.getAttribute('data-tagsearch-path') ??
      el.querySelector('[data-tagsearch-path]')?.getAttribute('data-tagsearch-path') ??
      el.querySelector('button[data-file-path]')?.getAttribute('data-file-path') ??
      (el.querySelector('h3')?.textContent ?? '').replace(/[\u200e\u200f\u2066-\u2069]/g, '').trim();
    const entry = [...document.querySelectorAll<HTMLElement>('[data-ght-test]')].find((el) => pathOf(el) === target);
    if (entry === undefined) return false;
    const box = entry.getBoundingClientRect();
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    if (box.top < 0 || (box.top > window.innerHeight / 3 && !atBottom)) return false;
    const hit = document.elementFromPoint(box.left + Math.min(box.width / 2, 240), box.top + 4);
    return hit !== null && entry.contains(hit);
  }, path);
}

for (const tab of ['files', 'changes']) {
  test('puts test files in their own section on /' + tab + ', shown, and hides them on demand', async ({ page }) => {
    await installUserscript(page);
    await page.goto('https://github.com' + pull.path + '/' + tab);
    const split = await waitForSplit(page);
    expect(split.total).toBe(pull.files.length);
    expect(split.tests).toBe(testCount());
    expect(await visibleTests(page)).toEqual({ visible: testCount(), all: testCount() });
    expect(await testsLast(page)).toBe(true);

    await waitForQuiet(page);
    const row = page.locator('.ght-tests-row');
    await expect(row).toContainText(String(testCount()) + ' test files · ');
    await row.getByRole('button', { name: 'Hide test files' }).click();
    expect(await visibleTests(page)).toEqual({ visible: 0, all: testCount() });
    await row.getByRole('button', { name: 'Show test files' }).click();
    expect(await visibleTests(page)).toEqual({ visible: testCount(), all: testCount() });
  });

  test('lists test files in their own file tree section on /' + tab + ', and opens them from there', async ({ page }) => {
    await installUserscript(page);
    await page.goto('https://github.com' + pull.path + '/' + tab);
    await waitForSplit(page);
    const section = page.locator('.ght-tree-tests');
    // The tree may be folded away on a narrow window.
    test.skip(!(await section.isVisible()), 'no file tree shown');
    await expect(section.locator('[data-path]')).toHaveCount(testCount());
    const tests = pull.files.filter((file) => file.test).map((file) => file.path);
    await expect(page.locator('[data-ght-tree-test]').first()).toBeHidden();

    // Hidden first: opening one from the tree shows the tests again and scrolls to it.
    await waitForQuiet(page);
    await page.locator('.ght-tests-row').getByRole('button', { name: 'Hide test files' }).click();
    const last = tests.at(-1) ?? '';
    await section.locator('[data-path="' + last + '"]').click();
    expect((await visibleTests(page)).visible).toBe(testCount());
    await expect.poll(() => fileHeaderAtTop(page, last)).toBe(true);
    // From the top of the page, and from below the file, each one lands the same way.
    for (const [path, from] of [[tests[0] ?? '', 0], [tests.at(-1) ?? '', 0], [tests[0] ?? '', 1e6]] as const) {
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), from);
      await section.locator('[data-path="' + path + '"]').click();
      await expect.poll(() => fileHeaderAtTop(page, path), { message: path + ' from ' + String(from) }).toBe(true);
    }
  });
}

/** The tree's rows for files that are not set aside, in GitHub's React tree and its classic one (whose directories differ only by type). */
const TREE_FILES = 'ul[role="tree"][aria-label="File Tree"] li[role="treeitem"]:not([aria-expanded], [data-tree-entry-type="directory"])';

for (const target of ['files', 'changes', 'commit']) {
  test('opening files from the tree adds no history on ' + target, async ({ page }) => {
    await installUserscript(page);
    const before = 'https://github.com/' + TEST_REPO;
    await page.goto(before);
    await page.goto(target === 'commit' ? before + '/commit/' + pull.headSha : 'https://github.com' + pull.path + '/' + target);
    await waitForSplit(page);
    test.skip(!(await page.locator('.ght-tree-tests').isVisible()), 'no file tree shown');
    await waitForQuiet(page);
    const length = await page.evaluate(() => history.length);
    const files = page.locator(TREE_FILES).locator('visible=true');
    const tests = page.locator('.ght-tree-tests [data-path]');
    const hashes = new Set<string>();
    for (const row of [files.nth(0), files.nth(1), tests.nth(0), tests.nth(1)]) {
      const last = new URL(page.url()).hash;
      await row.locator('a, .PRIVATE_TreeView-item-container').first().click();
      await expect.poll(() => new URL(page.url()).hash).not.toBe(last);
      await page.waitForTimeout(500);
      hashes.add(new URL(page.url()).hash);
      expect(await page.evaluate(() => history.length)).toBe(length);
    }
    expect(hashes.size).toBe(4);
    // Back leaves the diff at once.
    await page.goBack();
    expect(page.url()).toBe(before);
  });
}

test('splits a commit page', async ({ page }) => {
  await installUserscript(page);
  await page.goto('https://github.com/' + TEST_REPO + '/commit/' + pull.headSha);
  const split = await waitForSplit(page);
  expect(split.tests).toBe(testCount());
});

/** What the header should show once the tests are left out: every fixture file is 13 added lines (contentFor in e2e/github.ts). */
const expectedCounts = (): string => String(testCount()) + ':+' + String(13 * (pull.files.length - testCount())) + '-0';

for (const tab of ['', '/files', '/changes']) {
  test('leaves test files out of the header counts on ' + (tab === '' ? 'the conversation tab' : tab), async ({ page, signedIn, prUi }) => {
    // The conversation tab has no diff: the files tab's JSON stands in for it, which GitHub gives signed in and only
    // with the new Files changed view (with the classic one `/changes?_json=1` redirects to `/files` and answers 406).
    test.skip(tab === '' && (!signedIn || prUi === 'classic'), 'no files-tab JSON here: GitHub numbers stay');
    await installUserscript(page);
    await page.goto('https://github.com' + pull.path + tab);
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-ght-counts')), { message: 'the header counts were never rewritten' }).toBe(expectedCounts());
    const label = page.locator('.ght-tests-count').first();
    await expect(label).toHaveText(String(testCount()) + ' tests');
    await label.hover();
    await expect(page.locator('#ght-counts-tip')).toContainText('Essential');
  });
}

test('leaves test files out of a commit header', async ({ page }) => {
  await installUserscript(page);
  await page.goto('https://github.com/' + TEST_REPO + '/commit/' + pull.headSha);
  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-ght-counts'))).toBe(expectedCounts());
  await expect(page.locator('.ght-tests-count').first()).toHaveText(String(testCount()) + ' tests');
});

test('does nothing when the tweak is off', async ({ page }) => {
  await installUserscript(page, { testSplit: false });
  await page.goto('https://github.com' + pull.path + '/files');
  await page.locator('[role="region"] h3, .file-header').first().waitFor();
  await page.waitForTimeout(1000);
  expect(await splitSummary(page)).toBeNull();
  expect(await page.locator('[data-ght-test]').count()).toBe(0);
});

test('does nothing in a repository the rules turn off', async ({ page }) => {
  await installUserscript(page, { repoRules: TEST_REPO.split('/')[0] + '\n' });
  await page.goto('https://github.com' + pull.path + '/files');
  await page.locator('[role="region"] h3, .file-header').first().waitFor();
  await page.waitForTimeout(1000);
  expect(await splitSummary(page)).toBeNull();
});

test('honours extra patterns, rescues and switched-off groups', async ({ page }) => {
  // +1 (format.ts by extra pattern), -1 (calc.test.ts rescued), -1 (vitest.config.ts, its tooling group off).
  // The snapshot stays: calc.test.ts.snap also matches the unit group's *.test.*.
  await installUserscript(page, { extraPatterns: { tests: '[' + TEST_REPO + ']\n**/src/format.ts\n!**/src/calc.test.ts\n' }, disabledGroups: ['tests/tooling'] });
  await page.goto('https://github.com' + pull.path + '/files');
  const split = await waitForSplit(page);
  expect(split.tests).toBe(testCount() - 1);
});

test('shows no review group when signed out', async ({ page, signedIn }) => {
  test.skip(signedIn, 'signed in');
  await installUserscript(page);
  await page.goto('https://github.com' + pull.path);
  await page.waitForTimeout(1500);
  expect(await page.locator('.ght-review').count()).toBe(0);
});
