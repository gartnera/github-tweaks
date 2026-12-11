import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { hasReviewerSession } from './env.ts';
import type { FixturePull } from './github.ts';
import { authorLogin, cleanUp, createFixturePull, pullState, reviews } from './github.ts';
import { installUserscript, waitForQuiet } from './userscript.ts';

/**
 * Signed in as the reviewer account (pnpm e2e:login), on fresh pull requests the gh CLI's account opens, since GitHub
 * refuses an author's own approval. Merging needs the reviewer to have write access to the testing repository.
 */
test.skip(!hasReviewerSession(), 'no reviewer session: run pnpm e2e:login first');
test.skip(({ signedIn }) => !signedIn, 'reviewer projects only');

let author: string;
test.beforeAll(async () => {
  author = await authorLogin();
});

async function openAsReviewer(page: Page, pull: FixturePull): Promise<string> {
  await page.goto('https://github.com' + pull.path);
  const viewer = await page.evaluate(() => document.querySelector('meta[name="user-login"]')?.getAttribute('content') ?? '');
  expect(viewer, 'the reviewer session has expired: run pnpm e2e:login').not.toBe('');
  expect(viewer.toLowerCase(), 'the reviewer must not be the gh CLI account that opens the fixtures').not.toBe(author.toLowerCase());
  return viewer;
}

const approvedBy = async (pull: FixturePull, viewer: string): Promise<boolean> =>
  (await reviews(pull.number)).some((review) => review.login.toLowerCase() === viewer.toLowerCase() && review.state === 'APPROVED' && review.commit === pull.headSha);

test('Approve approves the head commit', async ({ page }) => {
  const pull = await createFixturePull('approve');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    const button = page.locator('.ght-bar [data-ght-action="approve"]');
    await expect(button).toBeEnabled();
    await waitForQuiet(page);
    await button.click();
    await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
    await page.waitForLoadState('load');
    await expect(page.locator('.ght-bar [data-ght-action="approve"]')).toHaveText('Approved');
    await expect(page.locator('.ght-bar [data-ght-action="approve"]')).toBeDisabled();
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('Approve and merge approves, then merges, in one click', async ({ page }) => {
  const pull = await createFixturePull('merge');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    const button = page.locator('.ght-bar [data-ght-action="approve-merge"]');
    await expect(button).toBeEnabled();
    await waitForQuiet(page);
    let asked = '';
    page.once('dialog', (dialog) => {
      asked = dialog.message();
      void dialog.accept();
    });
    await button.click();
    await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
    expect(asked, 'asked for confirmation by default').toBe('');
    expect(await approvedBy(pull, viewer)).toBe(true);
  } finally {
    await cleanUp(pull);
  }
});

test('Approve and merge sends nothing when its optional confirmation is declined', async ({ page }) => {
  const pull = await createFixturePull('decline');
  try {
    await installUserscript(page, { confirmMerge: true });
    await openAsReviewer(page, pull);
    page.once('dialog', (dialog) => void dialog.dismiss());
    await page.locator('.ght-bar [data-ght-action="approve-merge"]').click();
    await page.waitForTimeout(3000);
    expect(await reviews(pull.number)).toEqual([]);
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('each button follows its own switch', async ({ page }) => {
  const pull = await createFixturePull('switches');
  try {
    await installUserscript(page, { approve: false });
    await openAsReviewer(page, pull);
    await expect(page.locator('.ght-bar [data-ght-action="approve-merge"]')).toBeVisible();
    await expect(page.locator('.ght-bar [data-ght-action="approve"]')).toBeHidden();

    const fresh = await page.context().newPage();
    await installUserscript(fresh, { approve: false, approveMerge: false });
    await fresh.goto('https://github.com' + pull.path);
    await fresh.waitForTimeout(2000);
    expect(await fresh.locator('.ght-bar').count()).toBe(0);
    await fresh.close();
  } finally {
    await cleanUp(pull);
  }
});
