import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { hasReviewerSession } from './env.ts';
import type { FixturePull } from './github.ts';
import { authorLogin, cleanUp, createFixturePull, pullState, reviews } from './github.ts';
import { installUserscript, instantClick, waitForQuiet } from './userscript.ts';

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

const segment = (page: Page, action: string) => page.locator('.ght-review [data-ght-action="' + action + '"]');

test('the review group stands in for GitHub review button', async ({ page }) => {
  const pull = await createFixturePull('group');
  try {
    await installUserscript(page);
    await openAsReviewer(page, pull);
    await expect(page.locator('.ght-review')).toBeVisible();
    for (const action of ['approve', 'request changes', 'comment', 'merge']) await expect(segment(page, action)).toBeVisible();
    // ✓ green, ✗ red: GitHub's own button styles must not mute them.
    const glyphColor = (action: string) => segment(page, action).locator('.ght-review__glyph:first-child svg').evaluate((svg) => getComputedStyle(svg).color);
    const muted = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.color = 'var(--fgColor-muted)';
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    const [check, cross] = [await glyphColor('approve'), await glyphColor('request changes')];
    expect(new Set([check, cross, muted]).size, 'glyph colours ' + check + ', ' + cross + ' (muted ' + muted + ')').toBe(3);
    // GitHub's own review button is hidden wherever it is.
    for (const github of await page.locator('[class*="ReviewMenuButton"], .js-reviews-toggle').all()) await expect(github).toBeHidden();

    // Stable: sampled every frame while the page scrolls and GitHub re-renders its headers, GitHub's button never shows
    // and the group is never missing.
    await waitForQuiet(page);
    const sampling = page.evaluate(
      () =>
        new Promise<{ frames: number; github: number; missing: number }>((resolve) => {
          const tally = { frames: 0, github: 0, missing: 0 };
          const end = performance.now() + 5000;
          const frame = (): void => {
            tally.frames += 1;
            if ([...document.querySelectorAll('[class*="ReviewMenuButton"], .js-reviews-toggle')].some((el) => el.getClientRects().length > 0)) tally.github += 1;
            if (document.querySelector('.ght-review')?.getClientRects().length !== 1) tally.missing += 1;
            if (performance.now() < end) requestAnimationFrame(frame);
            else resolve(tally);
          };
          requestAnimationFrame(frame);
        }),
    );
    for (let step = 0; step < 6; step += 1) {
      await page.mouse.wheel(0, step % 2 === 0 ? 1500 : -1500);
      await page.waitForTimeout(500);
    }
    const tally = await sampling;
    expect(tally.frames).toBeGreaterThan(30);
    expect({ github: tally.github, missing: tally.missing }, JSON.stringify(tally)).toEqual({ github: 0, missing: 0 });
  } finally {
    await cleanUp(pull);
  }
});

test('Approve opens a box whose Approve approves the head commit with the comment', async ({ page }) => {
  const pull = await createFixturePull('approve-box');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    await waitForQuiet(page);
    await segment(page, 'approve').click();
    const panel = page.locator('.ght-panel');
    await expect(panel).toBeVisible();
    await panel.locator('textarea').fill('Looks good (github-tweaks e2e)');
    await panel.getByRole('button', { name: 'Approve' }).click();
    await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('Cmd/Ctrl-click on Approve approves at once', async ({ page }) => {
  const pull = await createFixturePull('approve');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    await expect(segment(page, 'approve')).toBeVisible();
    await waitForQuiet(page);
    await instantClick(page, segment(page, 'approve'));
    await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
    await page.waitForLoadState('load');
    await expect(segment(page, 'approve')).toHaveAttribute('data-current', '');
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('the rocket does nothing on a plain click, and approves and merges with Cmd/Ctrl held', async ({ page }) => {
  const pull = await createFixturePull('merge');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    const rocket = segment(page, 'merge');
    await expect(rocket).toHaveAttribute('aria-disabled', 'true');
    await waitForQuiet(page);
    // Disabled: a forced plain click sends nothing.
    await rocket.click({ force: true });
    await page.waitForTimeout(2000);
    expect(await reviews(pull.number)).toEqual([]);

    let asked = '';
    page.once('dialog', (dialog) => {
      asked = dialog.message();
      void dialog.accept();
    });
    await instantClick(page, rocket);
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
    await expect(segment(page, 'merge')).toBeVisible();
    await waitForQuiet(page);
    page.once('dialog', (dialog) => void dialog.dismiss());
    await instantClick(page, segment(page, 'merge'));
    await page.waitForTimeout(3000);
    expect(await reviews(pull.number)).toEqual([]);
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('the group and the rocket follow their switches', async ({ page }) => {
  const pull = await createFixturePull('switches');
  try {
    await installUserscript(page, { approveMerge: false });
    await openAsReviewer(page, pull);
    await expect(segment(page, 'approve')).toBeVisible();
    expect(await segment(page, 'merge').count()).toBe(0);

    const fresh = await page.context().newPage();
    await installUserscript(fresh, { approve: false });
    await fresh.goto('https://github.com' + pull.path);
    await fresh.waitForLoadState('load');
    await fresh.waitForTimeout(2000);
    expect(await fresh.locator('.ght-review, [data-ght-replaced]').count()).toBe(0);
    await fresh.close();
  } finally {
    await cleanUp(pull);
  }
});
